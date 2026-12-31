import { randomInt } from 'node:crypto';
import QRCode from 'qrcode';
import prisma from '../database.js';
import { Prisma, type Location } from '../generated/prisma/client.js';
import { gqlError } from '../graphql/errors.js';
import type { Context } from '../graphql/context.js';
import {
	assertCatalogRole,
	readableSpaceIds,
	visibleProductFilter,
} from '../graphql/policies/product.policy.js';
import { assertSpaceRole } from '../graphql/policies/space.policy.js';
import {
	directionOf,
	drawText,
	mm,
	newPdf,
	type Pdf,
	type TextStyle,
	wrapText,
} from '../lib/pdf.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';
import { assertOwnerWritable } from '../wirecloud/writable.js';
import { publicUrl } from './InviteService.js';
import { listLocations } from './LocationService.js';
import { seenIn } from './LotService.js';
import {
	findProduct,
	keyOf,
	lockCatalog,
	ownerOfSpace,
} from './ProductService.js';
import { getSpaces, lockSpace } from './SpaceService.js';

type PolicyContext = Pick<Context, 'user' | 'prisma'>;
export type LabelKind = 'location' | 'product' | 'device';
export type LabelFormat = 'a4' | 'roll62';
export type Label = { id: string; name: string; detail: string; url: string };
type Item = Omit<Label, 'url'> & { code: string | null };

export const MAX_LABELS = 500;

/// No look-alikes (0/o, 1/i/l). Lower case only: the column ignores the case.
const ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz';
const newCode = () =>
	Array.from({ length: 10 }, () =>
		ALPHABET.charAt(randomInt(ALPHABET.length))
	).join('');

/// Locations with their descendants below them, siblings by name.
function treeOrder(all: Location[]): Location[] {
	const under = (parentId: string | null): Location[] =>
		all
			.filter((l) => l.parentId === parentId)
			.flatMap((l) => [l, ...under(l.id)]);
	return under(null);
}

/// What the ids stand for, in the order of the print. One the caller cannot
/// see, or of another space or catalog, is NOT_FOUND.
async function itemsOf(
	ctx: PolicyContext,
	spaceId: string,
	kind: LabelKind,
	ids: Set<string>
): Promise<Item[]> {
	let items: Item[];
	if (kind === 'location') {
		await assertSpaceRole(ctx, spaceId, 'viewer');
		const all = await listLocations(spaceId);
		const names = new Map(all.map((l) => [l.id, l.name]));
		const space = await prisma.space.findUniqueOrThrow({
			where: { id: spaceId },
			select: { name: true },
		});
		items = treeOrder(all)
			.filter((l) => ids.has(l.id))
			.map((l) => ({
				id: l.id,
				name: l.name,
				detail: names.get(l.parentId ?? '') ?? space.name,
				code: l.code,
			}));
	} else if (kind === 'device') {
		const ownerKey = await assertCatalogRole(ctx, spaceId, 'viewer');
		const lots = await prisma.lot.findMany({
			where: {
				AND: [
					{ id: { in: [...ids] }, kind: 'serial' },
					{ product: await visibleProductFilter(ctx, ownerKey) },
					seenIn(await readableSpaceIds(ctx, ownerKey)),
				],
			},
			include: { product: true },
			orderBy: [{ code: 'asc' }, { id: 'asc' }],
		});
		items = lots.map((l) => ({
			id: l.id,
			name: l.code,
			detail: l.product.name,
			code: l.code,
		}));
	} else {
		const ownerKey = await assertCatalogRole(ctx, spaceId, 'viewer');
		const products = await prisma.product.findMany({
			where: {
				AND: [
					await visibleProductFilter(ctx, ownerKey),
					{ id: { in: [...ids] }, deletedAt: null },
				],
			},
			orderBy: [{ name: 'asc' }, { id: 'asc' }],
		});
		items = products.map((p) => ({
			id: p.id,
			name: p.name,
			detail: [p.category, p.manufacturer].filter(Boolean).join(' · '),
			code: p.labelCode,
		}));
	}
	if (items.length !== ids.size) throw gqlError(ErrorCodes.NOT_FOUND);
	return items;
}

