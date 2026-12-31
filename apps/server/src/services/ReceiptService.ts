import { randomUUID } from 'node:crypto';
import prisma from '../database.js';
import { Prisma } from '../generated/prisma/client.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';
import { dayText, type RowChange } from './CountState.js';
import { assertMovementId } from './LocationService.js';
import { syncMinStock, underBookingLocks } from './MinStockService.js';
import {
	type Caller,
	current,
	findRow,
	invalid,
	log,
	MAX_LINES,
	named,
	openOf,
	type Row,
	told,
	whole,
} from './OrderService.js';
import { optionalText, toBase } from './ProductService.js';
import {
	bookIn,
	dayIn,
	hashOf,
	keptSuppliers,
	liveLocation,
	movementInclude,
} from './StockService.js';

type Tx = Prisma.TransactionClient;
type Line = Row['lines'][number];
const { Decimal } = Prisma;
const ZERO = new Decimal(0);

type Receiver = Pick<Caller, 'userId' | 'spaceId' | 'prices'>;

type ReceivedLine = {
	lineId: string;
	/// What was open when the person looked, in base units.
	open: string;
	quantity: string;
	/// `quantity` is in the unit the line names, by its factor of then.
	inUnit: boolean;
	/// The person confirmed that it is more than is open.
	over: boolean;
	locationId: string;
	expiresOn?: Date | null;
	lotCode?: string | null;
	lotCodes?: string[] | null;
};
export type ReceiveInput = {
	id: string;
	deliveryNote?: string | null;
	receivedOn?: Date | null;
	lines: ReceivedLine[];
	closeLineIds?: string[] | null;
};

/// A refusal of `work` names the line.
async function ofLine<T>({ id: lineId }: Line, work: () => Promise<T>) {
	try {
		return await work();
	} catch (error) {
		if (!(error instanceof HttpError)) throw error;
		const { status, code, reason, extra, message } = error;
		throw Object.assign(
			new HttpError(status, code, reason, { ...extra, lineId }),
			{ message }
		);
	}
}

/// What of the order is open now, for a refusal.
const state = (order: Row) => ({
	...named(order),
	lines: order.lines.map((l) => ({
		lineId: l.id,
		open: openOf(l).toString(),
	})),
});

function assertPlaced(order: Row) {
	if (order.status === 'draft' || order.status === 'cancelled')
		invalid('Not ordered', 'ORDER_NOT_PLACED', named(order));
}

