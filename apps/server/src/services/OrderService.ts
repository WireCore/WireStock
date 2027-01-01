import prisma from '../database.js';
import { type OrderStatus, Prisma } from '../generated/prisma/client.js';
import { conflictError } from '../graphql/errors.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';
import { type By, record, spaceScope } from './AuditService.js';
import { syncMinStock, underBookingLocks } from './MinStockService.js';
import { assertModule } from './modules.js';
import {
	optionalText,
	type OwnerKey,
	ownerWhere,
	toBase,
	unitOf,
} from './ProductService.js';
import { dayIn, hashOf, liveLocation } from './StockService.js';

type Tx = Prisma.TransactionClient;
const { Decimal } = Prisma;

export const MAX_LINES = 500;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function invalid(
	message: string,
	reason?: string,
	extra?: Record<string, unknown>
): never {
	throw Object.assign(
		new HttpError(400, ErrorCodes.VALIDATION, reason, extra),
		{ message }
	);
}

/// For a refusal: the order that is there already.
export const named = ({ id, number, status, revision }: Row) => ({
	order: { id, number, status, revision },
});

/// What the caller may do and see: `prices` is `canSeePrices`, `visible` the
/// products they may add.
export type Caller = By & {
	ownerKey: OwnerKey;
	prices: boolean;
	visible: Prisma.ProductWhereInput;
};

export const whole = {
	space: { select: { timezone: true } },
	supplier: true,
	location: true,
	lines: {
		include: {
			product: {
				select: {
					name: true,
					baseUnit: true,
					tracking: true,
					shelfLifeDays: true,
					deletedAt: true,
				},
			},
		},
		orderBy: [{ position: 'asc' }, { id: 'asc' }],
	},
} satisfies Prisma.PurchaseOrderInclude;
export type Row = Prisma.PurchaseOrderGetPayload<{ include: typeof whole }>;

/// What of a line is still expected.
export const openOf = (
	line: Pick<Row['lines'][number], 'closed' | 'quantity' | 'received'>
) =>
	line.closed
		? new Decimal(0)
		: Decimal.max(line.quantity.minus(line.received), 0);

/// The entries of the suppliers of drafts, by supplier and product.
async function entriesOf(db: Tx, rows: Row[]) {
	const drafts = rows.filter((o) => o.status === 'draft');
	const entries = drafts.length
		? await db.supplierProduct.findMany({
				where: {
					supplierId: { in: drafts.map((o) => o.supplierId) },
					productId: {
						in: drafts.flatMap((o) =>
							o.lines.map((l) => l.productId)
						),
					},
				},
			})
		: [];
	const found = new Map(
		entries.map((e) => [`${e.supplierId}:${e.productId}`, e])
	);
	return (order: Row, productId: string) =>
		order.status === 'draft'
			? found.get(`${order.supplierId}:${productId}`)
			: undefined;
}

/// Orders as everybody is told of them: the one place that adds up, and that
/// leaves out what is not for a caller without `prices`. A draft says what the
/// supplier and the catalog say now, an ordered one what they said then.
export async function tell(db: Tx, rows: Row[], prices: boolean) {
	const entryOf = await entriesOf(db, rows);
	return rows.map((order) => {
		const draft = order.status === 'draft';
		const { supplier } = order;
		const lines = order.lines.map(({ product, ...line }) => {
			const entry = entryOf(order, line.productId);
			const price = !prices
				? null
				: draft
					? (entry?.price ?? null)
					: line.price;
			return {
				...line,
				name: line.productName ?? product.name,
				baseUnit: line.baseUnit ?? product.baseUnit,
				gone: product.deletedAt !== null,
				open: openOf(line),
				stockUnit: product.baseUnit,
				tracking: product.tracking,
				shelfLifeDays: product.shelfLifeDays,
				orderNumber: draft
					? (entry?.orderNumber ?? null)
					: line.orderNumber,
				price,
				sum:
					price &&
					price
						.times(line.quantity)
						.toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
						.toFixed(2),
				leadTimeDays: draft
					? (entry?.leadTimeDays ?? supplier.leadTimeDays)
					: null,
			};
		});
		const sums = lines.flatMap((l) => l.sum ?? []);
		return {
			...order,
			supplier: {
				id: supplier.id,
				name: order.supplierName ?? supplier.name,
				customerNumber: draft
					? supplier.customerNumber
					: order.customerNumber,
				gone: supplier.deletedAt !== null,
			},
			overdue:
				(order.status === 'ordered' || order.status === 'partial') &&
				order.deliveryOn !== null &&
				order.deliveryOn < dayIn(order.space.timezone, new Date(), 0),
			lines,
			lineCount: lines.length,
			receivedCount: lines.filter((l) => l.received.gte(l.quantity))
				.length,
			total: sums.length
				? sums.reduce((a, b) => a.plus(b), new Decimal(0)).toFixed(2)
				: null,
			unpricedLines: prices ? lines.length - sums.length : null,
		};
	});
}
export type OrderView = Awaited<ReturnType<typeof tell>>[number];

