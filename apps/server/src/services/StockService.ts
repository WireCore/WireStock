import { createHash, randomUUID } from 'node:crypto';
import prisma from '../database.js';
import {
	type Location,
	type Lot,
	type LotKind,
	type Movement,
	Prisma,
	type StockItem,
} from '../generated/prisma/client.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';
import {
	addsBeside,
	alreadyCounted,
	closedLines,
	type CountedRow,
	countsSince,
	covers,
	dayDate,
	dayText,
	issuedLots,
	latestFirst,
	namesRow,
	OPEN_COUNT,
	openLines,
	type RowChange,
	rowKey,
	type RowKey,
	rowsSeen,
	rowsSince,
	unsettled,
} from './CountState.js';
import { averageOf, receiptPriced } from './AveragePrice.js';
import { assertWithinLimit } from './LimitService.js';
import * as LocationService from './LocationService.js';
import { assertModule, assertModuleAt } from './modules.js';
import {
	bookingTransaction,
	noteChange,
	syncMinStock,
	underBookingLocks,
} from './MinStockService.js';
import {
	addProduct,
	findOrCreateByName,
	idOrMerged,
	lockCatalog,
	MAX_BULK,
	normalizeCode,
	ownerOfSpace,
	ownerWhere,
	productSearch,
	toBase,
	withCodes,
} from './ProductService.js';
import { projectName } from './projectName.js';
import { assertOpen, started, valueOfReturn } from './ProjectService.js';
import { lockSpaces } from './SpaceService.js';
import { nameSupplier } from './SupplierService.js';

type Tx = Prisma.TransactionClient;
type Decimal = Prisma.Decimal;
const { Decimal } = Prisma;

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

export const stockInclude = {
	product: { include: withCodes },
	location: true,
} satisfies Prisma.StockItemInclude;

export const movementInclude = {
	product: { include: withCodes },
	fromLocation: true,
	toLocation: true,
	movedLocation: true,
	receipt: {
		include: {
			order: { select: { id: true, number: true, supplierName: true } },
		},
	},
	project: projectName,
} satisfies Prisma.MovementInclude;
export type BookedMovement = Prisma.MovementGetPayload<{
	include: typeof movementInclude;
}>;

export type BookingInput = {
	movementId: string;
	spaceId: string;
	/// Not in the API: `migration` is a receipt of a known product (imports),
	/// `issue` and `return` belong to an assignment (`AssignmentService`).
	type:
		| 'receive'
		| 'consume'
		| 'move'
		| 'adjust'
		| 'empty'
		| 'open'
		| 'identify'
		| 'migration'
		| 'issue'
		| 'return';
	productId?: string | null;
	productName?: string | null;
	/// Base unit of the product a free-text receipt creates.
	productUnit?: string | null;
	code?: string | null;
	locationId?: string | null;
	toLocationId?: string | null;
	/// The row a consume, move, adjust or empty acts on (instead of FEFO);
	/// required for open and identify.
	stockItemId?: string | null;
	/// A lot of the product that this space has or had.
	lotId?: string | null;
	/// Several devices to consume or move in one booking.
	lotIds?: string[] | null;
	/// Only to receive: the batch or serial number, created if it is new. The
	/// import also counts a batch by it; `book` refuses that.
	lotCode?: string | null;
	/// To receive or identify devices: one serial number for each. The import
	/// also counts by them: each is there, or with quantity 0 none is.
	lotCodes?: string[] | null;
	/// To receive a lot: who it came from.
	supplierId?: string | null;
	/// A `Decimal` scalar string.
	quantity?: string | null;
	/// Only to receive: net EUR for one base unit.
	unitPrice?: string | null;
	/// `quantity` is in this unit of the product.
	unitId?: string | null;
	/// The unit's factor the person saw; it wins over today's.
	unitFactor?: string | null;
	/// For open null keeps the row's date, absent computes it.
	expiresOn?: Date | null;
	/// For open, default today. What comes back from a project says the opening
	/// day it had. The import receives and counts opened rows by it; `book`
	/// refuses it there. Absent when it counts a lot: opened or not, and an absent
	/// `expiresOn` is any date.
	openedOn?: Date | null;
	/// Of the import: some of the batch has `expiresOn` already and the rest has no
	/// date, so it is the date of these goods and not of the batch.
	apart?: boolean;
	note?: string | null;
	/// Of a consume: what it is for. Of a receive: where it comes back from.
	projectId?: string | null;
	/// Of a receive with `projectId`: the space it was taken from, else this one.
	takenFromSpaceId?: string | null;
	occurredAt?: Date | null;
	/// The clock of the device when it sent the booking.
	sentAt?: Date | null;
	/// Not in the API: the chat client that books for the person.
	clientName?: string;
	/// Not in the API: a consume or move that takes more than is there is refused
	/// (NOT_ENOUGH), not booked as negative stock.
	onlyInStock?: boolean;
	/// Not in the API: the receipt of an order that books it.
	receipt?: {
		receiptId: string;
		orderLineId: string;
		unitPrice: Prisma.Decimal | null;
	};
};

type Booker = { user: { id: string } | null };

export const hashOf = (userId: string, payload: unknown) =>
	createHash('sha256')
		.update(JSON.stringify([userId, payload]))
		.digest('hex');

/// `at`, a time of a device, on the server's clock: as long ago as it was for
/// the device when it sent the request (`sentAt`). Call it before waiting for
/// a lock, and keep it out of payload hashes, a retry has another `sentAt`.
export function serverTime(at?: Date | null, sentAt?: Date | null) {
	if (!at || !sentAt) return at;
	const ago = Math.max(sentAt.getTime() - at.getTime(), 0);
	return new Date(Math.max(Date.now() - ago, 0));
}

export const ID_TAKEN = 'Movement id already used for another booking';
const idTaken = () => invalid(ID_TAKEN);

/// The same id booked at the same time in another space.
async function idUnique<T>(work: Promise<T>): Promise<T> {
	try {
		return await work;
	} catch (error) {
		if (
			error instanceof Prisma.PrismaClientKnownRequestError &&
			error.code === 'P2002'
		) {
			idTaken();
		}
		throw error;
	}
}

/// Runs `work` once per movement id: under the space lock (of all spaces it
/// writes to or points at), a known id with the
/// same payload hash (or one of `sameAs`) gives `replay` (no second booking),
/// another payload VALIDATION. READ COMMITTED, so reads after the lock see what
/// the previous holder committed.
export async function once<T>(
	spaceIds: string | string[],
	movementId: string,
	payloadHash: string,
	replay: (tx: Tx, movement: Movement) => Promise<T>,
	work: (tx: Tx) => Promise<T>,
	sameAs?: (tx: Tx) => Promise<string[]>
): Promise<T> {
	LocationService.assertMovementId(movementId);
	return idUnique(
		bookingTransaction(async (tx) => {
			await lockSpaces(tx, [spaceIds].flat());
			const done = await tx.movement.findUnique({
				where: { id: movementId },
			});
			if (!done) return work(tx);
			if (
				done.payloadHash !== payloadHash &&
				!(await sameAs?.(tx))?.includes(done.payloadHash)
			) {
				idTaken();
			}
			return replay(tx, done);
		})
	);
}

/// Whatever decides about a row reads its lot too.
const withLot = { lot: true } satisfies Prisma.StockItemInclude;
type Row = Prisma.StockItemGetPayload<{ include: typeof withLot }>;

/// The best-before date of a row. One booked before its lot had a date stays
/// without: clients count it by that key. It is as good as the lot.
export const expiryOf = (row: {
	expiresOn: Date | null;
	lot?: Pick<Lot, 'expiresOn'> | null;
}) => row.expiresOn ?? row.lot?.expiresOn ?? null;

/// Rows by `expiryOf`.
export const expiring = (expiresOn: Date | Prisma.DateTimeFilter) => ({
	OR: [{ expiresOn }, { expiresOn: null, lot: { expiresOn } }],
});

/// Opened amounts first, then by best-before date; ties keep their order.
const fefo = (rows: Row[]) =>
	[...rows].sort(
		(a, b) =>
			Number(!a.openedOn) - Number(!b.openedOn) ||
			(expiryOf(a)?.getTime() ?? Infinity) -
				(expiryOf(b)?.getTime() ?? Infinity)
	);

type StockKey = Pick<
	Row,
	'spaceId' | 'productId' | 'locationId' | 'expiresOn'
> & {
	/// Without one the unopened row.
	openedOn?: Date | null;
	/// Without one the row of no lot.
	lotId?: string | null;
};

/// The row of (product, location, best-before date, opening day, lot), created
/// empty if missing.
async function rowFor(
	tx: Tx,
	{
		spaceId,
		productId,
		locationId,
		expiresOn,
		openedOn = null,
		lotId = null,
	}: StockKey
): Promise<Row> {
	const key = { productId, locationId, expiresOn, openedOn, lotId };
	return (
		(await tx.stockItem.findFirst({ where: key, include: withLot })) ??
		tx.stockItem.create({
			data: { spaceId, ...key, quantity: 0 },
			include: withLot,
		})
	);
}

