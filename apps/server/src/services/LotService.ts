import prisma from '../database.js';
import { Prisma } from '../generated/prisma/client.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';
import type { RowChange } from './CountState.js';
import { type OwnerKey, ownerWhere, withCodes } from './ProductService.js';
import { movementInclude } from './StockService.js';

const { Decimal } = Prisma;

const withProduct = {
	product: { include: withCodes },
} satisfies Prisma.LotInclude;

/// A lot of the owner's catalog with its product. One that a merge joined into a
/// batch of the kept product gives that batch.
export async function findLot(ownerKey: OwnerKey, id: string) {
	const lot = await prisma.lot.findFirst({
		where: { id, product: ownerWhere(ownerKey) },
		include: withProduct,
	});
	const keptId = lot?.product.mergedIntoId;
	return keptId
		? prisma.lot.findUnique({
				where: {
					productId_code: { productId: keptId, code: lot.code },
				},
				include: withProduct,
			})
		: lot;
}

/// The spaces that have or had the lot: a row of stock stays when it is empty.
export const spacesOfLot = (lotId: string) =>
	prisma.space.findMany({
		where: { stockItems: { some: { lotId } } },
		select: { id: true, name: true },
		orderBy: [{ name: 'asc' }, { id: 'asc' }],
	});

/// The lots of a product in these spaces, the newest first.
export function listLots(input: {
	productId: string;
	spaceIds: string[];
	search?: string | null;
	take: number;
}) {
	const { productId, spaceIds, take } = input;
	if (!Number.isInteger(take) || take < 1 || take > 200) {
		throw new HttpError(400, ErrorCodes.VALIDATION);
	}
	const search = input.search?.trim();
	return prisma.lot.findMany({
		where: {
			productId,
			stockItems: { some: { spaceId: { in: spaceIds } } },
			...(search && { code: { contains: search } }),
		},
		orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
		take,
	});
}

/// What the lot did in these spaces, from the rows each booking changed:
/// `Movement.lotId` is only the first lot of a booking.
/// shortcut: the database reads all bookings of the product for it (45 ms with
/// 10,000 of them among 50,000), a table of the lots of each booking once there
/// are hundreds of thousands.
export const lotTrace = (of: TraceOf) =>
	// One snapshot: the figures and the stock belong together.
	prisma.$transaction((tx) => traceIn(tx, of), {
		isolationLevel: 'RepeatableRead',
		timeout: 30_000,
	});

type TraceOf = {
	lot: NonNullable<Awaited<ReturnType<typeof findLot>>>;
	spaces: { id: string; name: string }[];
	elsewhere: boolean;
};

async function traceIn(
	tx: Prisma.TransactionClient,
	{ lot, spaces, elsewhere }: TraceOf
) {
	const spaceIds = spaces.map((s) => s.id);
	const ids = await tx.$queryRaw<{ id: string }[]>`
		SELECT id FROM Movement
		WHERE productId = ${lot.productId} AND spaceId IN (${Prisma.join(spaceIds)})
			AND rowChanges LIKE ${`%${lot.id}%`}`;
	const movements = await tx.movement.findMany({
		where: { id: { in: ids.map((m) => m.id) } },
		include: movementInclude,
		orderBy: [{ occurredAt: 'asc' }, { seq: 'asc' }],
	});
	let received = new Decimal(0);
	let corrected = new Decimal(0);
	let used = new Decimal(0);
	const uses = new Map<string | null, Prisma.Decimal>();
	const steps = movements.map((movement) => {
		const deltas = (movement.rowChanges as RowChange[])
			.filter((c) => c.lotId === lot.id)
			.map((c) => new Decimal(c.delta));
		const sum = deltas.reduce((a, b) => a.plus(b), new Decimal(0));
		const { type, note } = movement;
		if (type === 'move' || type === 'open') {
			const moved = deltas.filter((d) => d.gt(0));
			return {
				movement,
				quantity: moved.reduce((a, b) => a.plus(b), new Decimal(0)),
			};
		}
		if (type === 'receive' || type === 'migration')
			received = received.plus(sum);
		// Emptying a row below zero is a correction, nothing was used.
		else if ((type === 'consume' || type === 'empty') && !sum.gt(0)) {
			used = used.minus(sum);
			if (!sum.isZero())
				uses.set(note, (uses.get(note) ?? new Decimal(0)).minus(sum));
		} else corrected = corrected.plus(sum);
		return { movement, quantity: sum };
	});
	const rows = await tx.stockItem.findMany({
		where: {
			lotId: lot.id,
			spaceId: { in: spaceIds },
			quantity: { not: 0 },
		},
		include: { location: true },
		orderBy: [{ location: { name: 'asc' } }, { id: 'asc' }],
	});
	const places = new Map<
		string,
		{
			location: (typeof rows)[number]['location'];
			quantity: Prisma.Decimal;
		}
	>();
	for (const { location, quantity } of rows) {
		const place = places.get(location.id);
		if (place) place.quantity = place.quantity.plus(quantity);
		else places.set(location.id, { location, quantity });
	}
	return {
		lot,
		product: lot.product,
		spaces,
		elsewhere,
		received,
		corrected,
		used,
		inStock: rows.reduce((a, r) => a.plus(r.quantity), new Decimal(0)),
		steps,
		places: [...places.values()],
		uses: [...uses]
			.map(([note, quantity]) => ({ note, quantity }))
			.sort(
				(a, b) =>
					Number(!a.note) - Number(!b.note) ||
					b.quantity.comparedTo(a.quantity)
			),
	};
}
export type LotTrace = Awaited<ReturnType<typeof lotTrace>>;