export const findRow = (db: Tx, spaceId: string, id: string) =>
	db.purchaseOrder.findFirst({ where: { id, spaceId }, include: whole });

/// The order as a caller with or without `prices` sees it, if it is one of the
/// space.
export async function findOrder(spaceId: string, id: string, prices: boolean) {
	const row = await findRow(prisma, spaceId, id);
	return row && (await tell(prisma, [row], prices))[0]!;
}

/// The orders of a space, the newest first.
export async function pageOfOrders(
	where: Prisma.PurchaseOrderWhereInput,
	prices: boolean,
	page: { take: number; skip?: number; cursor?: { id: string } }
) {
	return tell(
		prisma,
		await prisma.purchaseOrder.findMany({
			where,
			include: whole,
			orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
			...page,
		}),
		prices
	);
}

/// `search` looks into what everybody may read; never into prices or sums.
export async function listOrders(
	spaceId: string,
	prices: boolean,
	args: {
		search?: string | null;
		status?: OrderStatus[] | null;
		take: number;
		skip: number;
	}
) {
	const { status, take, skip } = args;
	if (take < 1 || take > 100) invalid('Invalid take');
	if (skip < 0) invalid('Invalid skip');
	const contains = args.search?.normalize('NFC').trim();
	const orders = await pageOfOrders(
		{
			spaceId,
			...(status?.length && { status: { in: status } }),
			...(contains && {
				OR: [
					{ number: { contains } },
					{ supplierName: { contains } },
					{ supplierName: null, supplier: { name: { contains } } },
					{ lines: { some: { product: { name: { contains } } } } },
					{ lines: { some: { productName: { contains } } } },
				],
			}),
		},
		prices,
		{ take: take + 1, skip }
	);
	return { orders: orders.slice(0, take), hasMore: orders.length > take };
}

export const hasOrders = async (spaceId: string) =>
	(await prisma.purchaseOrder.count({ where: { spaceId }, take: 1 })) > 0;

export type LineInput = {
	productId: string;
	quantity: string;
	unitId?: string | null;
};

/// The rows of the lines. Those of the order before (`known`) may be of a
/// deleted product or of one the caller does not see; new ones may not.
async function lineRows(
	tx: Tx,
	{ ownerKey, visible }: Caller,
	inputs: LineInput[],
	known: string[]
) {
	if (inputs.length > MAX_LINES) invalid('Too many lines');
	const ids = inputs.map((l) => l.productId);
	if (new Set(ids).size < ids.length)
		invalid('A product twice', 'ORDER_DUPLICATE');
	const added = ids.filter((id) => !known.includes(id));
	const found = await tx.product.count({
		where: {
			AND: [
				visible,
				{ id: { in: added }, deletedAt: null, ...ownerWhere(ownerKey) },
			],
		},
	});
	if (found < added.length) invalid('Product is gone', 'PRODUCT_GONE');
	const rows = [];
	for (const [
		position,
		{ productId, quantity, unitId },
	] of inputs.entries()) {
		const entered = new Decimal(quantity);
		if (!entered.gt(0)) invalid('Invalid quantity');
		const unit = unitId ? await unitOf(tx, productId, unitId) : null;
		rows.push({
			position,
			productId,
			quantity: toBase(entered, unit?.factor ?? '1'),
			unitId: unit?.id ?? null,
			unitName: unit?.name ?? null,
			unitQuantity: unit && entered,
		});
	}
	return rows;
}