/// The space's row by id. One that a merge joined into a row of the kept
/// product gives that row, with the `joined` amount it had there.
async function rowById(
	tx: Tx,
	spaceId: string,
	id: string
): Promise<{ row: Row; joined: Decimal | null }> {
	const row = await tx.stockItem.findFirst({
		where: { id, spaceId },
		include: { ...withLot, product: { select: { mergedIntoId: true } } },
	});
	if (!row) return invalid('Invalid stockItemId');
	const keptId = row.product.mergedIntoId;
	if (!keptId) return { row, joined: null };
	return {
		row: await rowFor(tx, { ...row, productId: keptId }),
		joined: row.joinedQuantity,
	};
}

/// What a late count takes off a row that a merge joined: the kept row may have
/// been used up meanwhile, and a count never makes stock negative.
const atMostLeft = (row: StockItem, wanted: Decimal) =>
	Decimal.min(wanted, Decimal.max(row.quantity, 0));

/// What a booking takes from: a product at a place, of it only a lot or a date.
type Source = {
	spaceId: string;
	productId: string;
	locationId: string;
	expiresOn?: Date | null;
	lot?: Lot | null;
};

/// A row that is not stored yet: `id` is empty. `rowFor` stores it.
const missingRow = (
	{ spaceId, productId, locationId, expiresOn }: Source,
	lot: Lot | null
): Row => ({
	id: '',
	spaceId,
	productId,
	locationId,
	expiresOn: expiresOn ?? lot?.expiresOn ?? null,
	openedOn: null,
	lotId: lot?.id ?? null,
	lot,
	quantity: new Decimal(0),
	needsReview: false,
	joinedQuantity: null,
	updatedAt: new Date(),
});

/// The rows to take from, opened ones first, then the earliest best-before
/// date: those of `expiresOn` and `lot`, else all (none: an empty unopened row).
async function rowsFrom(tx: Tx, source: Source): Promise<Row[]> {
	const { productId, locationId, expiresOn, lot } = source;
	const rows = fefo(
		await tx.stockItem.findMany({
			where: {
				productId,
				locationId,
				...(expiresOn && expiring(expiresOn)),
				...(lot && { lotId: lot.id }),
			},
			include: withLot,
			orderBy: [{ openedOn: 'asc' }, { id: 'asc' }],
		})
	);
	return rows.length ? rows : [missingRow(source, lot ?? null)];
}

/// How much a withdrawal takes from which row, for the booking and its
/// preview. Reads only: a row may be a `missingRow`. `picked` is the row the
/// booking names.
async function withdrawal(
	tx: Tx,
	source: Source,
	quantity: Decimal,
	picked: Row | null
) {
	const { productId, locationId, lot } = source;
	const here = { productId, locationId };
	const rows = picked ? [picked] : await rowsFrom(tx, source);
	// Packs of the named row may have been opened meanwhile
	// (an offline phone): the missing part comes from there.
	if (picked && !picked.openedOn && quantity.gt(picked.quantity)) {
		rows.push(
			...fefo(
				await tx.stockItem.findMany({
					where: {
						...here,
						openedOn: { not: null },
						lotId: picked.lotId,
					},
					include: withLot,
					orderBy: [{ openedOn: 'asc' }, { id: 'asc' }],
				})
			)
		);
	}
	let short = picked ?? rows.at(-1)!;
	// No device is there less than not at all; which one is missing nobody
	// said, unless the booking names it (`assertSerials` refuses that).
	if (short.lot?.kind === 'serial' && !lot) {
		short =
			(await tx.stockItem.findFirst({
				where: { ...here, lotId: null, openedOn: null },
				include: withLot,
				orderBy: [{ expiresOn: 'asc' }, { id: 'asc' }],
			})) ?? missingRow(source, null);
	}
	return split(rows, quantity, short);
}

/// Positive rows in order (FEFO), devices only whole; what is left after them
/// makes `short` negative.
function split(rows: Row[], quantity: Decimal, short: Row) {
	const parts = new Map<string, { row: Row; take: Decimal }>();
	let rest = quantity;
	for (const row of rows) {
		if (rest.lte(0)) break;
		if (row.quantity.lte(0)) continue;
		let take = Decimal.min(row.quantity, rest);
		if (row.lot?.kind === 'serial') take = take.floor();
		if (take.isZero()) continue;
		parts.set(row.id, { row, take });
		rest = rest.minus(take);
	}
	if (rest.gt(0)) {
		const part = parts.get(short.id);
		parts.set(short.id, {
			row: short,
			take: (part?.take ?? new Decimal(0)).plus(rest),
		});
	}
	return [...parts.values()];
}

export const changeOf = (
	row: Pick<StockItem, 'locationId' | 'expiresOn' | 'openedOn' | 'lotId'>,
	delta: Decimal
): RowChange => ({
	locationId: row.locationId,
	expiresOn: dayText(row.expiresOn),
	openedOn: dayText(row.openedOn),
	...(row.lotId && { lotId: row.lotId }),
	delta: delta.toString(),
});

/// Adds `delta`; a negative result marks the row for review, an empty one of a
/// tracked product has nothing to review. A count (`counted`) sets the quantity and clears the
/// mark. `changes` is what the movement keeps of it.
const change = (
	tx: Tx,
	row: StockItem,
	delta: Decimal,
	changes: RowChange[],
	{ tracking }: { tracking: string },
	counted = false
) => {
	changes.push({ ...changeOf(row, delta), ...(counted && { set: true }) });
	noteChange(tx, row, delta);
	const quantity = row.quantity.plus(delta);
	return tx.stockItem.update({
		where: { id: row.id },
		data: {
			quantity,
			needsReview:
				!counted &&
				!(tracking !== 'none' && quantity.isZero()) &&
				(row.needsReview || quantity.isNeg()),
		},
	});
};

/// Takes from `row` and adds to the `target` row. Goods whose lot nobody named
/// keep the mark for review.
async function shift(
	tx: Tx,
	row: Row,
	target: StockKey,
	take: Decimal,
	changes: RowChange[],
	product: { tracking: string }
) {
	await change(tx, row, take.neg(), changes, product);
	const to = await rowFor(tx, target);
	const unnamed =
		row.needsReview && !row.lotId && product.tracking !== 'none';
	await change(
		tx,
		{ ...to, needsReview: to.needsReview || unnamed },
		take,
		changes,
		product
	);
}

const keyOf = (r: RowKey & { productId: string; locationId: string }) =>
	`${r.productId}:${r.locationId}:${rowKey(r)}`;
const stockKey = (
	row: Pick<
		StockItem,
		'productId' | 'locationId' | 'expiresOn' | 'openedOn' | 'lotId'
	>
) =>
	keyOf({
		...row,
		expiresOn: dayText(row.expiresOn),
		openedOn: dayText(row.openedOn),
	});

/// Of one statement of `correctRows`.
const CORRECTIONS = 1000;

/// Books what a stock count corrects, each row once (created if missing). Only
/// a row that stays negative keeps the mark for review. A few statements for
/// all: a big count has thousands of corrections, and every booking in the
/// space waits meanwhile.
export async function correctRows(
	tx: Tx,
	input: {
		userId: string;
		session: { id: string; spaceId: string };
		corrections: (RowChange & { productId: string })[];
		occurredAt: Date;
	}
) {
	const { userId, session, occurredAt, corrections } = input;
	const { spaceId } = session;
	for (let i = 0; i < corrections.length; i += CORRECTIONS) {
		const part = corrections.slice(i, i + CORRECTIONS);
		const stock = new Map(
			(
				await tx.stockItem.findMany({
					where: {
						spaceId,
						productId: { in: part.map((c) => c.productId) },
						locationId: { in: part.map((c) => c.locationId) },
					},
				})
			).map((row) => [stockKey(row), row])
		);
		const missing = part
			.filter((c) => !stock.has(keyOf(c)))
			.map((c) => ({
				id: randomUUID(),
				spaceId,
				productId: c.productId,
				locationId: c.locationId,
				expiresOn: dayDate(c.expiresOn),
				openedOn: dayDate(c.openedOn),
				lotId: c.lotId ?? null,
				quantity: new Decimal(0),
			}));
		if (missing.length) await tx.stockItem.createMany({ data: missing });
		const created = new Map(missing.map((row) => [stockKey(row), row]));
		const changes = part.map((c) => {
			const row = (stock.get(keyOf(c)) ?? created.get(keyOf(c)))!;
			const delta = new Decimal(c.delta);
			noteChange(tx, row, delta);
			return { row, delta, quantity: row.quantity.plus(delta) };
		});
		// MariaDB assigns from left to right: `needsReview` sees the new quantity.
		await tx.$executeRaw`UPDATE StockItem SET updatedAt = ${new Date()}, quantity = CASE id ${Prisma.join(
			changes.map(
				(c) => Prisma.sql`WHEN ${c.row.id} THEN ${c.quantity.toFixed()}`
			),
			' '
		)} END, needsReview = quantity < 0 WHERE id IN (${Prisma.join(changes.map((c) => c.row.id))})`;
		await tx.movement.createMany({
			data: changes.map(({ row, delta }) => ({
				id: randomUUID(),
				spaceId,
				type: 'adjust' as const,
				productId: row.productId,
				stockItemId: row.id,
				lotId: row.lotId,
				quantity: delta,
				toLocationId: row.locationId,
				expiresOn: row.expiresOn,
				userId,
				occurredAt,
				payloadHash: '',
				countSessionId: session.id,
				rowChanges: [changeOf(row, delta)],
			})),
		});
	}
}

const setJoined = (tx: Tx, id: string, joinedQuantity: Decimal) =>
	tx.stockItem.updateMany({ where: { id }, data: { joinedQuantity } });

