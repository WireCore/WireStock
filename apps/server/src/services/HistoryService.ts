import prisma from '../database.js';
import {
	type Movement,
	type MovementType,
	Prisma,
} from '../generated/prisma/client.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';
import type { RowChange } from './CountState.js';
import { ownerOfSpace, ownerWhere } from './ProductService.js';
import { projectName, projectText } from './projectName.js';
import { movementInclude } from './StockService.js';
import { dayStart } from './ValuationService.js';

const { sql } = Prisma;

function invalid(message: string): never {
	throw Object.assign(new HttpError(400, ErrorCodes.VALIDATION), { message });
}

export const MOVEMENT_KINDS = [
	'receive',
	'consume',
	'move',
	'adjust',
	'empty',
	'container_move',
	'migration',
	'open',
	'issue',
	'return',
	'count',
	'identify',
] as const satisfies (MovementType | 'count' | 'identify')[];
/// What the history calls a booking: corrections of a stock count and giving
/// numbers to goods in stock are stored as `adjust`.
export type MovementKind = (typeof MOVEMENT_KINDS)[number];

/// Only `identify` moves goods between rows without changing their sum or
/// setting one. Keep in step with `NAMING`.
export function kindOf(
	m: Pick<Movement, 'type' | 'countSessionId' | 'quantity' | 'rowChanges'>
): MovementKind {
	if (m.type !== 'adjust') return m.type;
	if (m.countSessionId) return 'count';
	const changes = (m.rowChanges ?? []) as RowChange[];
	return m.quantity?.isZero() &&
		changes.some((c) => c.delta === '1' && !c.set)
		? 'identify'
		: 'adjust';
}
const NAMING = sql`(m.quantity = 0 AND COALESCE(m.rowChanges, '') LIKE '%"delta":"1"%'
	AND m.rowChanges NOT LIKE '%"set":true%')`;
const isKind = (kind: MovementKind) =>
	kind === 'count'
		? sql`m.countSessionId IS NOT NULL`
		: kind === 'identify'
			? sql`(m.type = 'adjust' AND m.countSessionId IS NULL AND ${NAMING})`
			: kind === 'adjust'
				? sql`(m.type = 'adjust' AND m.countSessionId IS NULL AND NOT ${NAMING})`
				: sql`m.type = ${kind}`;

export type HistoryFilter = {
	productId?: string | null;
	/// This one only, not what is below it.
	locationId?: string | null;
	userId?: string | null;
	projectId?: string | null;
	kinds?: MovementKind[] | null;
	/// A part of what the reference of a booking says.
	reference?: string | null;
	/// Days of the space, by when it was booked for the person; both included.
	from?: Date | null;
	to?: Date | null;
};

/// The bookings whose reference has the text: order, delivery note, supplier,
/// project, batch or serial number, who had the device, or the chat client. Only
/// what the history shows with the booking: the name of a deleted account is not.
async function withReference(spaceId: string, text: string) {
	const like = `%${text.replace(/[\\%_]/g, '\\$&')}%`;
	const { ownerUserId, organizationId } = ownerWhere(
		await ownerOfSpace(spaceId)
	);
	const lots = await prisma.$queryRaw<{ productId: string }[]>`
		SELECT DISTINCT l.productId FROM Lot l JOIN Product p ON p.id = l.productId
		WHERE p.ownerUserId <=> ${ownerUserId ?? null}
			AND p.organizationId <=> ${organizationId ?? null} AND l.code LIKE ${like}`;
	return Prisma.join(
		[
			sql`m.clientName LIKE ${like}`,
			sql`m.projectId IN (SELECT id FROM Project WHERE name LIKE ${like} OR number LIKE ${like})`,
			sql`m.receiptId IN (SELECT r.id FROM GoodsReceipt r JOIN PurchaseOrder o ON o.id = r.orderId
				WHERE o.spaceId = ${spaceId} AND (o.number LIKE ${like}
					OR o.supplierName LIKE ${like} OR r.deliveryNote LIKE ${like}))`,
			...['id', 'returnMovementId'].map(
				(
					column
				) => sql`m.id IN (SELECT a.${Prisma.raw(column)} FROM Assignment a
					LEFT JOIN User u ON u.id = a.userId
					WHERE a.spaceId = ${spaceId} AND a.personName LIKE ${like}
						AND a.${Prisma.raw(column)} IS NOT NULL
						AND (a.userId IS NULL OR a.returnedAt IS NULL OR u.id IS NOT NULL))`
			),
			// `lotId` is only the first one.
			...(lots.length
				? [
						sql`(m.productId IN (${Prisma.join(lots.map((l) => l.productId))})
							AND EXISTS (SELECT 1 FROM JSON_TABLE(m.rowChanges, '$[*]' COLUMNS (
								lotId VARCHAR(191) PATH '$.lotId')) c
								JOIN Lot l ON l.id = c.lotId COLLATE utf8mb4_unicode_ci WHERE l.code LIKE ${like}))`,
					]
				: []),
		],
		' OR ',
		'(',
		')'
	);
}

const nextDay = (day: Date) => new Date(day.getTime() + 86_400_000);