/// A live supplier of the catalog.
async function assertSupplier(tx: Tx, ownerKey: OwnerKey, id: string) {
	const found = await tx.supplier.count({
		where: { id, ...ownerWhere(ownerKey), deletedAt: null },
	});
	if (!found) invalid('Supplier is gone', 'SUPPLIER_GONE');
}

export type OrderFields = {
	supplierId?: string | null;
	deliveryOn?: Date | null;
	locationId?: string | null;
	note?: string | null;
};

const noteOf = (note: string | null | undefined) =>
	optionalText(note, 'note', 1000);

/// Drafts have no name yet: the log says which supplier they are for.
export const log = (
	tx: Tx,
	{ userId }: By,
	order: Pick<Row, 'id' | 'spaceId' | 'number' | 'supplierName' | 'supplier'>,
	action:
		| 'create'
		| 'order'
		| 'receive'
		| 'close'
		| 'reopen'
		| 'cancel'
		| 'delete',
	more?: object
) =>
	record(
		tx,
		spaceScope(order.spaceId),
		{ userId },
		{
			area: 'catalog',
			kind: 'order',
			id: order.id,
			name: order.number ?? '',
			action,
			after: {
				supplier: order.supplierName ?? order.supplier.name,
				...more,
			},
		}
	);

/// Orders a draft: gives the number and keeps what the supplier says now. The
/// caller holds the booking locks, so the counter has no gaps and no doubles.
async function place(tx: Tx, by: By, ownerKey: OwnerKey, order: Row) {
	const { supplier, lines } = order;
	if (supplier.deletedAt) invalid('Supplier is gone', 'SUPPLIER_GONE');
	if (!lines.length) invalid('No lines', 'ORDER_EMPTY');
	if (lines.some((l) => l.product.deletedAt))
		invalid('Product is gone', 'PRODUCT_GONE');
	const now = new Date();
	const today = dayIn(order.space.timezone, now, 0);
	const year = today.getUTCFullYear();
	// No unique index: numbers are only given here, under the catalog lock.
	const { last } = await tx.orderCounter.upsert({
		where: { ownerKey_year: { ownerKey, year } },
		create: { ownerKey, year, last: 1 },
		update: { last: { increment: 1 } },
	});
	const entryOf = await entriesOf(tx, [order]);
	const leadTimes: number[] = [];
	for (const { id, productId, product } of lines) {
		const entry = entryOf(order, productId);
		const days = entry?.leadTimeDays ?? supplier.leadTimeDays;
		if (days !== null) leadTimes.push(days);
		await tx.purchaseOrderLine.update({
			where: { id },
			data: {
				productName: product.name,
				baseUnit: product.baseUnit,
				orderNumber: entry?.orderNumber,
				price: entry?.price,
			},
		});
	}
	const deliveryOn =
		order.deliveryOn ??
		(leadTimes.length
			? dayIn(order.space.timezone, now, Math.max(...leadTimes))
			: null);
	const placed = await tx.purchaseOrder.update({
		where: { id: order.id },
		data: {
			status: 'ordered',
			number: `B-${year}-${String(last).padStart(3, '0')}`,
			supplierName: supplier.name,
			customerNumber: supplier.customerNumber,
			deliveryOn,
			orderedById: by.userId,
			orderedAt: now,
		},
		include: whole,
	});
	await log(tx, by, placed, 'order');
	await syncMinStock(
		tx,
		by.userId,
		order.spaceId,
		lines.map((l) => l.productId)
	);
	return placed;
}

export const told = async (
	tx: Tx,
	row: Row,
	{ prices }: Pick<Caller, 'prices'>
) => (await tell(tx, [row], prices))[0]!;