/// What was taken on a project comes back.
const isBack = ({ type, projectId }: BookingInput) =>
	type === 'receive' && !!projectId;

const MODULE_OF = { batch: 'batches', serial: 'serials' } as const;

/// The code of a lot as it is stored.
export function lotCode(code: string) {
	const clean = code.trim();
	if (!clean || clean.length > 64) invalid('Invalid lotCode');
	return clean;
}

/// The lot `id` of the product. One of a merged product whose code the kept
/// product had already gives the kept product's lot.
export async function lotOf(tx: Tx, productId: string, id: string) {
	const lot = await tx.lot.findFirst({
		where: {
			id,
			product: { OR: [{ id: productId }, { mergedIntoId: productId }] },
		},
	});
	const kept =
		lot && lot.productId !== productId
			? await tx.lot.findUnique({
					where: { productId_code: { productId, code: lot.code } },
				})
			: lot;
	return kept ?? invalid('Invalid lotId');
}

/// The lot a booking names by id: one this space has or had a row of.
async function lotInSpace(
	tx: Tx,
	spaceId: string,
	productId: string,
	id: string
) {
	const lot = await lotOf(tx, productId, id);
	const known = await tx.stockItem.count({
		where: { lotId: lot.id, spaceId },
	});
	return known ? lot : invalid('Invalid lotId');
}

/// The lots a booking names. The code of a receipt that is new makes one, while
/// the module is on in the space. The caller holds the catalog lock.
async function lotsOf(
	tx: Tx,
	product: { id: string; tracking: string },
	input: BookingInput
): Promise<Lot[]> {
	const { spaceId, type, lotId, lotIds, lotCode: one, lotCodes } = input;
	// It comes back as what it was taken as, also into another space.
	if (isBack(input)) return lotId ? [await lotOf(tx, product.id, lotId)] : [];
	const counts = type === 'adjust';
	if (lotCodes && !counts && product.tracking !== 'serial')
		invalid('The product has no serial numbers', 'NOT_TRACKED');
	const lots: Lot[] = [];
	for (const id of lotIds ?? (lotId ? [lotId] : []))
		lots.push(await lotInSpace(tx, spaceId, product.id, id));
	if (lotIds && lots.some((l) => l.kind !== 'serial'))
		invalid('Invalid lotIds');
	for (const text of lotCodes ?? (one == null ? [] : [one])) {
		const key = { productId: product.id, code: lotCode(text) };
		const known = await tx.lot.findUnique({
			where: { productId_code: key },
		});
		if (known) lots.push(known);
		else {
			if (
				product.tracking === 'none' ||
				(lotCodes && product.tracking !== 'serial')
			)
				invalid('The product is not tracked', 'NOT_TRACKED');
			const kind = product.tracking as LotKind;
			// eslint-disable-next-line security/detect-object-injection -- closed union
			await assertModule(tx, spaceId, MODULE_OF[kind]);
			lots.push(await tx.lot.create({ data: { ...key, kind } }));
		}
	}
	const others = lots.filter((l) => l.kind !== product.tracking);
	if (
		(type === 'receive' || type === 'identify' || (one ?? lotCodes)) &&
		others.length &&
		// What lies there can be counted, whatever the product asks for now.
		(!counts ||
			(
				await tx.stockItem.groupBy({
					by: ['lotId'],
					where: {
						lotId: { in: others.map((l) => l.id) },
						locationId: input.locationId!,
						quantity: { not: 0 },
					},
				})
			).length < others.length)
	)
		invalid('The product is not tracked like this lot', 'NOT_TRACKED');
	return lots;
}

export const otherLotDate = (lot: Lot) =>
	invalid('The lot has another best-before date', 'LOT_DATE', {
		expiresOn: dayText(lot.expiresOn),
	});

/// The best-before date belongs to the lot: the first receipt that has one sets
/// it, another one is refused. An opened pack may have an earlier one.
async function lotDate(
	tx: Tx,
	lot: Lot,
	{
		type,
		expiresOn,
		openedOn,
	}: Pick<BookingInput, 'type' | 'expiresOn' | 'openedOn'>
) {
	if (!expiresOn) return lot.expiresOn;
	if (openedOn)
		return lot.expiresOn && expiresOn > lot.expiresOn
			? otherLotDate(lot)
			: expiresOn;
	if (!lot.expiresOn && type === 'receive') {
		await tx.lot.update({ where: { id: lot.id }, data: { expiresOn } });
	} else if (lot.expiresOn?.getTime() !== expiresOn.getTime()) {
		otherLotDate(lot);
	}
	return expiresOn;
}

/// The row a count by hand of a lot sets: the one that has its stock, else the
/// one of its date. With several the count does not say which.
async function rowOfLot(tx: Tx, source: Source & { lot: Lot }): Promise<Row> {
	const { productId, locationId, lot, expiresOn = null } = source;
	const date = await lotDate(tx, lot, { type: 'adjust', expiresOn });
	const [row, ...more] = await tx.stockItem.findMany({
		where: {
			productId,
			locationId,
			lotId: lot.id,
			quantity: { not: 0 },
		},
		include: withLot,
	});
	if (more.length) {
		invalid('The lot lies in several rows here: name one', 'LOT_ROWS');
	}
	return row ?? rowFor(tx, { ...source, expiresOn: date, lotId: lot.id });
}

/// Sets what a place has of a lot, for the import. Of a batch the rows of
/// `openedOn` and of the shown date (undefined: whatever they have): what is
/// missing goes first where it would have been taken first, what is more is not
/// opened, unless the count says so. A device is found whatever day it was opened
/// and stays as it is, unless the count names another day.
async function countLot(
	tx: Tx,
	{
		expiresOn: named,
		openedOn,
		apart,
		...source
	}: Source & {
		lot: Lot;
		openedOn?: Date | null;
		apart?: boolean;
	},
	quantity: Decimal,
	set: (row: Row, delta: Decimal) => Promise<unknown>
) {
	const { productId, locationId, lot } = source;
	const device = lot.kind === 'serial';
	const all = fefo(
		await tx.stockItem.findMany({
			where: {
				productId,
				locationId,
				lotId: lot.id,
				...(!device && { openedOn }),
			},
			include: withLot,
		})
	);
	const shows = (r: Row, date: Date | null) =>
		expiryOf(r)?.getTime() === date?.getTime();
	let shown = named ?? lot.expiresOn;
	// The first date a batch gets is that of all of it.
	if (named && !openedOn && !lot.expiresOn && !apart) {
		if (quantity.isZero()) shown = null;
		else {
			await lotDate(tx, lot, { type: 'receive', expiresOn: named });
			for (const r of [...all, { lot }]) r.lot!.expiresOn = named;
		}
	}
	const same = (r: Row) => shows(r, shown);
	const rows = all.filter(
		(r) =>
			device || openedOn === undefined || named === undefined || same(r)
	);
	const held = (r: Row) => Decimal.max(r.quantity, 0);
	const sum = rows.reduce((n, r) => n.plus(held(r)), new Decimal(0));
	const isTarget = (r: Row) =>
		device && !openedOn && held(r).gt(0)
			? true
			: r.openedOn?.getTime() === openedOn?.getTime() &&
				((device && !named) || same(r));
	let target = rows.find(isTarget);
	if (
		!target &&
		(!rows.length || quantity.gt(device && !quantity.isZero() ? 0 : sum))
	) {
		const expiresOn =
			quantity.isZero() || apart
				? shown
				: await lotDate(tx, lot, {
						type: 'receive',
						expiresOn: named,
						openedOn,
					});
		target = await rowFor(tx, {
			...source,
			expiresOn,
			openedOn,
			lotId: lot.id,
		});
		rows.push(target);
	}
	let over = sum.minus(quantity);
	for (const row of rows) {
		const less = device
			? row === target && !quantity.isZero()
				? new Decimal(0)
				: held(row)
			: Decimal.max(Decimal.min(over, held(row)), 0);
		over = over.minus(less);
		const more =
			row !== target
				? 0
				: device
					? quantity.minus(held(row).minus(less))
					: Decimal.max(over.neg(), 0);
		const delta = held(row).minus(less).plus(more).minus(row.quantity);
		if (row === target || !row.quantity.isZero()) await set(row, delta);
	}
	return target ?? rows[0]!;
}

/// A device is one thing: refuses (with the serial numbers) when a booking
/// leaves one in stock twice in the whole catalog, less than not at all, or at
/// all while a person has it. The caller holds the catalog lock, so bookings in
/// other spaces wait.
export async function assertSerials(
	tx: Tx,
	changes: Pick<RowChange, 'lotId'>[]
) {
	const ids = [...new Set(changes.flatMap((c) => c.lotId ?? []))];
	if (!ids.length) return;
	const devices = await tx.lot.findMany({
		where: { id: { in: ids }, kind: 'serial' },
		include: { stockItems: { where: { quantity: { not: 0 } } } },
		orderBy: { code: 'asc' },
	});
	const out = await issuedLots(tx, ids);
	const refuse = (
		wrong: (rows: StockItem[], id: string) => boolean,
		message: string,
		reason: string
	) => {
		const codes = devices
			.filter((d) => wrong(d.stockItems, d.id))
			.map((d) => d.code);
		if (codes.length) invalid(message, reason, { codes });
	};
	refuse(
		(rows, id) => rows.length > 0 && out.has(id),
		'The device is handed out',
		'SERIAL_ISSUED'
	);
	refuse(
		(rows) => rows.some((r) => r.quantity.isNeg()),
		'The device is not in stock here',
		'SERIAL_NOT_IN_STOCK'
	);
	refuse(
		(rows) => rows.length > 1 || rows.some((r) => !r.quantity.eq(1)),
		'The device is in stock already',
		'SERIAL_IN_STOCK'
	);
}