/// The condition of a filter on `Movement m`.
export async function historyWhere(spaceId: string, filter: HistoryFilter) {
	const { productId, locationId, userId, projectId, kinds, from, to } =
		filter;
	const reference = filter.reference?.normalize('NFC').trim();
	if (reference && reference.length > 255) invalid('Invalid reference');
	const { timezone } = await prisma.space.findUniqueOrThrow({
		where: { id: spaceId },
		select: { timezone: true },
	});
	return Prisma.join(
		[
			sql`m.spaceId = ${spaceId}`,
			...(productId ? [sql`m.productId = ${productId}`] : []),
			...(userId ? [sql`m.userId = ${userId}`] : []),
			...(projectId ? [sql`m.projectId = ${projectId}`] : []),
			...(locationId
				? [
						sql`${locationId} IN (m.fromLocationId, m.toLocationId, m.movedLocationId)`,
					]
				: []),
			...(kinds?.length
				? [Prisma.join(kinds.map(isKind), ' OR ', '(', ')')]
				: []),
			...(from ? [sql`m.occurredAt >= ${dayStart(timezone, from)}`] : []),
			...(to
				? [sql`m.occurredAt < ${dayStart(timezone, nextDay(to))}`]
				: []),
			...(reference ? [await withReference(spaceId, reference)] : []),
		],
		' AND '
	);
}

/// The space's movements, newest first; `before` is a movement id.
export async function listMovements(
	spaceId: string,
	args: HistoryFilter & { take: number; before?: string | null }
) {
	if (!Number.isInteger(args.take) || args.take < 1 || args.take > 200) {
		invalid('Invalid take');
	}
	const before = args.before
		? ((
				await prisma.movement.findFirst({
					where: { id: args.before, spaceId },
					select: { seq: true },
				})
			)?.seq ?? invalid('Invalid before'))
		: null;
	const ids = await prisma.$queryRaw<{ id: string }[]>`
		SELECT m.id FROM Movement m WHERE ${await historyWhere(spaceId, args)}
			${before === null ? Prisma.empty : sql`AND m.seq < ${before}`}
		ORDER BY m.seq DESC LIMIT ${args.take}`;
	return prisma.movement.findMany({
		where: { id: { in: ids.map((m) => m.id) } },
		include: movementInclude,
		orderBy: { seq: 'desc' },
	});
}

/// The ids of all of them, oldest first, for the export: page by page, so that a
/// large space is never held whole.
export async function* historyPages(
	spaceId: string,
	filter: HistoryFilter,
	size: number
) {
	const where = await historyWhere(spaceId, filter);
	let after = -1n;
	for (;;) {
		const rows = await prisma.$queryRaw<{ id: string; seq: bigint }[]>`
			SELECT m.id, m.seq FROM Movement m WHERE ${where} AND m.seq > ${after}
			ORDER BY m.seq LIMIT ${size}`;
		yield rows.map((r) => r.id);
		if (rows.length < size) return;
		after = rows.at(-1)!.seq;
	}
}

/// The users who booked in a space, by name.
export async function movementUsers(spaceId: string) {
	const ids = await prisma.movement.findMany({
		where: { spaceId },
		distinct: ['userId'],
		select: { userId: true },
	});
	return prisma.user.findMany({
		where: { id: { in: ids.map((m) => m.userId) } },
		select: { id: true, name: true },
		orderBy: { name: 'asc' },
	});
}

type Choices = {
	search?: string | null;
	/// These only, for the names of what is chosen already.
	ids?: string[] | null;
	take: number;
	skip: number;
};
function pageOf({ search, ids, take, skip }: Choices) {
	if (!Number.isInteger(take) || take < 1 || take > 200)
		invalid('Invalid take');
	if (!Number.isInteger(skip) || skip < 0) invalid('Invalid skip');
	if (ids && ids.length > 200) invalid('Invalid ids');
	return {
		contains: search?.normalize('NFC').trim() || undefined,
		where: ids ? { id: { in: ids } } : {},
		page: {
			orderBy: [{ name: 'asc' as const }, { id: 'asc' as const }],
			// One more tells whether there are more.
			take: take + 1,
			skip,
		},
		cut: <T>(items: T[]) => ({
			items: items.slice(0, take),
			hasMore: items.length > take,
		}),
	};
}

/// The products that were booked in the space, also deleted ones.
export async function movementProducts(spaceId: string, args: Choices) {
	const { contains, where, page, cut } = pageOf(args);
	return cut(
		await prisma.product.findMany({
			where: {
				...where,
				name: { contains },
				movements: { some: { spaceId } },
			},
			select: { id: true, name: true },
			...page,
		})
	);
}

/// The projects it booked on, also closed ones.
export async function movementProjects(spaceId: string, args: Choices) {
	const { contains, where, page, cut } = pageOf(args);
	const rows = await prisma.project.findMany({
		where: {
			...where,
			movements: { some: { spaceId } },
			...(contains && {
				OR: [{ name: { contains } }, { number: { contains } }],
			}),
		},
		...projectName,
		...page,
	});
	return cut(rows.map((p) => ({ id: p.id, name: projectText(p) })));
}