/// The codes of `ids`, made for those without one. Under the lock of the space
/// or catalog, so two first prints at once end up with the same code.
async function ensureCodes(
	spaceId: string,
	kind: LabelKind,
	ids: string[]
): Promise<Map<string, string>> {
	return prisma.$transaction(
		async (tx) => {
			if (kind === 'location') await lockSpace(tx, spaceId);
			else await lockCatalog(tx, await ownerOfSpace(spaceId, tx));
			const rows =
				kind === 'location'
					? await tx.location.findMany({
							where: { id: { in: ids } },
							select: { id: true, code: true },
						})
					: (
							await tx.product.findMany({
								where: { id: { in: ids } },
								select: { id: true, labelCode: true },
							})
						).map((p) => ({ id: p.id, code: p.labelCode }));
			const made = rows
				.filter((r) => !r.code)
				.map((r) => ({ id: r.id, code: newCode() }));
			if (made.length) {
				const [table, column] =
					kind === 'location'
						? [Prisma.sql`Location`, Prisma.sql`code`]
						: [Prisma.sql`Product`, Prisma.sql`labelCode`];
				// `updatedAt` takes the codes to the phones, which open labels
				// offline; `revision` stays, nobody edited anything.
				await tx.$executeRaw`UPDATE ${table} SET updatedAt = ${new Date()}, ${column} = CASE id ${Prisma.join(
					made.map((m) => Prisma.sql`WHEN ${m.id} THEN ${m.code}`),
					' '
				)} END WHERE id IN (${Prisma.join(made.map((m) => m.id))})`;
			}
			return new Map(
				[...rows, ...made].map((r) => [r.id, r.code as string])
			);
		},
		// As the other work under these locks: a booking or a delete may hold it.
		{ isolationLevel: 'ReadCommitted', timeout: 30_000 }
	);
}

/// The labels to print, for a caller who may read the space. A read-only space
/// gets no new codes, those it has still print.
export async function labels(
	ctx: PolicyContext,
	spaceId: string,
	kind: LabelKind,
	ids: string[],
	first = MAX_LABELS
): Promise<Label[]> {
	const unique = new Set(ids);
	if (unique.size > MAX_LABELS)
		throw new HttpError(400, ErrorCodes.VALIDATION, 'TOO_MANY_LABELS');
	if (first < 0) throw new HttpError(400, ErrorCodes.VALIDATION);
	const items = (await itemsOf(ctx, spaceId, kind, unique)).slice(0, first);
	const missing = items.filter((i) => !i.code).map((i) => i.id);
	if (missing.length) await assertOwnerWritable(ctx.prisma, spaceId);
	const made = missing.length
		? await ensureCodes(spaceId, kind, missing)
		: new Map<string, string>();
	return items.map(({ code, ...item }) => ({
		...item,
		url:
			kind === 'device'
				? code!
				: publicUrl(
						`/q/${kind === 'location' ? 'l' : 'p'}/${code ?? made.get(item.id)}`
					),
	}));
}

/// What a scanned code stands for, with the spaces to open it in; unknown and
/// invisible are both NOT_FOUND.
export async function labelTarget(
	ctx: PolicyContext & { user: { id: string } },
	kind: LabelKind,
	code: string
) {
	const notFound = () => gqlError(ErrorCodes.NOT_FOUND);
	const spaces = (ids: string[]) => getSpaces(ctx.user.id, ids);
	// The label of a device carries no code of ours.
	if (kind === 'device') throw notFound();
	if (kind === 'location') {
		const location = await prisma.location.findFirst({
			where: { code, deletedAt: null },
		});
		if (!location) throw notFound();
		await assertSpaceRole(ctx, location.spaceId, 'viewer');
		return { kind, location, spaces: await spaces([location.spaceId]) };
	}
	// By the code alone: with `idOrMerged`'s OR the database would read every
	// product of the instance. A merge stays in one catalog, and is one step.
	const found = await prisma.product.findUnique({
		where: { labelCode: code },
		select: {
			id: true,
			mergedIntoId: true,
			ownerUserId: true,
			organizationId: true,
		},
	});
	if (!found) throw notFound();
	const ownerKey = keyOf(found);
	const readable = await readableSpaceIds(ctx, ownerKey);
	const product = await findProduct(
		await visibleProductFilter(ctx, ownerKey),
		{ id: found.mergedIntoId ?? found.id }
	);
	if (!product || !readable.length) throw notFound();
	const holding = await prisma.stockItem.findMany({
		where: {
			productId: product.id,
			spaceId: { in: readable },
			quantity: { not: 0 },
		},
		distinct: ['spaceId'],
		select: { spaceId: true },
	});
	return {
		kind,
		product,
		spaces: await spaces(
			holding.length ? holding.map((s) => s.spaceId) : readable
		),
	};
}