/// Devices are counted in whole numbers, a named one as 0 or 1.
export function assertDevices(
	{ tracking }: { tracking: string },
	quantity: Decimal,
	named?: Lot | null
) {
	if (tracking === 'serial' && !quantity.isInteger())
		invalid('Only whole devices', 'WHOLE_NUMBER');
	if (
		named?.kind === 'serial' &&
		!quantity.isZero() &&
		(tracking !== 'serial' || !quantity.eq(1))
	)
		invalid('One serial number for each device', 'SERIAL_COUNT');
}

type Late = Awaited<ReturnType<typeof alreadyCounted>>[number];

/// Whether the count found something of a row it named.
const foundRow = ({ rows }: Late['count'], row: RowKey) =>
	(rows as CountedRow[] | null)?.some(
		(r) => !r.allLots && rowKey(r) === rowKey(row) && Number(r.quantity) > 0
	) ?? false;

/// What takes a late booking back that a count had seen, as if it had arrived
/// in time. A count that did not name the lot put what it found on the row
/// without one; now the lot is known, so that one goes. What somebody set after
/// the count stays: `open` says that a share was left out for that.
async function takenBack(
	tx: Tx,
	spaceId: string,
	productId: string,
	type: BookingInput['type'],
	occurredAt: Date,
	late: Late
): Promise<{ back: RowChange[]; open: boolean }> {
	const { change: seen, named, count } = late;
	// A person had the device in between, so these say themselves where it is:
	// handed out it is in stock nowhere, returned it lies where a count saw it.
	if (
		named &&
		(type === 'issue' || (type === 'return' && foundRow(count, seen)))
	)
		return { back: [], open: false };
	const delta = new Decimal(seen.delta);
	const back = { ...seen, delta: delta.neg().toString() };
	if (named || !seen.lotId) return { back: [back], open: false };
	const setSince = await rowsSet(tx, productId, seen.locationId, occurredAt);
	// Whoever set the row saw it after the booking was made. A count of all lots
	// together did not see this one.
	if (setSince(seen, occurredAt, false))
		return { back: type === 'issue' ? [] : [back], open: false };
	const corrected = await correctedBy(tx, productId, late);
	const kept = (row: RowKey) => setSince(row, count.countedAt);
	if (delta.isNeg()) return givenBack(tx, productId, late, corrected, kept);
	const unnamed = { ...seen, lotId: null };
	// Where a row was set by hand since, the count does not say any more that a
	// returned device is not there.
	const place = { productId, locationId: seen.locationId };
	const stays = async () =>
		type === 'return' &&
		(await rowsSince(tx, spaceId, place, count.countedAt)).some(
			(r) => r.later
		);
	if (kept(unnamed)) {
		const found = corrected.get(rowKey(unnamed))?.delta ?? new Decimal(0);
		const share = Decimal.min(Decimal.max(found, 0), delta);
		if (share.lt(delta) && (await stays())) return { back: [], open: true };
		return {
			back: share.eq(delta)
				? []
				: [{ ...seen, delta: share.minus(delta).toString() }],
			open: share.gt(0),
		};
	}
	const loose = await tx.stockItem.count({
		where: {
			productId,
			locationId: seen.locationId,
			expiresOn: dayDate(seen.expiresOn),
			openedOn: dayDate(seen.openedOn),
			lotId: null,
			quantity: { gte: seen.delta },
		},
	});
	if (!loose && (await stays())) return { back: [], open: true };
	return { back: [loose ? { ...back, lotId: null } : back], open: false };
}

/// A late booking brought goods into a row of a lot, and a count made after it
/// that did not name this row found more in another one: they may be the same
/// goods. Nobody can tell, so the rows of the lot there are to be checked, and
/// the one without a lot the count added to.
async function markDoubled(
	tx: Tx,
	namedId: string,
	productId: string,
	at: Date,
	changes: RowChange[]
) {
	const gained = changes.filter((c) => c.lotId && new Decimal(c.delta).gt(0));
	if (!gained.length) return;
	const counts = await countsSince(tx, namedId, productId, at, gained, [
		...OPEN_COUNT,
		'closed',
	]);
	for (const count of counts.filter((c) => c.rows)) {
		const { sessionId, locationId } = count;
		const only = { productId: count.productId, locationId };
		const session = await tx.countSession.findUniqueOrThrow({
			where: { id: sessionId },
			include: { places: true },
		});
		const open = session.status !== 'closed';
		const [line] = open
			? await openLines(tx, session, only)
			: await closedLines(tx, sessionId, only);
		for (const row of gained) {
			if (!line || row.locationId !== locationId) continue;
			const added = addsBeside(line, row);
			if (!added) continue;
			const lots = [{ lotId: row.lotId }, { lotId: null }];
			const is = (h: StockItem, r: RowKey) =>
				rowKey(changeOf(h, h.quantity)) === rowKey(r);
			const held = (
				await tx.stockItem.findMany({
					where: {
						productId,
						locationId,
						OR: lots,
						quantity: { gt: 0 },
					},
				})
			).filter((h) => h.lotId || added.some((r) => is(h, r)));
			const holds = (r: RowKey) => held.some((h) => is(h, r));
			// Closing an open count is still to add them.
			if (holds(row) && (open || added.some(holds))) {
				await tx.stockItem.updateMany({
					where: { id: { in: held.map((h) => h.id) } },
					data: { needsReview: true },
				});
			}
		}
	}
}

/// Tells whether a row at the place was set after a moment (`since` or later):
/// by hand, or by a closed count that named it.
async function rowsSet(
	tx: Tx,
	productId: string,
	locationId: string,
	since: Date
) {
	const movements = await tx.movement.findMany({
		where: {
			productId,
			type: { in: ['adjust', 'empty'] },
			countSessionId: null,
			OR: [{ fromLocationId: locationId }, { toLocationId: locationId }],
			occurredAt: { gt: since },
			createdAt: { gt: since },
		},
	});
	const counts = await tx.countEntry.findMany({
		where: {
			product: { OR: [{ id: productId }, { mergedIntoId: productId }] },
			locationId,
			countedAt: { gt: since },
			session: { status: 'closed' },
		},
		orderBy: latestFirst,
	});
	// Of a session only the last count of the line was booked.
	const valid = counts.filter(
		(c, i) =>
			counts.findIndex(
				(o) =>
					o.sessionId === c.sessionId && o.productId === c.productId
			) === i
	);
	return (row: RowKey, after: Date, together = true) =>
		movements.some(
			(m) =>
				m.occurredAt > after &&
				m.createdAt > after &&
				(m.rowChanges as RowChange[]).some(
					(c) => c.set && rowKey(c) === rowKey(row)
				)
		) ||
		valid.some(
			(c) =>
				c.countedAt > after &&
				namesRow(
					(c.rows as CountedRow[] | null)?.filter(
						(r) => together || !r.allLots
					),
					row
				)
		);
}

/// What the count changed in each row of the place, by `rowKey`.
async function correctedBy(
	tx: Tx,
	productId: string,
	{ change: { locationId }, count }: Late
) {
	const net = new Map<string, { row: RowChange; delta: Decimal }>();
	for (const { rowChanges } of await tx.movement.findMany({
		where: {
			productId,
			toLocationId: locationId,
			countSessionId: count.sessionId,
		},
		orderBy: { seq: 'asc' },
	})) {
		for (const row of rowChanges as RowChange[]) {
			const known = net.get(rowKey(row))?.delta ?? 0;
			net.set(rowKey(row), {
				row,
				delta: new Decimal(row.delta).plus(known),
			});
		}
	}
	return net;
}

/// A withdrawal that arrives after the count: what the count missed was this
/// lot, so the rows it took from instead get that back, the one without a lot
/// first. What it did not miss is a surplus nobody named.
async function givenBack(
	tx: Tx,
	productId: string,
	{ change: seen, count }: Late,
	corrected: Awaited<ReturnType<typeof correctedBy>>,
	kept: (row: RowKey) => boolean
): Promise<{ back: RowChange[]; open: boolean }> {
	const { locationId, expiresOn, openedOn } = seen;
	const stock = await tx.stockItem.findMany({
		where: { productId, OR: [{ locationId }, { lot: { kind: 'serial' } }] },
		include: withLot,
		orderBy: { id: 'asc' },
	});
	let rest = new Decimal(seen.delta).neg();
	let open = false;
	const back: RowChange[] = [];
	const give = (row: RowKey, most: Decimal) => {
		const delta = Decimal.min(rest, most);
		if (delta.lte(0)) return;
		rest = rest.minus(delta);
		if (kept(row)) {
			open = true;
			return;
		}
		const same = back.find((b) => rowKey(b) === rowKey(row));
		if (same) same.delta = delta.plus(same.delta).toString();
		else {
			const { expiresOn, openedOn, lotId } = row;
			back.push({
				locationId,
				expiresOn,
				openedOn,
				lotId,
				delta: delta.toString(),
			});
		}
	};
	const here = stock.filter((r) => r.locationId === locationId);
	const own = here.find((r) => rowKey(changeOf(r, rest)) === rowKey(seen));
	// The count had taken this one itself.
	if (own) give(seen, own.quantity.neg());
	const taken = [...corrected.values()].sort(
		(a, b) => Number(!!a.row.lotId) - Number(!!b.row.lotId)
	);
	const out = await issuedLots(
		tx,
		taken.flatMap((t) => t.row.lotId ?? [])
	);
	for (const { row, delta } of taken) {
		if (
			count.rows &&
			(row.expiresOn !== expiresOn || row.openedOn !== openedOn)
		)
			continue;
		const devices = stock.filter(
			(r) => r.lotId === row.lotId && r.lot?.kind === 'serial'
		);
		// A device is out now, or came back somewhere since.
		if (
			devices.length &&
			(row.lotId === seen.lotId ||
				out.has(row.lotId!) ||
				devices.some((r) => !r.quantity.isZero()))
		)
			continue;
		give(row, delta.neg());
	}
	give({ expiresOn, openedOn, lotId: null }, rest);
	return { back, open };
}

