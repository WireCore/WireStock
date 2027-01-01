import { createHash } from 'node:crypto';
import prisma from '../database.js';
import type { Prisma } from '../generated/prisma/client.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';
import { assignmentInclude } from './AssignmentService.js';
import { activeModules } from './modules.js';
import { type OwnerKey, ownerWhere, withCodes } from './ProductService.js';
import { usedIn } from './ProjectService.js';
import { movementInclude, stockInclude } from './StockService.js';

const PAGE = 500;
// Master data is found by updatedAt minus this margin: transactions that write
// it end within 30 s, so rows of that time come again and none is missed.
// shortcut: a write that commits even later, or while the server's clock is set
// back, is missed; the app loads a space completely once a week, a change
// sequence replaces both when that is too rare.
const MARGIN_MS = 35_000;

function invalid(): never {
	throw Object.assign(new HttpError(400, ErrorCodes.VALIDATION), {
		message: 'Invalid cursor',
	});
}

/// The cursor: the last movement seq, the master-data watermark, what the
/// caller could see of the catalog and whether all its projects.
function parse(since: string | null | undefined) {
	if (!since) return { seq: 0n, at: new Date(0) };
	try {
		const { s, t, v, p } = JSON.parse(
			Buffer.from(since, 'base64url').toString()
		) as { s: unknown; t: unknown; v?: unknown; p?: unknown };
		const at = new Date(String(t));
		if (
			typeof s !== 'string' ||
			!/^\d+$/.test(s) ||
			Number.isNaN(at.getTime())
		) {
			invalid();
		}
		return { seq: BigInt(s), at, sight: v, allProjects: p === true };
	} catch {
		invalid();
	}
}

const cursorOf = (seq: bigint, at: Date, sight: string, allProjects: boolean) =>
	Buffer.from(
		JSON.stringify({
			s: seq.toString(),
			t: at.toISOString(),
			v: sight,
			p: allProjects,
		})
	).toString('base64url');

