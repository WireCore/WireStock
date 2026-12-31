import prisma from '../database.js';
import { type MovementType, Prisma } from '../generated/prisma/client.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';
import { record, spaceScope } from './AuditService.js';
import {
	addChange,
	afterMerge,
	afterReceipt,
	averageOf,
	averages,
	type Priced,
	worth,
} from './AveragePrice.js';
import { subtreeIds } from './LocationService.js';
import { onHand, underBookingLocks } from './MinStockService.js';
import { assertModule } from './modules.js';
import { text } from './ProductService.js';
import { dayIn } from './StockService.js';

type Tx = Prisma.TransactionClient;
type Decimal = Prisma.Decimal;
const { Decimal, sql } = Prisma;
const ZERO = new Decimal(0);

function invalid(
	message: string,
	reason?: string,
	extra?: Record<string, unknown>
): never {
	throw Object.assign(
		new HttpError(400, ErrorCodes.VALIDATION, reason, extra),
		{ message }
	);
}

type Page = { take: number; skip: number };
function assertPage({ take, skip }: Page) {
	if (!Number.isInteger(take) || take < 1 || take > 200)
		invalid('Invalid take');
	if (!Number.isInteger(skip) || skip < 0) invalid('Invalid skip');
}

/// The first moment of a calendar day in a time zone, also where the clocks
/// change at midnight.
export function dayStart(timezone: string, day: Date) {
	const HOUR = 3_600_000;
	let [before, from] = [day.getTime() - 15 * HOUR, day.getTime() + 13 * HOUR];
	while (from - before > 1) {
		const mid = Math.floor((before + from) / 2);
		if (dayIn(timezone, new Date(mid), 0) < day) before = mid;
		else from = mid;
	}
	return new Date(from);
}

/// The locations below `rootId` as they lay at the moment `before`: containers
/// moved since are put back.
async function placesUnder(spaceId: string, rootId: string, before?: Date) {
	// Also deleted ones: they may have held something on a past day.
	const all = await prisma.location.findMany({ where: { spaceId } });
	const byId = new Map(all.map((l) => [l.id, l]));
	const root = byId.get(rootId);
	if (!root || root.deletedAt) invalid('Invalid location');
	if (before) {
		const moves = await prisma.movement.findMany({
			where: {
				spaceId,
				type: 'container_move',
				createdAt: { gte: before },
			},
			orderBy: { seq: 'desc' },
			select: { movedLocationId: true, fromLocationId: true },
		});
		for (const { movedLocationId, fromLocationId } of moves) {
			const moved = byId.get(movedLocationId ?? '');
			if (moved) moved.parentId = fromLocationId;
		}
	}
	return subtreeIds(all, rootId);
}

/// What the space owns of each product now, or at these locations. A device
/// that is handed out is the space's, but at no location.
async function amountsNow(spaceId: string, places?: string[]) {
	const sums = await prisma.stockItem.groupBy({
		by: ['productId'],
		where: { spaceId, ...(places && { locationId: { in: places } }) },
		_sum: { quantity: true },
	});
	const amounts = new Map(
		sums.map((s) => [s.productId, s._sum.quantity ?? ZERO])
	);
	if (!places)
		for (const { lot } of await prisma.assignment.findMany({
			where: { spaceId, returnedAt: null },
			select: { lot: { select: { productId: true } } },
		}))
			amounts.set(
				lot.productId,
				(amounts.get(lot.productId) ?? ZERO).plus(1)
			);
	return amounts;
}