/// The day an amount is opened on and the best-before date it gets: the
/// earlier of the row's and the entered one (absent: from `openedLifeDays`;
/// null: the row's date stays).
async function opening(
	tx: Tx,
	{ spaceId, openedOn, expiresOn }: BookingInput,
	row: Row,
	openedLifeDays: number | null
) {
	const { timezone } = await tx.space.findUniqueOrThrow({
		where: { id: spaceId },
		select: { timezone: true },
	});
	const today = dayIn(timezone, new Date(), 0);
	const day = openedOn ?? today;
	if (day > today) invalid('Invalid openedOn');
	let until = expiresOn;
	if (until === undefined && openedLifeDays != null) {
		until = new Date(day);
		until.setUTCDate(until.getUTCDate() + openedLifeDays);
	}
	const own = expiryOf(row);
	const keeps = !until || (own && own < until);
	return { openedOn: day, expiresOn: keeps ? own : until! };
}

export async function liveLocation(tx: Tx, spaceId: string, id: string) {
	const location = await tx.location.findFirst({
		where: { id, spaceId, deletedAt: null },
	});
	return location ?? invalid('Invalid location');
}

/// The product of the booking, under the catalog lock (product creation and
/// deletion take it too). A code is resolved in the whole catalog of the
/// owner (not only what the caller sees), so a scan never duplicates a code.
async function productOf(tx: Tx, userId: string, input: BookingInput) {
	const by = { userId, spaceId: input.spaceId };
	const ownerKey = await ownerOfSpace(input.spaceId, tx);
	await lockCatalog(tx, ownerKey);
	if (input.productId) {
		const product = await tx.product.findFirst({
			where: {
				...idOrMerged(input.productId),
				...ownerWhere(ownerKey),
				deletedAt: null,
			},
		});
		return product ?? invalid('Invalid product');
	}
	if (input.code) {
		const code = normalizeCode(input.code);
		const product = await tx.product.findFirst({
			where: {
				...ownerWhere(ownerKey),
				deletedAt: null,
				codes: { some: { code } },
			},
		});
		if (product) return product;
		if (!input.productName) invalid('Unknown code');
		await assertWithinLimit(tx, ownerKey, { key: 'products' });
		return addProduct(
			by,
			ownerKey,
			{
				name: input.productName,
				codes: [code],
				baseUnit: input.productUnit,
			},
			tx
		);
	}
	return findOrCreateByName(
		by,
		ownerKey,
		input.productName ?? '',
		tx,
		input.productUnit
	);
}

/// The suppliers the lots of a receipt have instead of `supplierId`.
export const keptSuppliers = (
	tx: Tx,
	supplierId: string,
	changes: RowChange[]
) =>
	tx.supplier.findMany({
		where: {
			id: { not: supplierId },
			lots: {
				some: { id: { in: changes.flatMap((c) => c.lotId ?? []) } },
			},
		},
		select: { id: true, name: true },
		orderBy: { name: 'asc' },
	});

/// The booking's result: the movement, the product's rows at its locations and
/// the suppliers its lots have instead of the one the receipt named.
async function resultOf(
	tx: Tx,
	movement: Movement,
	supplierId?: string | null
) {
	const locations = [movement.fromLocationId, movement.toLocationId].filter(
		(id): id is string => id !== null
	);
	return {
		movement: await tx.movement.findUniqueOrThrow({
			where: { id: movement.id },
			include: movementInclude,
		}),
		lotMissing:
			movement.type === 'receive' &&
			!movement.lotId &&
			(await tx.product.count({
				where: { id: movement.productId!, tracking: { not: 'none' } },
			})) > 0,
		keptSuppliers: supplierId
			? await keptSuppliers(
					tx,
					supplierId,
					movement.rowChanges as RowChange[]
				)
			: [],
		stockItems: movement.productId
			? await tx.stockItem.findMany({
					where: {
						productId: movement.productId,
						locationId: { in: locations },
					},
					include: stockInclude,
					orderBy: [
						{ locationId: 'asc' },
						{ expiresOn: 'asc' },
						{ openedOn: 'asc' },
						{ id: 'asc' },
					],
				})
			: [],
	};
}

function checked(input: BookingInput) {
	const q = input.quantity == null ? null : new Decimal(input.quantity);
	const need = (ok: unknown, what: string) =>
		ok || invalid(`Invalid ${what}`);
	need(input.locationId, 'locationId');
	if (input.type !== 'receive') need(input.productId, 'productId');
	if (input.type === 'receive') {
		need(
			input.productId || input.code?.trim() || input.productName?.trim(),
			'product'
		);
		need(!input.stockItemId, 'stockItemId');
	}
	const identify = input.type === 'identify';
	if (input.type === 'open' || identify)
		need(input.stockItemId, 'stockItemId');
	const { lotId, lotIds, lotCode: code, lotCodes } = input;
	const fits = (list?: string[] | null) =>
		!list || (list.length > 0 && list.length <= MAX_BULK);
	need(
		[lotId, lotIds, code, lotCodes].filter((v) => v != null).length < 2 &&
			(['receive', 'adjust'].includes(input.type) || code == null) &&
			(['receive', 'adjust', 'identify'].includes(input.type) ||
				lotCodes == null) &&
			(!identify || lotCodes) &&
			fits(lotCodes),
		'lot'
	);
	need(
		input.supplierId == null ||
			(input.type === 'receive' && (lotId ?? code ?? lotCodes) != null),
		'supplierId'
	);
	need(
		!lotIds ||
			((input.type === 'consume' || input.type === 'move') &&
				!input.stockItemId &&
				!input.expiresOn &&
				fits(lotIds) &&
				new Set(lotIds).size === lotIds.length),
		'lotIds'
	);
	const back = isBack(input);
	need(
		input.projectId == null ||
			(input.projectId &&
				['consume', 'issue', 'return'].includes(input.type)) ||
			(back &&
				input.productId &&
				!input.code &&
				!input.productName &&
				!input.supplierId &&
				(code ?? lotCodes) == null),
		'projectId'
	);
	need(back || input.takenFromSpaceId == null, 'takenFromSpaceId');
	need(
		input.unitPrice == null || (input.type === 'receive' && !back),
		'unitPrice'
	);
	// Only a move has a target; elsewhere it would create stock.
	need(
		input.type === 'move'
			? input.toLocationId && input.toLocationId !== input.locationId
			: !input.toLocationId,
		'toLocationId'
	);
	if (input.type === 'adjust') need(q?.gte(0), 'quantity');
	else if (input.type !== 'empty') need(q?.gt(0), 'quantity');
	const note = input.note?.trim() || null;
	if (note && note.length > 1000) invalid('Invalid note');
	const { unitId, unitFactor } = input;
	if (unitId != null && (!unitId || input.type === 'empty' || identify)) {
		invalid('Invalid unitId');
	}
	if (
		unitFactor != null &&
		(unitId == null || !new Decimal(unitFactor).gt(0))
	) {
		invalid('Invalid unitFactor');
	}
	return { q: q ?? new Decimal(0), note };
}

/// The unit by id; one of a merged product too: a merge leaves a unit behind
/// that the kept product already had.
export const ofProductOrMerged = (productId: string, unitId: string) => ({
	id: unitId,
	product: { OR: [{ id: productId }, { mergedIntoId: productId }] },
});

/// The entered quantity in base units, with what the movement keeps of the
/// entry. A count of 0 stays 0; anything else must not round to it. With the
/// factor the person saw, a booking whose unit is gone still arrives.
async function inBase(
	tx: Tx,
	productId: string,
	{ unitId, unitFactor }: { unitId: string; unitFactor?: string | null },
	entered: Decimal
) {
	const unit = await tx.productUnit.findFirst({
		where: ofProductOrMerged(productId, unitId),
	});
	if (!unit && unitFactor == null) invalid('Invalid unit');
	return {
		q: toBase(entered, unitFactor ?? unit!.factor),
		...(unit && { unitName: unit.name, unitQuantity: entered }),
	};
}

/// A late booking, or a count by hand, changes what closing a submitted count
/// would book: whoever has checked it has to look again (`revision`).
async function outdateChecks(
	tx: Tx,
	{ spaceId, productId, occurredAt }: Movement,
	changes: RowChange[]
) {
	const byHand = changes.some((c) => c.set);
	await tx.countSession.updateMany({
		where: {
			spaceId,
			status: 'submitted',
			entries: {
				some: {
					productId: productId!,
					locationId: { in: changes.map((c) => c.locationId) },
					...(!byHand && { countedAt: { gte: occurredAt } }),
				},
			},
		},
		data: { revision: { increment: 1 } },
	});
}