/// Books what arrived, all lines or none: each one an ordinary receipt that
/// refers to this one, with the price of the order. Idempotent on the id like
/// `book`. Also with the module off: the goods stand at the door.
export async function receiveOrder(
	by: Receiver,
	orderId: string,
	input: ReceiveInput
) {
	const { userId, spaceId } = by;
	const { id, lines, receivedOn } = input;
	assertMovementId(id);
	if (!lines.length || lines.length > MAX_LINES) invalid('Invalid lines');
	const deliveryNote = optionalText(input.deliveryNote, 'deliveryNote', 255);
	const closeIds = [...new Set(input.closeLineIds)];
	const payloadHash = hashOf(userId, [
		orderId,
		deliveryNote,
		dayText(receivedOn ?? null),
		// Not what was open: that changes with the receipt itself.
		lines.map((l) => [
			l.lineId,
			new Decimal(l.quantity).toString(),
			l.inUnit,
			l.locationId,
			dayText(l.expiresOn ?? null),
			l.lotCode?.trim() ?? null,
			l.lotCodes?.map((c) => c.trim()) ?? null,
		]),
		closeIds.sort(),
	]);
	return underBookingLocks(spaceId, async (tx) => {
		const stored = await tx.goodsReceipt.findUnique({
			where: { id },
			include: { order: { include: whole } },
		});
		if (stored) {
			if (stored.order.spaceId !== spaceId || stored.userId !== userId)
				invalid('Id already used');
			if (stored.payloadHash !== payloadHash)
				invalid('Already received', 'RECEIPT_STORED', {
					...state(stored.order),
					receipt: {
						id,
						deliveryNote: stored.deliveryNote,
						receivedOn: dayText(stored.receivedOn),
					},
				});
			return answer(tx, by, stored.order, id);
		}
		const order = await findRow(tx, spaceId, orderId);
		if (!order) throw new HttpError(404, ErrorCodes.NOT_FOUND);
		assertPlaced(order);
		const today = dayIn(order.space.timezone, new Date(), 0);
		if (receivedOn && receivedOn > today) invalid('Invalid receivedOn');
		const find = (lineId: string) =>
			order.lines.find((l) => l.id === lineId) ??
			invalid('Invalid lineId');
		const parts = [];
		for (const part of lines) {
			const line = find(part.lineId);
			parts.push(await ofLine(line, async () => partOf(line, part)));
		}
		const closing = closeIds.map(find);
		if (parts.some(({ line, part }) => !openOf(line).eq(part.open)))
			invalid('Open changed', 'RECEIPT_OPEN_CHANGED', state(order));
		const received = new Map<Line, Prisma.Decimal>();
		for (const { line, base } of parts)
			received.set(line, base.plus(received.get(line) ?? 0));
		if (
			parts.some(
				({ line, part }) =>
					!part.over && received.get(line)!.gt(openOf(line))
			)
		)
			invalid('More than open', 'RECEIPT_OVER', state(order));

		await tx.goodsReceipt.create({
			data: {
				id,
				orderId,
				userId,
				deliveryNote,
				receivedOn: receivedOn ?? today,
				payloadHash,
			},
		});
		const lotIds = new Set<string>();
		for (const { line, part, base, factor } of parts) {
			const { rowChanges } = await ofLine(line, async () => {
				if (line.product.deletedAt)
					invalid('Product is gone', 'PRODUCT_GONE');
				await liveLocation(tx, spaceId, part.locationId).catch(
					(error: unknown) => {
						if (!(error instanceof HttpError)) throw error;
						invalid('Location is gone', 'LOCATION_GONE');
					}
				);
				return bookIn(
					tx,
					userId,
					{
						movementId: randomUUID(),
						spaceId,
						type: 'receive',
						productId: line.productId,
						locationId: part.locationId,
						// The unit may be gone; its amount is known all the same.
						...(factor && line.unitId
							? {
									quantity: part.quantity,
									unitId: line.unitId,
									unitFactor: factor,
								}
							: { quantity: base.toString() }),
						expiresOn: part.expiresOn,
						lotCode: part.lotCode,
						lotCodes: part.lotCodes,
						receipt: {
							receiptId: id,
							orderLineId: line.id,
							unitPrice: line.price,
						},
					},
					payloadHash,
					undefined,
					false
				);
			});
			for (const { lotId } of rowChanges as RowChange[])
				if (lotId) lotIds.add(lotId);
		}
		// Not through `supplierId` of the booking: a deleted supplier or the
		// module off is no reason to refuse goods that are here.
		await tx.lot.updateMany({
			where: { id: { in: [...lotIds] }, supplierId: null },
			data: { supplierId: order.supplierId },
		});
		const over = [];
		for (const [line, base] of received) {
			const has = line.received.plus(base);
			await tx.purchaseOrderLine.update({
				where: { id: line.id },
				data: {
					received: has,
					// Nothing is left that could be expected again.
					closed: line.closed && has.lt(line.quantity),
				},
			});
			const more = beyond(line.quantity, line.received, has);
			if (more.gt(0))
				over.push({
					name: line.productName ?? line.product.name,
					amount: more.toString(),
					unit: line.baseUnit ?? line.product.baseUnit,
				});
		}
		await log(tx, by, order, 'receive', {
			deliveryNote,
			...(over.length && { over }),
		});
		await setClosed(
			tx,
			by,
			order,
			closing.filter((l) => openOf(l).gt(received.get(l) ?? 0)),
			true
		);
		const now = await settle(tx, orderId);
		await syncMinStock(
			tx,
			userId,
			spaceId,
			[...received.keys()].map((l) => l.productId),
			true
		);
		if (closing.length)
			await syncMinStock(
				tx,
				userId,
				spaceId,
				closing.map((l) => l.productId)
			);
		return answer(tx, by, now, id);
	});
}

/// A line of the request in base units, by the factor of when it was ordered.
function partOf(line: Line, part: ReceivedLine) {
	const entered = new Decimal(part.quantity);
	if (!entered.gt(0)) invalid('Invalid quantity');
	if (part.inUnit && !line.unitQuantity) invalid('Invalid inUnit');
	const factor = part.inUnit
		? line.quantity.div(line.unitQuantity!).toString()
		: null;
	return { line, part, factor, base: toBase(entered, factor ?? '1') };
}

async function answer(tx: Tx, by: Receiver, order: Row, id: string) {
	const receipts = await receiptsOf(tx, [order.id]);
	const receipt = receipts.find((r) => r.id === id)!;
	return {
		order: await told(tx, order, by),
		receipt,
		keptSuppliers: await keptSuppliers(
			tx,
			order.supplierId,
			receipt.positions.flatMap(
				(p) => p.movement.rowChanges as RowChange[]
			)
		),
	};
}