type Layout = {
	page: [number, number];
	columns: number;
	rows: number;
	/// All in millimetres.
	padding: number;
	qr: number;
	gap: number;
	name: TextStyle;
	detail: TextStyle;
};
export const LAYOUTS: Record<LabelFormat, Layout> = {
	// 105 x 42.4 mm each without margins: fits 14-up label sheets as well as
	// plain paper to cut. The padding is more than printers leave blank.
	a4: {
		page: [210, 297],
		columns: 2,
		rows: 7,
		padding: 8,
		qr: 26,
		gap: 5,
		name: { size: 15, bold: true },
		detail: { size: 10 },
	},
	roll62: {
		page: [62, 30],
		columns: 1,
		rows: 1,
		padding: 3,
		qr: 24,
		gap: 3,
		name: { size: 11, bold: true },
		detail: { size: 8 },
	},
};
const LEADING = 1.25;

/// A QR code of `size` points: one path, so that no gaps show between modules.
function drawQr(doc: Pdf, text: string, x: number, y: number, size: number) {
	const { modules } = QRCode.create(text, { errorCorrectionLevel: 'M' });
	const unit = size / modules.size;
	for (let row = 0; row < modules.size; row++) {
		for (let col = 0; col < modules.size; col++) {
			if (modules.get(row, col))
				doc.rect(x + col * unit, y + row * unit, unit, unit);
		}
	}
	doc.fill('black');
}

function drawLabel(
	doc: Pdf,
	label: Label,
	layout: Layout,
	[x, y, width, height]: [number, number, number, number]
) {
	const name = { ...layout.name, direction: directionOf(label.name) };
	const detail = { ...layout.detail, direction: directionOf(label.detail) };
	const [padding, qr, gap] = [layout.padding, layout.qr, layout.gap].map(
		mm
	) as [number, number, number];
	doc.save().rect(x, y, width, height).clip();
	drawQr(doc, label.url, x + padding, y + (height - qr) / 2, qr);
	const left = x + padding + qr + gap;
	const room = x + width - padding - left;
	const lines = [
		...wrapText(doc, label.name, room, 2, name).map((text) => ({
			text,
			style: name,
			color: 'black',
		})),
		...wrapText(doc, label.detail, room, 1, detail).map((text) => ({
			text,
			style: detail,
			color: '#555555',
		})),
	];
	const total = lines.reduce((sum, l) => sum + l.style.size * LEADING, 0);
	let top = y + (height - total) / 2;
	for (const { text, style, color } of lines) {
		doc.fillColor(color);
		drawText(doc, text, left, top + style.size, style);
		top += style.size * LEADING;
	}
	doc.restore();
}

/// Dashed lines between the labels of a sheet, to cut along.
function drawCuts(doc: Pdf, layout: Layout, width: number, height: number) {
	doc.save().lineWidth(0.5).strokeColor('#BDBDBD').dash(3, { space: 3 });
	for (let c = 1; c < layout.columns; c++)
		doc.moveTo(c * width, 0).lineTo(c * width, doc.page.height);
	for (let r = 1; r < layout.rows; r++)
		doc.moveTo(0, r * height).lineTo(doc.page.width, r * height);
	doc.stroke().restore();
}

export async function labelsPdf(
	items: Label[],
	format: LabelFormat,
	title: string,
	lang: string
): Promise<Buffer> {
	// eslint-disable-next-line security/detect-object-injection -- closed union
	const layout = LAYOUTS[format];
	const [pageWidth, pageHeight] = layout.page.map(mm) as [number, number];
	const doc = newPdf({ size: [pageWidth, pageHeight], title, lang });
	const chunks: Buffer[] = [];
	doc.on('data', (chunk: Buffer) => chunks.push(chunk));
	const done = new Promise((resolve, reject) => {
		doc.on('end', resolve);
		doc.on('error', reject);
	});
	const width = pageWidth / layout.columns;
	const height = pageHeight / layout.rows;
	const perPage = layout.columns * layout.rows;
	for (const [i, label] of items.entries()) {
		const at = i % perPage;
		if (at === 0) {
			// Other requests get their turn between the pages.
			await new Promise(setImmediate);
			doc.addPage();
			drawCuts(doc, layout, width, height);
		}
		drawLabel(doc, label, layout, [
			(at % layout.columns) * width,
			Math.floor(at / layout.columns) * height,
			width,
			height,
		]);
	}
	doc.end();
	await done;
	return Buffer.concat(chunks);
}
