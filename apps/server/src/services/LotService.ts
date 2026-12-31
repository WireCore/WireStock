import prisma from '../database.js';
import { Prisma } from '../generated/prisma/client.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';
import { assignmentInclude } from './AssignmentService.js';
import type { By } from './AuditService.js';
import type { RowChange } from './CountState.js';
import {
	changeProduct,
	MAX_BULK,
	type OwnerKey,
	ownerWhere,
	withCodes,
} from './ProductService.js';
import type { ProjectName } from './projectName.js';
import { lotCode, movementInclude, stockInclude } from './StockService.js';
import { assertLive } from './SupplierService.js';

const { Decimal } = Prisma;

const withProduct = {
	product: { include: withCodes },
	supplier: { select: { name: true } },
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

const inStock = { quantity: { not: 0 } } satisfies Prisma.StockItemWhereInput;
const withDevice = {
	...withProduct,
	stockItems: { where: inStock, include: stockInclude },
	assignments: { where: { returnedAt: null }, include: assignmentInclude },
} satisfies Prisma.LotInclude;
type DeviceRow = Prisma.LotGetPayload<{ include: typeof withDevice }>;

/// The device for somebody who reads these spaces.
function deviceFor(spaceIds: string[], row: DeviceRow, first?: string) {
	const { product, stockItems, assignments, ...lot } = row;
	const here = stockItems.filter((r) => spaceIds.includes(r.spaceId));
	const stockItem = here.find((r) => r.spaceId === first) ?? here[0] ?? null;
	const status = stockItem
		? ('available' as const)
		: stockItems.length
			? ('elsewhere' as const)
			: assignments.length
				? ('issued' as const)
				: ('gone' as const);
	const assignment =
		assignments.find((a) => spaceIds.includes(a.spaceId)) ?? null;
	// Of one that is where they may not look, not its date or supplier either.
	const hidden =
		status === 'elsewhere' || (status === 'issued' && !assignment);
	return {
		lot: hidden ? { ...lot, expiresOn: null, supplierId: null } : lot,
		product,
		stockItem,
		assignment,
		status,
	};
}

/// Lots with a row in these spaces, also an empty one.
export const seenIn = (spaceIds: string[]): Prisma.LotWhereInput => ({
	stockItems: { some: { spaceId: { in: spaceIds } } },
});
const isOut = { returnedAt: null } satisfies Prisma.AssignmentWhereInput;
/// In stock or with a person, anywhere.
const owned: Prisma.LotWhereInput = {
	OR: [{ stockItems: { some: inStock } }, { assignments: { some: isOut } }],
};
/// What somebody who has the number may learn: that the device is somewhere.
const seenOrOwned = (spaceIds: string[]): Prisma.LotWhereInput => ({
	OR: [seenIn(spaceIds), owned],
});

export async function getDevice(id: string, spaceIds: string[]) {
	const row = await prisma.lot.findFirst({
		where: { id, kind: 'serial' },
		include: withDevice,
	});
	return row && deviceFor(spaceIds, row);
}

/// The device with this number; first the one that is in stock in `spaceId`,
/// then in another space of these.
export async function deviceByCode(input: {
	code: string;
	spaceId: string;
	spaceIds: string[];
	visible: Prisma.ProductWhereInput;
}) {
	const { code, spaceId, spaceIds, visible } = input;
	const rows = await prisma.lot.findMany({
		where: {
			kind: 'serial',
			code: code.trim(),
			product: { AND: [visible, { deletedAt: null }] },
			...seenOrOwned(spaceIds),
		},
		include: withDevice,
		orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
	});
	const devices = rows.map((row) => deviceFor(spaceIds, row, spaceId));
	return (
		devices.find((d) => d.stockItem?.spaceId === spaceId) ??
		devices.find((d) => d.stockItem) ??
		devices.find((d) => d.assignment) ??
		devices[0] ??
		null
	);
}

/// shortcut: sorts all matching numbers in memory, page in the database once a
/// product has tens of thousands of devices.
export async function listDevices(input: {
	spaceIds: string[];
	visible: Prisma.ProductWhereInput;
	productId?: string | null;
	search?: string | null;
	codes?: string[] | null;
	take: number;
}) {
	const { spaceIds, visible, productId, codes, take } = input;
	if (
		!Number.isInteger(take) ||
		take < 1 ||
		take > 1000 ||
		(codes && codes.length > MAX_BULK)
	) {
		throw new HttpError(400, ErrorCodes.VALIDATION);
	}
	const search = input.search?.trim();
	const ofProduct: Prisma.LotWhereInput = {
		kind: 'serial',
		...(productId
			? { productId }
			: { product: { AND: [visible, { deletedAt: null }] } }),
	};
	const found =
		productId || search || codes
			? await prisma.lot.findMany({
					where: {
						AND: [
							ofProduct,
							codes ? seenOrOwned(spaceIds) : seenIn(spaceIds),
							search ? { code: { contains: search } } : {},
							codes
								? { code: { in: codes.map((c) => c.trim()) } }
								: {},
						],
					},
					select: {
						id: true,
						code: true,
						_count: {
							select: {
								stockItems: { where: inStock },
								assignments: { where: isOut },
							},
						},
					},
				})
			: [];
	const order = new Intl.Collator('en', { numeric: true });
	const ids = found
		.sort(
			(a, b) =>
				Number(!a._count.stockItems) - Number(!b._count.stockItems) ||
				Number(!a._count.assignments) - Number(!b._count.assignments) ||
				order.compare(a.code, b.code)
		)
		.slice(0, take)
		.map((l) => l.id);
	const rows = new Map(
		(
			await prisma.lot.findMany({
				where: { id: { in: ids } },
				include: withDevice,
			})
		).map((r) => [r.id, r])
	);
	const here = { ...inStock, spaceId: { in: spaceIds } };
	const count = (...where: Prisma.LotWhereInput[]) =>
		productId
			? prisma.lot.count({ where: { AND: [ofProduct, ...where] } })
			: 0;
	const unnamed = productId
		? await prisma.stockItem.findMany({
				where: {
					...here,
					productId,
					product: { tracking: 'serial' },
					OR: [{ lotId: null }, { lot: { kind: 'batch' } }],
				},
				include: stockInclude,
				orderBy: [{ location: { name: 'asc' } }, { id: 'asc' }],
			})
		: [];
	const goods = unnamed.reduce((n, r) => n.plus(r.quantity), new Decimal(0));
	return {
		devices: ids.flatMap((id) => {
			const row = rows.get(id);
			return row ? [deviceFor(spaceIds, row)] : [];
		}),
		hasMore: found.length > ids.length,
		spaces: await prisma.space.findMany({
			where: { id: { in: spaceIds } },
			select: { id: true, name: true },
			orderBy: [{ name: 'asc' }, { id: 'asc' }],
		}),
		total: goods.plus(await count(owned, seenIn(spaceIds))),
		available: goods.plus(await count({ stockItems: { some: here } })),
		elsewhere: (await count(owned, { NOT: seenIn(spaceIds) })) > 0,
		unnamed,
	};
}

/// Corrects the number of a device, under the catalog lock as every booking.
export async function renameDevice(
	by: By,
	lot: NonNullable<Awaited<ReturnType<typeof findLot>>>,
	text: string
) {
	const code = lotCode(text);
	await changeProduct(by, lot.product, async (tx) => {
		const now = await tx.lot.findUniqueOrThrow({ where: { id: lot.id } });
		const { productId } = now;
		const other = await tx.lot.findUnique({
			where: { productId_code: { productId, code } },
		});
		if (other && other.id !== lot.id)
			throw new HttpError(400, ErrorCodes.VALIDATION, 'SERIAL_TAKEN');
		if (now.code === code) return null;
		await tx.lot.update({ where: { id: lot.id }, data: { code } });
		return { before: { serial: now.code }, after: { serial: code } };
	});
}

/// Corrects who the lot came from, `null` clears it; under the same lock.
export async function changeLotSupplier(
	by: By,
	lot: NonNullable<Awaited<ReturnType<typeof findLot>>>,
	supplierId: string | null
) {
	// `changeProduct` raises the revision before it knows of a change.
	if (lot.supplierId === supplierId) return;
	await changeProduct(by, lot.product, async (tx) => {
		const now = await tx.lot.findUniqueOrThrow({
			where: { id: lot.id },
			include: withProduct,
		});
		if (now.supplierId === supplierId) return null;
		if (supplierId) await assertLive(tx, by.spaceId, supplierId);
		const { supplier } = await tx.lot.update({
			where: { id: lot.id },
			data: { supplierId },
			include: withProduct,
		});
		const told = (s: typeof supplier) => ({
			lotSupplier: { code: now.code, supplier: s?.name ?? null },
		});
		return { before: told(now.supplier), after: told(supplier) };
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
	let handedOut = new Decimal(0);
	const uses = new Map<
		string,
		{
			project: ProjectName | null;
			note: string | null;
			quantity: Prisma.Decimal;
		}
	>();
	const steps = movements.map((movement) => {
		const deltas = (movement.rowChanges as RowChange[])
			.filter((c) => c.lotId === lot.id)
			.map((c) => new Decimal(c.delta));
		const sum = deltas.reduce((a, b) => a.plus(b), new Decimal(0));
		const { type, project, note } = movement;
		// Back from a project it was taken for in one of these spaces.
		const back =
			type === 'receive' &&
			project &&
			spaceIds.includes(movement.takenFromId ?? '');
		if (type === 'move' || type === 'open') {
			const moved = deltas.filter((d) => d.gt(0));
			return {
				movement,
				quantity: moved.reduce((a, b) => a.plus(b), new Decimal(0)),
			};
		}
		if ((type === 'receive' && !back) || type === 'migration')
			received = received.plus(sum);
		else if (type === 'issue' || type === 'return')
			handedOut = handedOut.minus(sum);
		// Emptying a row below zero is a correction, nothing was used.
		else if (
			back ||
			((type === 'consume' || type === 'empty') && !sum.gt(0))
		) {
			used = used.minus(sum);
			const key = project ? `p${project.id}` : `n${note ?? ''}`;
			const use = uses.get(key) ?? {
				project,
				note: project ? null : note,
				quantity: new Decimal(0),
			};
			uses.set(key, { ...use, quantity: use.quantity.minus(sum) });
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
		handedOut,
		inStock: rows.reduce((a, r) => a.plus(r.quantity), new Decimal(0)),
		steps,
		places: [...places.values()],
		uses: [...uses.values()]
			.filter((u) => !u.quantity.isZero())
			.sort(
				(a, b) =>
					Number(!a.project && !a.note) -
						Number(!b.project && !b.note) ||
					b.quantity.comparedTo(a.quantity)
			),
	};
}
export type LotTrace = Awaited<ReturnType<typeof lotTrace>>;