type Link = {
	id: string;
	onBooked: (tx: Tx, movement: Movement) => Promise<void>;
};

/// The booking itself, in a transaction that holds the space lock. A caller
/// that books several (`sync` false) runs `syncMinStock` once at the end.
export async function bookIn(
	tx: Tx,
	userId: string,
	input: BookingInput,
	payloadHash: string,
	link?: Link,
	sync = true
): Promise<Movement> {
	const { q: entered, note } = checked(input);
	const { unitId, unitFactor } = input;
	const { spaceId } = input;
	const at = await liveLocation(tx, spaceId, input.locationId!);
	const to = input.toLocationId
		? await liveLocation(tx, spaceId, input.toLocationId)
		: null;
	const product = await productOf(tx, userId, input);
	const { q, ...unit } =
		unitId == null
			? { q: entered }
			: await inBase(tx, product.id, { unitId, unitFactor }, entered);
	const { row: picked, joined } = input.stockItemId
		? await rowById(tx, spaceId, input.stockItemId)
		: { row: null, joined: null };
	if (
		picked &&
		(picked.productId !== product.id || picked.locationId !== at.id)
	) {
		invalid('Invalid stockItemId');
	}
	if (
		picked &&
		input.type !== 'open' &&
		input.expiresOn &&
		input.expiresOn.getTime() !== picked.expiresOn?.getTime()
	) {
		invalid('Invalid expiresOn');
	}
	const lots = await lotsOf(tx, product, input);
	const [lot = null] = lots;
	if (input.supplierId)
		await nameSupplier(tx, spaceId, lots, input.supplierId);
	const identify = input.type === 'identify';
	if (
		picked &&
		(identify
			? picked.lot?.kind === 'serial'
			: lot && picked.lotId !== lot.id)
	)
		invalid('Invalid lotId');
	if (input.type !== 'empty') assertDevices(product, q);
	const { projectId } = input;
	const takenFromId = input.takenFromSpaceId ?? spaceId;
	if (projectId && input.type === 'consume')
		await assertOpen(tx, spaceId, projectId, input.occurredAt);
	if (input.unitPrice != null)
		await assertModuleAt(
			tx,
			spaceId,
			'valuation',
			input.occurredAt ?? new Date()
		);
	const unitPrice =
		input.receipt?.unitPrice ??
		(input.unitPrice == null ? null : new Decimal(input.unitPrice));
	let projectValue: Decimal | null = null;
	if (projectId && input.type === 'consume')
		projectValue =
			(await averageOf(tx, spaceId, product.id))
				?.times(q)
				.toDecimalPlaces(4, Decimal.ROUND_HALF_UP) ?? null;
	if (projectId && isBack(input))
		projectValue = await valueOfReturn(tx, spaceId, projectId, {
			takenFromId,
			productId: product.id,
			lotId: lot?.id ?? null,
			expiresOn: input.expiresOn,
			openedOn: input.openedOn,
			quantity: q,
		});
	if ((input.lotIds || identify) && !q.eq(lots.length))
		invalid('One serial number for each device', 'SERIAL_COUNT');
	const source = {
		spaceId,
		productId: product.id,
		locationId: at.id,
		expiresOn: input.expiresOn,
		lot,
	};
	let expiresOn = picked ? picked.expiresOn : (input.expiresOn ?? null);
	let delta = q;
	let first: Row | undefined;
	// Goods without a number, marked before this booking.
	const unnamed =
		product.tracking === 'none' || !input.occurredAt
			? []
			: await tx.stockItem.findMany({
					where: {
						productId: product.id,
						locationId: { in: to ? [at.id, to.id] : [at.id] },
						lotId: null,
						needsReview: true,
						quantity: { gt: 0 },
					},
				});
	const changes: RowChange[] = [];
	const here = { productId: product.id, locationId: at.id };
	const then =
		input.occurredAt &&
		!joined &&
		(input.type === 'adjust' || input.type === 'empty')
			? await rowsSeen(tx, spaceId, here, input.occurredAt, userId)
			: [];
	/// Sets a row by hand. A late booking says what lay there then: what was
	/// booked since stays.
	const setRow = async (row: Row, quantity: Decimal) => {
		const key = rowKey(changeOf(row, quantity));
		const was = then.find((r) => rowKey(r) === key);
		let by = quantity.minus(row.quantity);
		if (!was?.changed) {
			await change(tx, row, by, changes, product, true);
			return by;
		}
		// Who set the row since, or what was done with the device, says more.
		if (was.later || was.serial) {
			by = new Decimal(0);
			await change(tx, row, by, changes, product);
			return by;
		}
		const left = row.quantity.minus(was.expected).plus(quantity);
		by = Decimal.max(left, 0).minus(row.quantity);
		await change(tx, row, by, changes, product, true);
		const set = changes.at(-1)!;
		// More was taken since than there was, and no count says what is left.
		const short =
			left.isNeg() &&
			!(
				await countsSince(
					tx,
					input.productId ?? product.id,
					product.id,
					input.occurredAt!,
					[set],
					['closed']
				)
			).some((c) => covers(c, set));
		if (short || (row.needsReview && row.quantity.gt(0)))
			await tx.stockItem.update({
				where: { id: row.id },
				data: { needsReview: true },
			});
		return by;
	};
	switch (input.type) {
		case 'return':
		case 'receive': {
			const devices = lots.some((l) => l.kind === 'serial');
			if (devices && !q.eq(lots.length))
				invalid('One serial number for each device', 'SERIAL_COUNT');
			for (const l of lots.length ? lots : [null]) {
				const row = await rowFor(tx, {
					...source,
					// A device goes back into the row it came from.
					expiresOn:
						l &&
						input.type === 'receive' &&
						!isBack(input) &&
						!input.apart
							? await lotDate(tx, l, input)
							: expiresOn,
					openedOn: input.openedOn,
					lotId: l?.id,
				});
				first ??= row;
				await change(
					tx,
					row,
					devices ? new Decimal(1) : q,
					changes,
					product
				);
			}
			({ expiresOn } = first!);
			// An app that knows no lots: somebody has to say which one it is.
			if (!lot && product.tracking !== 'none') {
				await tx.stockItem.update({
					where: { id: first!.id },
					data: { needsReview: true },
				});
			}
			break;
		}
		case 'migration':
		case 'adjust': {
			if (input.lotCode ?? input.lotCodes) {
				if (input.lotCodes && !q.isZero() && !q.eq(lots.length))
					invalid(
						'One serial number for each device',
						'SERIAL_COUNT'
					);
				delta = new Decimal(0);
				for (const l of lots) {
					const there =
						input.lotCodes && !q.isZero() ? new Decimal(1) : q;
					first = await countLot(
						tx,
						{
							...source,
							lot: l,
							openedOn: input.openedOn,
							apart: input.apart,
						},
						there,
						(row, by) => {
							delta = delta.plus(by);
							return change(tx, row, by, changes, product, true);
						}
					);
				}
				({ expiresOn } = first!);
				break;
			}
			first =
				picked ??
				(lot
					? await rowOfLot(tx, { ...source, lot })
					: await rowFor(tx, {
							...source,
							expiresOn,
							openedOn: input.openedOn,
						}));
			({ expiresOn } = first);
			assertDevices(product, q, first.lot);
			if (input.type === 'adjust' && !joined) {
				delta = await setRow(first, q);
				break;
			}
			// A late count of a joined row says nothing about the rest.
			if (joined && input.type === 'adjust')
				delta = atMostLeft(first, joined.minus(q)).neg();
			await change(tx, first, delta, changes, product);
			break;
		}
		case 'empty': {
			// Without a row, date or lot every row of the product here.
			delta = new Decimal(0);
			for (const found of picked
				? [picked]
				: await rowsFrom(tx, source)) {
				const row = found.id ? found : await rowFor(tx, found);
				let by: Decimal;
				if (joined) {
					by = atMostLeft(row, joined).neg();
					await change(tx, row, by, changes, product);
				} else by = await setRow(row, new Decimal(0));
				delta = delta.plus(by);
				// Goods that came later are not what was empty.
				if (picked || !by.isZero() || row.quantity.isZero())
					first ??= row;
			}
			break;
		}
		case 'open': {
			first = picked!;
			if (first.openedOn) invalid('Already opened');
			if (q.gt(first.quantity)) {
				invalid('More than the row holds', 'NOT_ENOUGH');
			}
			const opened = await opening(
				tx,
				input,
				first,
				product.openedLifeDays
			);
			({ expiresOn } = opened);
			await shift(
				tx,
				first,
				{ ...first, ...opened },
				q,
				changes,
				product
			);
			break;
		}
		case 'identify': {
			const from = picked!;
			if (q.gt(from.quantity))
				invalid('More than the row holds', 'NOT_ENOUGH');
			delta = new Decimal(0);
			await change(tx, from, q.neg(), changes, product);
			for (const l of lots) {
				// A known one keeps its date, a new one takes that of the goods.
				const date = l.expiresOn ? null : expiryOf(from);
				const row = await rowFor(tx, {
					...from,
					expiresOn: await lotDate(tx, l, {
						type: 'receive',
						expiresOn: date,
					}),
					lotId: l.id,
				});
				first ??= row;
				await change(tx, row, new Decimal(1), changes, product);
			}
			({ expiresOn } = first!);
			break;
		}
		case 'issue':
		case 'consume':
		case 'move': {
			first = picked ?? undefined;
			const parts = input.lotIds
				? await Promise.all(
						lots.map((lot) =>
							withdrawal(
								tx,
								{ ...source, lot },
								new Decimal(1),
								null
							)
						)
					)
				: [await withdrawal(tx, source, q, picked)];
			for (const { row: found, take } of parts.flat()) {
				// Devices have answers of their own (`assertSerials`).
				if (
					input.onlyInStock &&
					found.lot?.kind !== 'serial' &&
					take.gt(found.quantity)
				)
					invalid('More than is there', 'NOT_ENOUGH');
				const row = found.id ? found : await rowFor(tx, found);
				first ??= row;
				if (to) {
					const target = { ...row, locationId: to.id };
					await shift(tx, row, target, take, changes, product);
				} else await change(tx, row, take.neg(), changes, product);
			}
			if (input.type !== 'move') delta = q.neg();
			break;
		}
	}
	if (joined) {
		await setJoined(
			tx,
			input.stockItemId!,
			input.type === 'adjust'
				? q
				: input.type === 'empty'
					? new Decimal(0)
					: joined.minus(q)
		);
	}
	const into = [
		'receive',
		'adjust',
		'migration',
		'identify',
		'return',
	].includes(input.type);
	const movement = await tx.movement.create({
		data: {
			id: input.movementId,
			spaceId,
			// Known to every app, and it changes no amount.
			type: input.type === 'identify' ? 'adjust' : input.type,
			productId: product.id,
			stockItemId: first?.id ?? null,
			lotId: first?.lotId ?? null,
			quantity: delta,
			fromLocationId: into ? null : at.id,
			toLocationId: into ? at.id : (to?.id ?? null),
			expiresOn,
			note,
			clientName: input.clientName,
			...unit,
			userId,
			occurredAt: input.occurredAt ?? new Date(),
			payloadHash,
			rowChanges: changes,
			...input.receipt,
			unitPrice,
			...(projectId && { projectId, takenFromId, projectValue }),
		},
	});
	if (unitPrice) await receiptPriced(tx, movement);
	if (projectId && input.type === 'consume') await started(tx, projectId);
	const corrected: RowChange[] = [];
	if (input.occurredAt) {
		// Same moment as the booking, so a count made later sees neither.
		const seen = await alreadyCounted(
			tx,
			spaceId,
			input.productId ?? product.id,
			product.id,
			input.occurredAt,
			changes
		);
		const unclear: (RowKey & { locationId: string })[] = [];
		for (const late of seen) {
			const { back, open } = await takenBack(
				tx,
				spaceId,
				product.id,
				input.type,
				input.occurredAt,
				late
			);
			corrected.push(...back);
			await correctRows(tx, {
				userId,
				session: { id: late.count.sessionId, spaceId },
				corrections: back.map((c) => ({ ...c, productId: product.id })),
				occurredAt: input.occurredAt,
			});
			// A device more was counted than is known: somebody has to look.
			const surplus = back.filter(
				(c) =>
					product.tracking === 'serial' &&
					late.change.lotId &&
					!c.lotId &&
					new Decimal(c.delta).gt(0)
			);
			unclear.push(...(open ? [late.change, ...surplus] : surplus));
			// The withdrawal named no row, so it may have been another one than
			// the one set by hand it took from.
			if (
				late.byHand &&
				input.type !== 'adjust' &&
				!picked &&
				!input.lotIds
			) {
				const could = await tx.stockItem.findMany({
					where: {
						productId: product.id,
						locationId: late.change.locationId,
						quantity: { gt: 0 },
						...(lot && { lotId: lot.id }),
						...(input.expiresOn && expiring(input.expiresOn)),
					},
				});
				if (late.change.delta.startsWith('-') && could.length > 1)
					unclear.push(...could.map((r) => changeOf(r, r.quantity)));
			}
		}
		unclear.push(
			...(await unsettled(
				tx,
				spaceId,
				input.productId ?? product.id,
				product.id,
				input.occurredAt,
				changes
			))
		);
		for (const { locationId, expiresOn, openedOn, lotId = null } of unclear)
			await tx.stockItem.updateMany({
				where: {
					productId: product.id,
					locationId,
					expiresOn: dayDate(expiresOn),
					openedOn: dayDate(openedOn),
					lotId,
					quantity: { not: 0 },
				},
				data: { needsReview: true },
			});
		// Taking it back says nothing about those; a count by hand does, of the
		// row it counted.
		if (seen.length) {
			const set = changes.filter((c) => c.set);
			const others = unnamed.filter(
				(r) =>
					!set.some(
						(c) =>
							c.locationId === r.locationId &&
							rowKey(c) === rowKey(changeOf(r, r.quantity))
					)
			);
			await tx.stockItem.updateMany({
				where: {
					id: { in: others.map((r) => r.id) },
					quantity: { not: 0 },
				},
				data: { needsReview: true },
			});
		}
		await markDoubled(
			tx,
			input.productId ?? product.id,
			product.id,
			input.occurredAt,
			changes.filter((c) => !seen.some((s) => s.change === c))
		);
	}
	await outdateChecks(tx, movement, changes);
	await link?.onBooked(tx, movement);
	// Once it is known who has the device.
	await assertSerials(tx, [...changes, ...corrected]);
	// Handed out or back, it is there for the minimum stock all the time.
	const owned = input.type === 'issue' || input.type === 'return';
	if (owned) noteChange(tx, { spaceId, productId: product.id }, delta.neg());
	// These leave the stock as it is, and so the shopping list.
	if (input.type !== 'open' && !identify && sync) {
		// A row counted as empty after a negative one is no new stock.
		const added = into && !owned && q.gt(0) && delta.gt(0);
		await syncMinStock(tx, userId, spaceId, [product.id], added);
	}
	return movement;
}