/// The same at the moment `before`, worked out from the bookings made until then.
async function amountsBefore(spaceId: string, before: Date, places?: string[]) {
	const here = places && Prisma.join(places);
	// Leaves out what changes nothing: `open` and `container_move`, and over all
	// locations also `move`, `issue` and `return`.
	const amount = here
		? sql`CASE WHEN type = 'move'
				THEN quantity * ((toLocationId IN (${here})) - (fromLocationId IN (${here})))
				ELSE quantity * (COALESCE(toLocationId, fromLocationId) IN (${here})) END`
		: sql`quantity`;
	const types = here
		? sql`'open', 'container_move'`
		: sql`'open', 'container_move', 'move', 'issue', 'return'`;
	const rows = await prisma.$queryRaw<
		{ productId: string; quantity: Decimal | null }[]
	>`
		SELECT COALESCE(mergedFromId, productId) AS productId, SUM(${amount}) AS quantity
		FROM Movement
		WHERE spaceId = ${spaceId} AND createdAt < ${before} AND type NOT IN (${types})
		GROUP BY COALESCE(mergedFromId, productId)`;
	const merges = await prisma.priceChange.findMany({
		where: { spaceId, kind: 'merge', createdAt: { lt: before } },
		select: { productId: true, fromId: true },
	});
	const into = new Map(merges.map((m) => [m.fromId!, m.productId]));
	const amounts = new Map<string, Decimal>();
	for (const { productId, quantity } of rows) {
		let id = productId;
		while (into.has(id)) id = into.get(id)!;
		amounts.set(id, (amounts.get(id) ?? ZERO).plus(quantity ?? 0));
	}
	return amounts;
}

export type ValueFilter = {
	/// The end of this day in the time zone of the space; default now.
	day?: Date | null;
	/// With everything below it.
	locationId?: string | null;
	/// Empty: those without one.
	category?: string | null;
	/// Only lines without a price; the figures stay those of the whole.
	unpriced?: boolean | null;
};

/// What the stock is worth, by product and category, the most valuable first.
/// The total is the sum of the rounded lines.
export async function stockValue(spaceId: string, filter: ValueFilter) {
	const { timezone } = await prisma.space.findUniqueOrThrow({
		where: { id: spaceId },
		select: { timezone: true },
	});
	const today = dayIn(timezone, new Date(), 0);
	const day = filter.day ?? today;
	if (day > today) invalid('Invalid day');
	let before: Date | undefined;
	if (day < today) {
		const next = new Date(day);
		next.setUTCDate(next.getUTCDate() + 1);
		before = dayStart(timezone, next);
	}
	const places = filter.locationId
		? await placesUnder(spaceId, filter.locationId, before)
		: undefined;
	const [amounts, prices] = await Promise.all([
		before
			? amountsBefore(spaceId, before, places)
			: amountsNow(spaceId, places),
		averages(prisma, spaceId, { before }),
	]);
	// One of whatever is there: a statement takes 65,535 parameters.
	const { ownerUserId, organizationId } =
		await prisma.space.findUniqueOrThrow({ where: { id: spaceId } });
	const products = await prisma.product.findMany({
		where: { ownerUserId, organizationId },
		select: { id: true, name: true, baseUnit: true, category: true },
	});
	const all = products.flatMap(({ id, ...product }) => {
		const quantity = amounts.get(id);
		if (!quantity || quantity.isZero()) return [];
		const average = prices.get(id) ?? null;
		return {
			...product,
			category: product.category?.trim() || null,
			productId: id,
			quantity,
			average,
			value: average && worth(quantity, average),
		};
	});
	const sum = (lines: typeof all) =>
		lines.reduce((a, l) => a.plus(l.value ?? 0), ZERO);
	const byText = new Intl.Collator('de').compare;
	const categories = [...new Set(all.map((l) => l.category))].sort((a, b) =>
		a === null ? 1 : b === null ? -1 : byText(a, b)
	);
	const { category } = filter;
	const lines = all
		.filter((l) => category == null || (l.category ?? '') === category)
		.sort(
			(a, b) =>
				(b.value ?? ZERO).cmp(a.value ?? ZERO) ||
				byText(a.name, b.name) ||
				(a.productId < b.productId ? -1 : 1)
		);
	const unpriced = lines.filter((l) => !l.average);
	return {
		day,
		today,
		/// Everything that can be chosen, whatever is.
		categories,
		total: sum(lines),
		articles: lines.length,
		unpriced: unpriced.length,
		byCategory: categories
			.map((category) => {
				const its = lines.filter((l) => l.category === category);
				return {
					category,
					articles: its.length,
					value: its.some((l) => l.value) ? sum(its) : null,
				};
			})
			.filter((c) => c.articles)
			.sort((a, b) => (b.value ?? ZERO).cmp(a.value ?? ZERO)),
		lines: filter.unpriced ? unpriced : lines,
	};
}
export type StockValue = Awaited<ReturnType<typeof stockValue>>;