/// What a request asks for, however its amounts are written.
const requestHash = (
	{ userId }: By,
	{ lines, ...input }: { lines?: LineInput[] | null },
	order: boolean
) =>
	hashOf(userId, [
		order,
		Object.entries(input).sort(([a], [b]) => (a < b ? -1 : 1)),
		lines?.map((l) => [
			l.productId,
			new Decimal(l.quantity).toString(),
			l.unitId ?? null,
		]),
	]);

/// Idempotent on the id: a retry gives the order as it is, with the module off,
/// too. Other content under it is refused with the order that is there
/// (ORDER_STORED).
export async function createOrder(
	by: Caller,
	input: OrderFields & { id: string; supplierId: string; lines: LineInput[] },
	order: boolean
) {
	const { userId, spaceId, ownerKey } = by;
	const { id, supplierId, deliveryOn, locationId } = input;
	if (!UUID.test(id)) invalid('Invalid id');
	const note = noteOf(input.note);
	const createHash = requestHash(by, input, order);
	return underBookingLocks(spaceId, async (tx) => {
		const stored = await tx.purchaseOrder.findUnique({
			where: { id },
			include: whole,
		});
		if (stored) {
			if (stored.spaceId !== spaceId || stored.createdById !== userId)
				invalid('Id already used');
			if (stored.createHash !== createHash)
				invalid('Already saved', 'ORDER_STORED', named(stored));
			return told(tx, stored, by);
		}
		await assertModule(tx, spaceId, 'orders');
		await assertSupplier(tx, ownerKey, supplierId);
		if (locationId) await liveLocation(tx, spaceId, locationId);
		const lines = await lineRows(tx, by, input.lines, []);
		const row = await tx.purchaseOrder.create({
			data: {
				id,
				spaceId,
				supplierId,
				deliveryOn: deliveryOn ?? null,
				locationId: locationId ?? null,
				note,
				createdById: userId,
				createHash,
				lines: { createMany: { data: lines } },
			},
			include: whole,
		});
		if (order) return told(tx, await place(tx, by, ownerKey, row), by);
		await log(tx, by, row, 'create');
		return told(tx, row, by);
	});
}

/// The order with the revision the caller saw, else CONFLICT with what is saved
/// now. It goes to whoever may change the order: it names no price.
export async function current(
	tx: Tx,
	{ spaceId }: By,
	id: string,
	revision: number,
	check: (order: Row) => void
) {
	const now = await findRow(tx, spaceId, id);
	if (!now) throw new HttpError(404, ErrorCodes.NOT_FOUND);
	check(now);
	if (now.revision !== revision)
		throw conflictError({
			id,
			revision: now.revision,
			supplier: {
				id: now.supplierId,
				name: now.supplierName ?? now.supplier.name,
			},
			deliveryOn: now.deliveryOn?.toISOString().slice(0, 10) ?? null,
			locationId: now.locationId,
			note: now.note,
			lines: now.lines.map((l) => ({
				productId: l.productId,
				name: l.productName ?? l.product.name,
				baseUnit: l.baseUnit ?? l.product.baseUnit,
				quantity: l.quantity.toString(),
				unitId: l.unitId,
				unitName: l.unitName,
				unitQuantity: l.unitQuantity?.toString() ?? null,
			})),
		});
	return now;
}

function assertDraft(order: Row) {
	if (order.status !== 'draft')
		invalid('Already ordered', 'ORDER_NOT_DRAFT', named(order));
}