/// One entry for every booking type; idempotent on `movementId`, one
/// transaction with the stock update. `link` runs in that transaction once the
/// movement is stored (a shopping item checked off by the receipt); it is part
/// of the payload, so a replay for another item is refused.
export async function book(ctx: Booker, input: BookingInput, link?: Link) {
	const userId = ctx.user?.id ?? invalid('No user');
	const { q: entered, note } = checked(input);
	if (input.type !== 'open' && !isBack(input) && input.openedOn)
		invalid('Invalid openedOn');
	if (input.type === 'adjust' && (input.lotCode ?? input.lotCodes))
		invalid('Invalid lot');
	const { unitId, unitFactor } = input;
	const hashFor = (productId: string | null) =>
		hashOf(userId, {
			spaceId: input.spaceId,
			type: input.type,
			productId,
			productName: input.productName?.trim() || null,
			code: input.code?.replace(/\s+/g, '') || null,
			locationId: input.locationId ?? null,
			toLocationId: input.toLocationId ?? null,
			// Left out when unset, so hashes of earlier bookings stay the same.
			stockItemId: input.stockItemId ?? undefined,
			lotId: input.lotId ?? undefined,
			lotIds: input.lotIds ?? undefined,
			lotCode: input.lotCode?.trim(),
			lotCodes: input.lotCodes?.map((c) => c.trim()),
			supplierId: input.supplierId ?? undefined,
			shoppingItemId: link?.id,
			unitId: unitId ?? undefined,
			unitFactor:
				unitFactor == null
					? undefined
					: new Decimal(unitFactor).toString(),
			quantity: input.quantity == null ? null : entered.toString(),
			expiresOn: input.expiresOn?.toISOString().slice(0, 10) ?? null,
			// For open null and absent are two bookings.
			keepsDate:
				(input.type === 'open' && input.expiresOn === null) ||
				undefined,
			openedOn: input.openedOn?.toISOString().slice(0, 10),
			note,
			projectId: input.projectId ?? undefined,
			takenFromSpaceId: input.takenFromSpaceId ?? undefined,
			unitPrice:
				input.unitPrice == null
					? undefined
					: new Decimal(input.unitPrice).toString(),
			occurredAt: input.occurredAt?.toISOString() ?? null,
		});
	const payloadHash = hashFor(input.productId ?? null);
	const result = (tx: Tx, movement: Movement) =>
		resultOf(tx, movement, input.supplierId);
	const booking = {
		...input,
		// A count made before a number arrived found the goods without one, so
		// numbers are given when they arrive: never counted twice.
		occurredAt:
			input.type === 'identify'
				? null
				: serverTime(input.occurredAt, input.sentAt),
	};
	return once(
		[input.spaceId, input.takenFromSpaceId ?? input.spaceId],
		input.movementId,
		payloadHash,
		async (tx, movement) => ({
			...(await result(tx, movement)),
			repeated: true,
		}),
		async (tx) => ({
			...(await result(
				tx,
				await bookIn(tx, userId, booking, payloadHash, link)
			)),
			repeated: false,
		}),
		// A retry through a shopping line names the kept product after a merge,
		// the stored booking the one it was merged from.
		input.productId
			? async (tx) =>
					(
						await tx.product.findMany({
							where: { mergedIntoId: input.productId },
							select: { id: true },
						})
					).map((p) => hashFor(p.id))
			: undefined
	);
}