/// One page of the lines, for the screen.
export async function stockValuePage(
	spaceId: string,
	{ take, skip, ...filter }: ValueFilter & Page
) {
	assertPage({ take, skip });
	const { lines, ...value } = await stockValue(spaceId, filter);
	return {
		...value,
		lines: lines.slice(skip, skip + take),
		hasMore: lines.length > skip + take,
	};
}

/// A step of how stock and average of a product came about.
type Step = {
	id: string;
	seq: bigint;
	/// The movement, or the change that is none.
	type: MovementType | 'start' | 'correction' | 'merge';
	productId: string;
	at: Date;
	userId: string;
	quantity: Decimal | null;
	price: Decimal | null;
	note: string | null;
	fromId?: string | null;
	order: { id: string; number: string | null } | null;
	project: { id: string; name: string } | null;
};

/// Goes through the steps and works out stock and average after each of them,
/// from the bookings alone: `PriceChange.average` must say the same.
export function replay(steps: Step[]) {
	const states = new Map<string, Priced>();
	const into = new Map<string, string>();
	const of = (id: string): string => {
		const kept = into.get(id);
		return kept ? of(kept) : id;
	};
	return steps.map((step) => {
		const { type, quantity, price, fromId } = step;
		const id = of(step.productId);
		const now = states.get(id) ?? { stock: ZERO, average: null };
		let { stock, average } = now;
		if (type === 'merge') {
			const drop = states.get(of(fromId!));
			into.set(of(fromId!), id);
			if (drop) {
				average = afterMerge(now, drop);
				stock = stock.plus(drop.stock);
			}
		} else if (type === 'start' || type === 'correction') average = price;
		else {
			if (price) average = afterReceipt(now, quantity!, price);
			stock = stock.plus(quantity!);
		}
		states.set(id, { stock, average });
		return { ...step, stock, average };
	});
}

/// Everything that changed stock or average of a product, in the order it was
/// booked, with what a merge brought.
async function stepsOf(db: Tx, spaceId: string, productId: string) {
	const movements = await db.movement.findMany({
		where: {
			spaceId,
			productId,
			// These leave the stock as it is: a handed-out device is owned.
			type: {
				notIn: ['move', 'open', 'issue', 'return', 'container_move'],
			},
			quantity: { not: 0 },
		},
		select: {
			id: true,
			seq: true,
			type: true,
			mergedFromId: true,
			createdAt: true,
			userId: true,
			quantity: true,
			unitPrice: true,
			note: true,
			receipt: {
				select: { order: { select: { id: true, number: true } } },
			},
			project: { select: { id: true, name: true } },
		},
	});
	// With the products that went into it, also over several merges.
	const ids = [productId];
	const merges = await db.priceChange.findMany({
		where: { spaceId, kind: 'merge' },
		select: { productId: true, fromId: true },
	});
	for (const id of ids)
		ids.push(
			...merges.flatMap((m) => (m.productId === id ? m.fromId! : []))
		);
	const changes = await db.priceChange.findMany({
		where: {
			spaceId,
			productId: { in: ids },
			kind: { not: 'receipt' },
		},
		orderBy: { id: 'asc' },
	});
	const steps: Step[] = [
		...movements.map(
			({ mergedFromId, createdAt, unitPrice, receipt, ...m }) => ({
				...m,
				productId: mergedFromId ?? productId,
				at: createdAt,
				price: unitPrice,
				order: receipt?.order ?? null,
			})
		),
		...changes.map(({ id, kind, createdAt, ...c }) => ({
			...c,
			id: `price-${id}`,
			type: kind as 'start' | 'correction' | 'merge',
			at: createdAt,
			quantity: null,
			order: null,
			project: null,
		})),
	];
	// Stable: a change comes after the movement it names.
	return steps.sort((a, b) => Number(a.seq - b.seq));
}