/// Raises the revision and works out the status from the lines.
async function settle(tx: Tx, id: string) {
	const lines = await tx.purchaseOrderLine.findMany({
		where: { orderId: id },
	});
	return tx.purchaseOrder.update({
		where: { id },
		data: {
			status: lines.every((l) => openOf(l).isZero())
				? 'delivered'
				: lines.some((l) => l.received.gt(0))
					? 'partial'
					: 'ordered',
			revision: { increment: 1 },
		},
		include: whole,
	});
}

async function setClosed(
	tx: Tx,
	by: Receiver,
	order: Row,
	lines: Line[],
	closed: boolean
) {
	if (!lines.length) return;
	await tx.purchaseOrderLine.updateMany({
		where: { id: { in: lines.map((l) => l.id) } },
		data: { closed },
	});
	await log(tx, by, order, closed ? 'close' : 'reopen', {
		lines: lines.map((l) => l.productName ?? l.product.name),
	});
}

/// The rest of these lines (null: of all) is not expected any more, or is again.
/// Also with the module off, like cancelling. Not all of an order of which
/// nothing arrived: that would be cancelling, which only managers do.
export const closeOrderLines = (
	by: Receiver,
	orderId: string,
	revision: number,
	lineIds: string[] | null | undefined,
	closed: boolean
) =>
	underBookingLocks(by.spaceId, async (tx) => {
		const now = await current(tx, by, orderId, revision, assertPlaced);
		if (lineIds?.some((id) => !now.lines.some((l) => l.id === id)))
			invalid('Invalid lineIds');
		const lines = now.lines.filter(
			(l) =>
				(!lineIds || lineIds.includes(l.id)) &&
				(closed ? openOf(l).gt(0) : l.closed)
		);
		if (!lines.length) return told(tx, now, by);
		if (
			closed &&
			now.lines.every(
				(l) =>
					l.received.isZero() &&
					(openOf(l).isZero() || lines.includes(l))
			)
		)
			invalid('Nothing arrived', 'ORDER_NOTHING_CAME', named(now));
		if (!closed && lines.some((l) => l.product.deletedAt))
			invalid('Product is gone', 'PRODUCT_GONE');
		await setClosed(tx, by, now, lines, closed);
		const row = await settle(tx, orderId);
		await syncMinStock(
			tx,
			by.userId,
			by.spaceId,
			lines.map((l) => l.productId)
		);
		return told(tx, row, by);
	});

/// How much of what arrived is more than was ordered.
const beyond = (
	ordered: Prisma.Decimal,
	had: Prisma.Decimal,
	has: Prisma.Decimal
) => Decimal.max(has.minus(Decimal.max(had, ordered)), 0);

/// The receipts of orders, the oldest first. `over`: how much of a position is
/// beyond what was ordered; it follows from the bookings, in their order.
export async function receiptsOf(db: Tx, orderIds: readonly string[]) {
	const receipts = await db.goodsReceipt.findMany({
		where: { orderId: { in: [...orderIds] } },
		include: {
			movements: {
				include: { ...movementInclude, orderLine: true },
				orderBy: { seq: 'asc' },
			},
		},
	});
	const first = (r: (typeof receipts)[number]) => r.movements[0]?.seq ?? 0n;
	receipts.sort((a, b) => Number(first(a) - first(b)));
	const before = new Map<string, Prisma.Decimal>();
	return receipts.map(({ movements, ...receipt }) => ({
		...receipt,
		positions: movements.map(({ orderLine, ...movement }) => {
			const { id, quantity: ordered } = orderLine!;
			const had = before.get(id) ?? ZERO;
			const has = had.plus(movement.quantity!);
			before.set(id, has);
			return {
				lineId: id,
				// Orders of before the names were kept say what is in stock.
				name: orderLine!.productName ?? movement.product!.name,
				baseUnit: orderLine!.baseUnit ?? movement.product!.baseUnit,
				over: beyond(ordered, had, has),
				movement,
			};
		}),
	}));
}
export type Receipt = Awaited<ReturnType<typeof receiptsOf>>[number];

/// When lines of orders were closed and reopened, the oldest first: only the
/// change log keeps it.
export async function closingsOf(db: Tx, orderIds: readonly string[]) {
	const events = await db.auditEvent.findMany({
		where: {
			targetId: { in: [...orderIds] },
			targetKind: 'order',
			action: { in: ['close', 'reopen'] },
		},
		orderBy: { id: 'asc' },
	});
	return events.map((e) => ({
		orderId: e.targetId,
		at: e.at,
		userId: e.personId,
		closed: e.action === 'close',
		lines: (e.after as { lines: string[] }).lines,
	}));
}
export type Closing = Awaited<ReturnType<typeof closingsOf>>[number];

/// Whether the space has receipts of orders: files get their columns then.
export const hasReceipts = async (spaceId: string) =>
	(await prisma.goodsReceipt.count({
		where: { order: { spaceId } },
		take: 1,
	})) > 0;