/// What consume or move would take from which row, without booking: the same
/// `withdrawal` as `bookIn`.
export async function withdrawalPlan(input: {
	spaceId: string;
	productId: string;
	locationId: string;
	quantity: string;
	lotId?: string | null;
}) {
	const { spaceId, productId, locationId, lotId } = input;
	const quantity = new Decimal(input.quantity);
	if (!quantity.gt(0)) invalid('Invalid quantity');
	await liveLocation(prisma, spaceId, locationId);
	const product = await prisma.product.findUniqueOrThrow({
		where: { id: productId },
	});
	assertDevices(product, quantity);
	const lot = lotId
		? await lotInSpace(prisma, spaceId, productId, lotId)
		: null;
	const parts = await withdrawal(
		prisma,
		{ spaceId, productId, locationId, lot },
		quantity,
		null
	);
	const gone = parts.filter(
		({ row, take }) => row.lot?.kind === 'serial' && take.gt(row.quantity)
	);
	if (gone.length) {
		invalid('The device is not in stock here', 'SERIAL_NOT_IN_STOCK', {
			codes: gone.map((p) => p.row.lot!.code),
		});
	}
	return parts.map(({ row, take }) => ({
		lotId: row.lotId,
		expiresOn: row.expiresOn,
		openedOn: row.openedOn,
		quantity: take,
	}));
}

/// The rows a booking took from (receive and adjust: the ones it changed), as
/// it was stored: a retry gives the same answer.
export function partsOf({ fromLocationId, rowChanges }: Movement) {
	const changes = (rowChanges ?? []) as RowChange[];
	const taken = fromLocationId
		? changes.filter((c) => c.delta.startsWith('-'))
		: [];
	return taken.length
		? taken.map((c) => ({ ...c, quantity: c.delta.slice(1) }))
		: changes.map((c) => ({ ...c, quantity: c.delta }));
}

/// Moves whole rows to one location, all in one transaction, one movement per
/// row. Rows without a positive quantity and rows already there are skipped.
/// A retry (any of the movement ids is known) changes nothing and gives the
/// same answer.
export async function moveStock(
	ctx: Booker,
	{
		spaceId,
		toLocationId,
		items,
	}: {
		spaceId: string;
		toLocationId: string;
		items: { movementId: string; stockItemId: string }[];
	}
) {
	const userId = ctx.user?.id ?? invalid('No user');
	const ids = items.map((i) => i.movementId);
	ids.forEach(LocationService.assertMovementId);
	if (
		!items.length ||
		items.length > MAX_BULK ||
		new Set(ids).size < items.length ||
		new Set(items.map((i) => i.stockItemId)).size < items.length
	) {
		invalid('Invalid items');
	}
	const hashes = new Map(
		items.map(({ movementId, stockItemId }) => [
			movementId,
			hashOf(userId, {
				spaceId,
				type: 'moveStock',
				stockItemId,
				toLocationId,
			}),
		])
	);
	const answer = async (tx: Tx) => {
		const movements = await tx.movement.findMany({
			where: { id: { in: ids } },
			include: movementInclude,
			orderBy: { seq: 'asc' },
		});
		const moved = new Set(movements.map((m) => m.id));
		return {
			movements,
			skippedStockItemIds: items
				.filter((i) => !moved.has(i.movementId))
				.map((i) => i.stockItemId),
		};
	};
	return idUnique(
		underBookingLocks(spaceId, async (tx) => {
			const done = await tx.movement.findMany({
				where: { id: { in: ids } },
			});
			if (done.length) {
				if (done.some((m) => m.payloadHash !== hashes.get(m.id)))
					idTaken();
				return answer(tx);
			}
			const to = await liveLocation(tx, spaceId, toLocationId);
			const moved: RowChange[] = [];
			for (const { movementId, stockItemId } of items) {
				const { row, joined } = await rowById(tx, spaceId, stockItemId);
				const quantity = Decimal.min(
					row.quantity,
					joined ?? row.quantity
				);
				if (quantity.lte(0) || row.locationId === to.id) continue;
				const changes: RowChange[] = [];
				const product = await tx.product.findUniqueOrThrow({
					where: { id: row.productId },
				});
				const target = { ...row, locationId: to.id };
				await shift(tx, row, target, quantity, changes, product);
				moved.push(...changes);
				if (joined)
					await setJoined(tx, stockItemId, joined.minus(quantity));
				await tx.movement.create({
					data: {
						id: movementId,
						spaceId,
						type: 'move',
						productId: row.productId,
						stockItemId: row.id,
						lotId: row.lotId,
						quantity,
						fromLocationId: row.locationId,
						toLocationId: to.id,
						expiresOn: row.expiresOn,
						userId,
						occurredAt: new Date(),
						payloadHash: hashes.get(movementId)!,
						rowChanges: changes,
					},
				});
			}
			await assertSerials(tx, moved);
			// The space's total stays, and so its automatic shopping lines.
			return answer(tx);
		})
	);
}

/// Moves a container (with its content) and records a `container_move`, with
/// the same idempotency as `book`.
export async function moveContainer(
	ctx: Booker,
	location: Location,
	input: { movementId: string; toParentId?: string | null }
) {
	const userId = ctx.user?.id ?? invalid('No user');
	const toParentId = input.toParentId ?? null;
	const payloadHash = hashOf(userId, {
		spaceId: location.spaceId,
		type: 'container_move',
		movedLocationId: location.id,
		toLocationId: toParentId,
	});
	return once(
		location.spaceId,
		input.movementId,
		payloadHash,
		(tx) => tx.location.findUniqueOrThrow({ where: { id: location.id } }),
		async (tx) => {
			const { from, moved } = await LocationService.moveContainer(
				tx,
				userId,
				location,
				toParentId
			);
			await tx.movement.create({
				data: {
					id: input.movementId,
					spaceId: location.spaceId,
					type: 'container_move',
					movedLocationId: location.id,
					fromLocationId: from,
					toLocationId: toParentId,
					userId,
					occurredAt: new Date(),
					payloadHash,
				},
			});
			return moved;
		}
	);
}

/// The calendar date of `now` in `timezone`, plus `days`.
export function dayIn(timezone: string, now: Date, days: number) {
	const today = new Intl.DateTimeFormat('en-CA', {
		timeZone: timezone,
	}).format(now);
	const date = new Date(`${today}T00:00:00Z`);
	date.setUTCDate(date.getUTCDate() + days);
	return date;
}

/// Today in the space's time zone, plus `days`, as a calendar date.
async function dayInSpace(spaceId: string, days: number) {
	const { timezone } = await prisma.space.findUniqueOrThrow({
		where: { id: spaceId },
		select: { timezone: true },
	});
	return dayIn(timezone, new Date(), days);
}

/// Stock items other than zero, optionally under a location (with its
/// sub-locations), by search (the product or the code of the lot) or by
/// best-before date.
export async function listStock(
	spaceId: string,
	args: {
		locationId?: string | null;
		includeSublocations: boolean;
		search?: string | null;
		productId?: string | null;
		/// Only rows of batches, or of devices.
		lotKind?: LotKind | null;
		expiringWithinDays?: number | null;
		sort: 'NAME' | 'EXPIRES_ON';
	}
) {
	let locationIds: string[] | undefined;
	if (args.locationId) {
		const all = await LocationService.listLocations(spaceId);
		if (!all.some((l) => l.id === args.locationId))
			invalid('Invalid location');
		locationIds = args.includeSublocations
			? LocationService.subtreeIds(all, args.locationId)
			: [args.locationId];
	}
	const days = args.expiringWithinDays;
	if (days != null && (!Number.isInteger(days) || days < 0)) {
		invalid('Invalid expiringWithinDays');
	}
	const search = args.search?.trim();
	const byDate = { expiresOn: { sort: 'asc', nulls: 'last' } } as const;
	const until = (r: Parameters<typeof expiryOf>[0]) =>
		expiryOf(r)?.getTime() ?? Number.MAX_VALUE;
	const byName = { product: { name: 'asc' } } as const;
	const openedFirst = { openedOn: { sort: 'asc', nulls: 'last' } } as const;
	const items = await prisma.stockItem.findMany({
		where: {
			spaceId,
			NOT: { quantity: 0 },
			...(locationIds && { locationId: { in: locationIds } }),
			...(days != null && {
				...expiring({ lte: await dayInSpace(spaceId, days) }),
			}),
			...(args.productId && { productId: args.productId }),
			...(args.lotKind && { lot: { kind: args.lotKind } }),
			...(search && {
				AND: {
					OR: [
						{ product: productSearch(search) },
						{ lot: { code: { contains: search } } },
					],
				},
			}),
		},
		include: { ...stockInclude, lot: true },
		orderBy: [byName, byDate, openedFirst, { id: 'asc' }],
	});
	return args.sort === 'EXPIRES_ON'
		? items.sort((a, b) => until(a) - until(b))
		: items;
}

/// The quantity per product across the space's locations.
export async function stockTotals(spaceId: string, search?: string | null) {
	const sums = await prisma.stockItem.groupBy({
		by: ['productId'],
		where: {
			spaceId,
			NOT: { quantity: 0 },
			product: productSearch(search),
		},
		_sum: { quantity: true },
	});
	const products = await prisma.product.findMany({
		where: { id: { in: sums.map((s) => s.productId) } },
		include: withCodes,
		orderBy: [{ name: 'asc' }, { id: 'asc' }],
	});
	return products.map((product) => ({
		product,
		quantity: sums.find((s) => s.productId === product.id)?._sum.quantity,
	}));
}