/// How the average price of a product came about, the newest first, and what it
/// was bought for last.
/// shortcut: works out the whole history for each page, keep the stock with the
/// movement once a product has tens of thousands of bookings in a space.
export async function priceHistory(
	spaceId: string,
	productId: string,
	page: Page,
	db: Tx = prisma
) {
	assertPage(page);
	const steps = replay(await stepsOf(db, spaceId, productId)).reverse();
	const [stock] = await onHand(db, [{ spaceId, productId }]);
	const last = steps.find((s) => s.type === 'receive' && s.price);
	const { take, skip } = page;
	const shown = steps.slice(skip, skip + take);
	const names = new Map(
		(
			await db.product.findMany({
				where: {
					id: {
						in: shown.flatMap((s) => [
							s.productId,
							s.fromId ?? s.productId,
						]),
					},
				},
				select: { id: true, name: true },
			})
		).map((p) => [p.id, p.name])
	);
	return {
		average: await averageOf(db, spaceId, productId),
		stock: stock!,
		lastPurchase: last && {
			price: last.price!,
			at: last.at,
			order: last.order,
		},
		steps: shown.map((s) => ({
			...s,
			/// The other product of a merge, and what was booked on it before.
			mergedName:
				names.get(
					s.fromId ?? (s.productId === productId ? '' : s.productId)
				) ?? null,
		})),
		hasMore: steps.length > skip + take,
	};
}

/// Sets the average price of a product by hand: a starting price while it has
/// stock and none, or with `correct` another one, with a note. What is saved
/// already is no conflict: the retry after a lost answer.
export async function setPrice(
	{ userId, spaceId }: { userId: string; spaceId: string },
	productId: string,
	input: {
		price: string;
		/// The average the person saw.
		correct?: { note: string; average: string };
	}
) {
	const price = new Decimal(input.price);
	const { correct } = input;
	const note = correct ? text(correct.note, 'note', 1000) : null;
	const kind = correct ? 'correction' : 'start';
	return underBookingLocks(spaceId, async (tx) => {
		await assertModule(tx, spaceId, 'valuation');
		const product = await tx.product.findUniqueOrThrow({
			where: { id: productId },
		});
		if (product.deletedAt) invalid('Product is gone', 'PRODUCT_GONE');
		const last = await tx.priceChange.findFirst({
			where: { spaceId, productId },
			orderBy: { id: 'desc' },
		});
		const history = () =>
			priceHistory(spaceId, productId, { take: 50, skip: 0 }, tx);
		if (
			last?.kind === kind &&
			last.userId === userId &&
			last.note === note &&
			last.price?.eq(price)
		)
			return history();
		const average = last?.average ?? null;
		if (correct) {
			if (!average) invalid('There is no price yet', 'NO_PRICE');
			if (!average.eq(correct.average))
				invalid('The price changed', 'PRICE_CHANGED');
		} else {
			if (average) invalid('There is a price', 'PRICE_EXISTS');
			const [stock] = await onHand(tx, [{ spaceId, productId }]);
			if (stock!.lte(0)) invalid('Nothing in stock', 'NO_STOCK');
		}
		await addChange(tx, {
			spaceId,
			productId,
			kind,
			price,
			average: price,
			note,
			userId,
		});
		const said = (price: Decimal) => ({
			price: { price: price.toString(), unit: product.baseUnit },
		});
		await record(
			tx,
			spaceScope(spaceId),
			{ userId },
			{
				area: 'catalog',
				kind: 'price',
				id: productId,
				name: product.name,
				action: correct ? 'update' : 'start',
				before: average && said(average),
				after: { ...said(price), ...(note && { note }) },
			}
		);
		return history();
	});
}
