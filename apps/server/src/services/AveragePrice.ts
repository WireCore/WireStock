import type { Movement, PriceChangeKind } from '../generated/prisma/client.js';
import { Prisma } from '../generated/prisma/client.js';
import { onHand } from './MinStockService.js';

/// The moving average price of a product in a space: only receipts with a price,
/// a starting price, a correction and a merge change it, in the order of
/// booking (`seq`), not of `occurredAt`. All writers hold the space lock.

type Tx = Prisma.TransactionClient;
type Decimal = Prisma.Decimal;
const { Decimal, sql } = Prisma;
const ZERO = new Decimal(0);

/// What a product has in a space. `stock`: with the devices handed out.
export type Priced = { stock: Decimal; average: Decimal | null };

const mean = (a: Decimal, priceA: Decimal, b: Decimal, priceB: Decimal) =>
	a
		.times(priceA)
		.plus(b.times(priceB))
		.div(a.plus(b))
		.toDecimalPlaces(4, Decimal.ROUND_HALF_UP);

/// After a receipt of `quantity` at `price`. With nothing in stock, or less, and
/// without an average it starts with this price.
export const afterReceipt = (
	{ stock, average }: Priced,
	quantity: Decimal,
	price: Decimal
) => (!average || stock.lte(0) ? price : mean(stock, average, quantity, price));

/// After a merge. Stock without a price takes that of the other product.
export function afterMerge(keep: Priced, drop: Priced) {
	if (!keep.average || !drop.average) return keep.average ?? drop.average;
	const [a, b] = [keep, drop].map((p) => Decimal.max(p.stock, 0));
	return a!.plus(b!).isZero()
		? keep.average
		: mean(a!, keep.average, b!, drop.average);
}

/// What `quantity` is worth, to the cent. Less than nothing is worth nothing.
export const worth = (quantity: Decimal, average: Decimal) =>
	Decimal.max(quantity, ZERO)
		.times(average)
		.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

/// The averages of products in a space, now or at the moment `before`.
export async function averages(
	db: Tx,
	spaceId: string,
	{ productIds, before }: { productIds?: string[]; before?: Date } = {}
) {
	if (productIds && !productIds.length) return new Map<string, Decimal>();
	const rows = await db.$queryRaw<
		{ productId: string; average: Decimal | null }[]
	>`
		SELECT c.productId, c.average FROM PriceChange c JOIN (
			SELECT MAX(id) AS id FROM PriceChange WHERE spaceId = ${spaceId}
			${productIds ? sql`AND productId IN (${Prisma.join(productIds)})` : Prisma.empty}
			${before ? sql`AND createdAt < ${before}` : Prisma.empty}
			GROUP BY productId
		) l ON l.id = c.id`;
	return new Map(
		rows.flatMap((r) =>
			r.average ? [[r.productId, new Decimal(r.average)] as const] : []
		)
	);
}

export const averageOf = async (tx: Tx, spaceId: string, productId: string) =>
	(await averages(tx, spaceId, { productIds: [productId] })).get(productId) ??
	null;

/// A receipt with a price, once its movement and stock are written.
export async function receiptPriced(tx: Tx, movement: Movement) {
	const { spaceId, seq, userId, createdAt } = movement;
	const productId = movement.productId!;
	const [quantity, price] = [movement.quantity!, movement.unitPrice!];
	const [stock] = await onHand(tx, [{ spaceId, productId }]);
	const before = {
		stock: stock!.minus(quantity),
		average: await averageOf(tx, spaceId, productId),
	};
	await tx.priceChange.create({
		data: {
			spaceId,
			productId,
			kind: 'receipt',
			seq,
			price,
			average: afterReceipt(before, quantity, price),
			userId,
			createdAt,
		},
	});
}

/// A change that is no booking: it comes after the last movement of the space.
export async function addChange(
	tx: Tx,
	data: {
		spaceId: string;
		productId: string;
		kind: PriceChangeKind;
		price?: Decimal;
		average: Decimal | null;
		fromId?: string;
		note?: string | null;
		userId: string;
	}
) {
	const last = await tx.movement.findFirst({
		where: { spaceId: data.spaceId },
		orderBy: { seq: 'desc' },
		select: { seq: true },
	});
	return tx.priceChange.create({
		data: { ...data, seq: last?.seq ?? 0n, createdAt: new Date() },
	});
}

/// The average of the kept product in every space the other one was booked in.
/// Before anything of the merge is moved, under the locks of these spaces.
export async function mergeAverages(
	tx: Tx,
	userId: string,
	keepId: string,
	dropId: string
) {
	const spaces = await tx.movement.findMany({
		where: { productId: dropId },
		distinct: ['spaceId'],
		select: { spaceId: true },
	});
	for (const { spaceId } of spaces) {
		const productIds = [keepId, dropId];
		const known = await averages(tx, spaceId, { productIds });
		const stock = await onHand(
			tx,
			productIds.map((productId) => ({ spaceId, productId }))
		);
		const [keep, drop] = productIds.map((id, i) => ({
			stock: stock.at(i)!,
			average: known.get(id) ?? null,
		}));
		await addChange(tx, {
			spaceId,
			productId: keepId,
			kind: 'merge',
			average: afterMerge(keep!, drop!),
			fromId: dropId,
			userId,
		});
	}
}