/// What changed in the space since the cursor: movements by seq (at most 500,
/// `hasMore` beyond), before them known ones that a merge gave another product,
/// stock items with their lots, settings, locations and the `visible`
/// products by updatedAt, plus the products of the returned rows and those that
/// stock, settings or counts of the caller's spaces may just have made visible,
/// the custom fields of the catalog, the devices of the space that are out, and
/// the projects its pages show, closed ones at first only for those devices.
/// Without movements the cursor skips them all, so there is one page only.
/// Bookings hold the space lock, so seq follows commit order within a space.
export async function changes(
	{
		ownerKey,
		visible: { where: visible, sight: seen },
		spaceIds,
	}: {
		ownerKey: OwnerKey;
		visible: { where: Prisma.ProductWhereInput; sight: string };
		/// The spaces of the catalog the caller can read.
		spaceIds: string[];
	},
	spaceId: string,
	since: string | null | undefined,
	withMovements = true
) {
	const { seq, at, sight: before, allProjects: knewAll } = parse(since);
	const next = new Date(Date.now() - MARGIN_MS);
	const sight = createHash('sha256')
		.update(seen)
		.digest('base64url')
		.slice(0, 12);
	// One snapshot: a merge in between would show the product gone, but not
	// yet where its stock went.
	return prisma.$transaction(
		async (tx) => {
			const page = withMovements
				? await tx.movement.findMany({
						where: { spaceId, seq: { gt: seq } },
						include: movementInclude,
						orderBy: { seq: 'asc' },
						take: PAGE + 1,
					})
				: [];
			const fresh = page.slice(0, PAGE);
			const last = withMovements
				? fresh.at(-1)
				: await tx.movement.findFirst({
						where: { spaceId },
						orderBy: { seq: 'desc' },
						select: { seq: true },
					});
			// shortcut: not paged, a merge of a product with very many bookings sends
			// them all at once; page them when that gets too large for a phone.
			const remapped = withMovements
				? await tx.movement.findMany({
						where: {
							spaceId,
							seq: { lte: seq },
							mergedAt: { gt: at },
						},
						include: movementInclude,
						orderBy: { seq: 'asc' },
					})
				: [];
			const movements = [...remapped, ...fresh];
			const changed = { updatedAt: { gt: at } };
			const stockItems = await tx.stockItem.findMany({
				where: { spaceId, ...changed },
				include: stockInclude,
			});
			const locations = await tx.location.findMany({
				where: { spaceId, ...changed },
			});
			// Those the space has or had: also an older one with its first row.
			const lots = await tx.lot.findMany({
				where: {
					OR: [
						{ ...changed, stockItems: { some: { spaceId } } },
						{ stockItems: { some: { spaceId, ...changed } } },
					],
				},
			});
			const settings = await tx.productSpaceSetting.findMany({
				where: { spaceId, ...changed, product: { deletedAt: null } },
			});
			const used = new Set(
				[...movements, ...stockItems, ...settings].flatMap((r) =>
					r.productId ? [r.productId] : []
				)
			);
			const inSpaces = { spaceId: { in: spaceIds } };
			const products = await tx.product.findMany({
				where: {
					AND: [
						// Whoever sees the kept product learns that the other is gone.
						{ OR: [visible, { mergedInto: { is: visible } }] },
						// From the start every product is newer.
						since
							? {
									OR: [
										changed,
										{ id: { in: [...used] } },
										{
											stockItems: {
												some: {
													...inSpaces,
													...changed,
												},
											},
										},
										{
											settings: {
												some: {
													...inSpaces,
													...changed,
												},
											},
										},
										{
											countEntries: {
												some: {
													createdAt: { gt: at },
													session: inSpaces,
												},
											},
										},
									],
								}
							: {},
					],
				},
				include: withCodes,
			});
			const fields = await tx.customFieldDefinition.findMany({
				where: { ...ownerWhere(ownerKey), ...changed },
				orderBy: [{ position: 'asc' }, { id: 'asc' }],
			});
			const assignments = await tx.assignment.findMany({
				where: {
					spaceId,
					...changed,
					...(!since && { returnedAt: null }),
				},
				include: assignmentInclude,
				orderBy: { id: 'asc' },
			});
			// As `assertProject`: with the module off only those booked on here.
			const allProjects = (await activeModules(tx, spaceId)).includes(
				'projects'
			);
			// Those that were hidden until now are not newer; the client may have
			// some that were closed meanwhile.
			const catchUp = since && allProjects && !knewAll;
			const projects = await tx.project.findMany({
				where: {
					AND: [
						ownerWhere(ownerKey),
						allProjects ? {} : usedIn(spaceId),
						catchUp
							? {}
							: {
									OR: [
										since
											? changed
											: { status: { not: 'closed' } },
										// A device may be handed out for one of long ago.
										{
											assignments: {
												some: {
													spaceId,
													returnedAt: null,
													...changed,
												},
											},
										},
									],
								},
					],
				},
				orderBy: { id: 'asc' },
			});
			// The rows are gone; the log knows them.
			const deletedProjects = since
				? await tx.auditEvent.findMany({
						where: {
							scope: ownerKey,
							at: { gt: at },
							targetKind: 'project',
							action: 'delete',
						},
						select: { targetId: true },
					})
				: [];
			return {
				cursor: cursorOf(
					last && last.seq > seq ? last.seq : seq,
					next > at ? next : at,
					sight,
					allProjects
				),
				hasMore: page.length > PAGE,
				reload: before !== undefined && before !== sight,
				movements,
				stockItems,
				lots,
				settings,
				locations: locations.filter((l) => !l.deletedAt),
				deletedLocationIds: locations
					.filter((l) => l.deletedAt)
					.map((l) => l.id),
				products: products.filter((p) => !p.deletedAt),
				deletedProductIds: products
					.filter((p) => p.deletedAt)
					.map((p) => p.id),
				customFields: fields.filter((f) => !f.deletedAt),
				deletedCustomFieldIds: fields
					.filter((f) => f.deletedAt)
					.map((f) => f.id),
				projects,
				deletedProjectIds: deletedProjects.map((e) => e.targetId),
				assignments: assignments.filter((a) => !a.returnedAt),
				returnedAssignmentIds: assignments
					.filter((a) => a.returnedAt)
					.map((a) => a.id),
			};
		},
		{ isolationLevel: 'RepeatableRead', timeout: 30_000 }
	);
}