/// The same request once more, after a lost answer, gives the order as it is.
export async function updateOrder(
	by: Caller,
	id: string,
	input: OrderFields & { revision: number; lines?: LineInput[] | null },
	order: boolean
) {
	const { spaceId, ownerKey } = by;
	const { deliveryOn, locationId } = input;
	const note = noteOf(input.note);
	const updateHash = requestHash(by, input, order);
	return underBookingLocks(spaceId, async (tx) => {
		await assertModule(tx, spaceId, 'orders');
		const before = await findRow(tx, spaceId, id);
		if (before?.updateHash === updateHash) return told(tx, before, by);
		const now = await current(tx, by, id, input.revision, assertDraft);
		// A deleted one may stay until it is ordered.
		const supplierId = input.supplierId ?? now.supplierId;
		if (supplierId !== now.supplierId)
			await assertSupplier(tx, ownerKey, supplierId);
		if (locationId) await liveLocation(tx, spaceId, locationId);
		if (input.lines) {
			const lines = await lineRows(
				tx,
				by,
				input.lines,
				now.lines.map((l) => l.productId)
			);
			await tx.purchaseOrderLine.deleteMany({ where: { orderId: id } });
			await tx.purchaseOrderLine.createMany({
				data: lines.map((l) => ({ ...l, orderId: id })),
			});
		}
		const row = await tx.purchaseOrder.update({
			where: { id },
			data: {
				supplierId,
				...(deliveryOn !== undefined && { deliveryOn }),
				...(locationId !== undefined && { locationId }),
				...(input.note !== undefined && { note }),
				updateHash,
				revision: { increment: 1 },
			},
			include: whole,
		});
		return told(tx, order ? await place(tx, by, ownerKey, row) : row, by);
	});
}

/// A draft only. Also without the module, so nothing is left behind.
export const deleteOrder = (by: By, id: string, revision: number) =>
	underBookingLocks(by.spaceId, async (tx) => {
		const now = await current(tx, by, id, revision, assertDraft);
		await tx.purchaseOrder.delete({ where: { id } });
		await log(tx, by, now, 'delete');
		return true;
	});

/// As long as nothing arrived. The number stays with it.
export const cancelOrder = (by: Caller, id: string, revision: number) =>
	underBookingLocks(by.spaceId, async (tx) => {
		const now = await current(tx, by, id, revision, (order) => {
			if (
				order.status !== 'ordered' ||
				order.lines.some((l) => !l.received.isZero())
			)
				invalid('Cannot be cancelled', 'ORDER_NOT_OPEN');
		});
		const row = await tx.purchaseOrder.update({
			where: { id },
			data: {
				status: 'cancelled',
				cancelledById: by.userId,
				cancelledAt: new Date(),
				revision: { increment: 1 },
			},
			include: whole,
		});
		await log(tx, by, row, 'cancel');
		await syncMinStock(
			tx,
			by.userId,
			by.spaceId,
			now.lines.map((l) => l.productId)
		);
		return told(tx, row, by);
	});

/// For a merge, before anything moves: the orders of the catalog with both
/// products.
export const ordersWithBoth = (db: Tx, keepId: string, dropId: string) =>
	db.purchaseOrder.findMany({
		where: {
			AND: [keepId, dropId].map((productId) => ({
				lines: { some: { productId } },
			})),
		},
		include: { lines: { where: { productId: { in: [keepId, dropId] } } } },
	});

/// The lines of a merged product go to the kept one, after its units did. In a
/// draft with both the amounts become one line; an ordered one keeps the two,
/// as the supplier got it, and both count.
export async function moveOrderLines(tx: Tx, keepId: string, dropId: string) {
	for (const { id, status, lines } of await ordersWithBoth(
		tx,
		keepId,
		dropId
	)) {
		if (status !== 'draft') continue;
		const keep = lines.find((l) => l.productId === keepId)!;
		const drop = lines.find((l) => l.productId === dropId)!;
		// Entered in the same unit, the amount stays in it.
		const unit =
			keep.unitId &&
			keep.unitId === drop.unitId &&
			keep.unitQuantity &&
			drop.unitQuantity
				? { unitQuantity: keep.unitQuantity.plus(drop.unitQuantity) }
				: { unitId: null, unitName: null, unitQuantity: null };
		await tx.purchaseOrderLine.update({
			where: { id: keep.id },
			data: { quantity: keep.quantity.plus(drop.quantity), ...unit },
		});
		await tx.purchaseOrderLine.delete({ where: { id: drop.id } });
		await tx.purchaseOrder.update({
			where: { id },
			data: { revision: { increment: 1 } },
		});
	}
	await tx.purchaseOrder.updateMany({
		where: { status: 'draft', lines: { some: { productId: dropId } } },
		data: { revision: { increment: 1 } },
	});
	await tx.purchaseOrderLine.updateMany({
		where: { productId: dropId },
		data: { productId: keepId },
	});
}
