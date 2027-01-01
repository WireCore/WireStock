import {
	type CountEntry,
	type CountSkip,
	type CountStatus,
	type Movement,
	Prisma,
} from '../generated/prisma/client.js';

/// What a stock count works with: the stock at an earlier moment and the
/// correction that follows from a count.
///
/// A booking counts as made at `occurredAt`, but never later than it arrived
/// (`createdAt`; clocks of phones may be ahead). The stock at a moment is the
/// stock of today without the bookings made after it. It is worked out anew on
/// every read until the count is closed, so a booking that arrives late moves
/// the expected amount if it was made before the count, and only the stock if
/// it was made after it.

type Tx = Prisma.TransactionClient;
type Decimal = Prisma.Decimal;
const { Decimal } = Prisma;
const ZERO = new Decimal(0);

export const OPEN_COUNT = ['running', 'submitted'] as const;

/// Calendar dates; both null: no best-before date, unopened. Without `lotId`
/// (also in everything stored before there were lots) a row of no lot.
export type RowKey = {
	expiresOn: string | null;
	openedOn: string | null;
	lotId?: string | null;
};
/// An entry of `Movement.rowChanges`. `set`: the row was counted by hand.
export type RowChange = RowKey & {
	locationId: string;
	delta: string;
	set?: true;
};
/// An entry of `CountEntry.rows`, in base units.
export type CountedRow = RowKey & {
	quantity: string;
	/// Counted by an app that knows no lots: all rows with these dates together.
	allLots?: true;
	/// All unopened goods of the lot together, whatever row they are booked in;
	/// `expiresOn` is the date a new row gets.
	unopenedOfLot?: true;
	/// The lot is a device.
	serial?: true;
};

export const dayText = (day: Date | null) =>
	day?.toISOString().slice(0, 10) ?? null;
export const dayDate = (day: string | null) =>
	day ? new Date(`${day}T00:00:00Z`) : null;
const datesKey = (r: RowKey) => `${r.expiresOn ?? ''}|${r.openedOn ?? ''}`;
/// Without a lot as before there were lots: payload hashes contain it.
export const rowKey = (r: RowKey) =>
	datesKey(r) + (r.lotId ? `|${r.lotId}` : '');

export type LineRow = RowKey & {
	expected: Decimal;
	/// Null: this row was not counted.
	counted: Decimal | null;
	/// What closing books for the row.
	correction: Decimal;
	/// Of an open line: the lot is a device, so the row holds 0 or 1.
	serial?: boolean;
	/// Its amount was not booked but reported, see `missesCount`.
	withheld?: boolean;
};
export type Line = {
	productId: string;
	locationId: string;
	/// Null only on a closed line that nobody counted.
	expected: Decimal | null;
	counted: Decimal | null;
	/// Null while not counted. Less than the difference when `skipped`.
	correction: Decimal | null;
	skipped: CountSkip | null;
	rows: LineRow[];
	/// The one that counts first, then the ones it replaced.
	entries: CountEntry[];
};

/// Whether a counted line has anything to correct, in any of its rows.
export const differs = (line: Line) =>
	line.counted !== null &&
	(!line.counted.eq(line.expected ?? 0) ||
		line.rows.some((r) => r.counted && !r.counted.eq(r.expected)));

export const latestFirst = [
	{ countedAt: 'desc' },
	{ seq: 'desc' },
] satisfies Prisma.CountEntryOrderByWithRelationInput[];

export const placeKey = (l: { productId: string; locationId: string }) =>
	`${l.locationId}:${l.productId}`;

function grouped<T>(items: T[], keyOf: (item: T) => string) {
	const groups = new Map<string, T[]>();
	for (const item of items) {
		const group = groups.get(keyOf(item));
		if (group) group.push(item);
		else groups.set(keyOf(item), [item]);
	}
	return groups;
}

/// Narrows the reading to one line.
type Only = { productId: string; locationId: string };

type State = RowKey & {
	serial: boolean;
	/// The product is tracked by batch or serial number.
	tracked: boolean;
	/// The lot's date, for a row that has none of its own.
	lotDate?: string | null;
	now: Decimal;
	/// At the moment asked for.
	expected: Decimal;
	/// Counted by hand since then, and by how much that changed it.
	later: boolean;
	laterDelta: Decimal;
	/// Anything was booked there since then.
	changed: boolean;
};

/// The stock at the places of a session with the bookings made since `since`.
/// Those that `isBefore` tells are not among them.
async function stockSince(
	tx: Tx,
	spaceId: string,
	locationIds: string[],
	since: Date | undefined,
	only?: Only,
	isBefore: (
		m: Pick<Movement, 'countSessionId' | 'userId' | 'occurredAt'>
	) => boolean = () => false
) {
	const stock = grouped(
		await tx.stockItem.findMany({
			where: { spaceId, locationId: { in: locationIds }, ...only },
			include: {
				lot: { select: { kind: true, expiresOn: true } },
				product: { select: { tracking: true } },
			},
			orderBy: { id: 'asc' },
		}),
		placeKey
	);
	const movements = since
		? await tx.movement.findMany({
				where: {
					spaceId,
					productId: only?.productId ?? { not: null },
					occurredAt: { gt: since },
					createdAt: { gt: since },
				},
				select: {
					productId: true,
					occurredAt: true,
					createdAt: true,
					rowChanges: true,
					countSessionId: true,
					userId: true,
				},
			})
		: [];
	const changes = grouped(
		movements
			.filter((m) => !isBefore(m))
			.flatMap(({ productId, occurredAt, createdAt, rowChanges }) =>
				((rowChanges ?? []) as RowChange[]).map((change) => ({
					...change,
					productId: productId!,
					at: occurredAt < createdAt ? occurredAt : createdAt,
				}))
			),
		placeKey
	);
	return {
		places: [...stock.values()]
			.filter((rows) => rows.some((r) => !r.quantity.isZero()))
			.map(([row]) => ({
				productId: row!.productId,
				locationId: row!.locationId,
			})),
		/// The rows of a product at a place as they were at `at`.
		rowsAt(
			line: { productId: string; locationId: string },
			at?: Date
		): State[] {
			const rows = new Map<string, State>();
			for (const r of stock.get(placeKey(line)) ?? []) {
				const row = {
					expiresOn: dayText(r.expiresOn),
					openedOn: dayText(r.openedOn),
					lotId: r.lotId,
				};
				rows.set(rowKey(row), {
					...row,
					serial: r.lot?.kind === 'serial',
					tracked: r.product.tracking !== 'none',
					lotDate: dayText(r.lot?.expiresOn ?? null),
					now: r.quantity,
					expected: r.quantity,
					later: false,
					laterDelta: ZERO,
					changed: false,
				});
			}
			for (const change of changes.get(placeKey(line)) ?? []) {
				const row = rows.get(rowKey(change));
				if (!row || !at || change.at <= at) continue;
				row.changed = true;
				row.expected = row.expected.minus(change.delta);
				if (change.set) {
					row.later = true;
					row.laterDelta = row.laterDelta.plus(change.delta);
				}
			}
			return [...rows.values()];
		},
	};
}

/// Opened amounts first, then by best-before date, as bookings take them.
const until = (r: RowKey & { lotDate?: string | null }) =>
	r.expiresOn ?? r.lotDate ?? null;
const fefo = <R extends RowKey & { lotDate?: string | null }>(rows: R[]) =>
	[...rows].sort(
		(a, b) =>
			Number(!a.openedOn) - Number(!b.openedOn) ||
			(until(a) ?? '9').localeCompare(until(b) ?? '9')
	);

const newRow = (key: RowKey, serial = false): State => ({
	expiresOn: key.expiresOn,
	openedOn: key.openedOn,
	lotId: key.lotId ?? null,
	serial,
	tracked: false,
	now: ZERO,
	expected: ZERO,
	later: false,
	laterDelta: ZERO,
	changed: false,
});

const total = (values: Decimal[]) => values.reduce((a, b) => a.plus(b), ZERO);

/// Takes `amount` from what the corrections leave in the rows, in the order of
/// bookings, known devices last and only whole; the answer is what they do not
/// have.
function takeFrom(rows: (LineRow & State)[], amount: Decimal) {
	let rest = amount;
	const order = fefo(rows).sort(
		(a, b) => Number(a.serial) - Number(b.serial)
	);
	for (const row of order) {
		const left = Decimal.max(row.now.plus(row.correction), 0);
		let take = Decimal.min(left, rest);
		if (row.serial) take = take.floor();
		row.correction = row.correction.minus(take);
		rest = rest.minus(take);
	}
	return rest;
}

/// What each counted row says about the rows in stock.
function spread(states: State[], row: CountedRow): CountedRow[] {
	if (row.unopenedOfLot) return spreadPile(states, row);
	return row.allLots ? spreadDates(states, row) : [row];
}

/// What is still to be booked of a difference: who set a row by hand after the
/// count has booked that part of it. Nothing where all rows were set.
function notByHand(rows: State[], difference: Decimal) {
	const byHand = rows.filter((r) => r.later);
	if (rows.length && byHand.length === rows.length) return ZERO;
	const done = total(byHand.map((r) => r.laterDelta));
	if (!done.times(difference).gt(0)) return difference;
	return done.abs().gte(difference.abs()) ? ZERO : difference.minus(done);
}

/// How a counted amount spreads over the rows it covers. `shown`: rows set by
/// hand since only show their part of the difference, nothing is booked there.
/// `rest` is left for the others (`open`).
function beyondHand(held: State[], quantity: Decimal) {
	const expected = (rows: State[]) => total(rows.map((r) => r.expected));
	const open = held.filter((r) => !r.later);
	const byHand = held.filter((r) => r.later);
	const due = expected(open);
	const left = notByHand(held, quantity.minus(expected(held)));
	// They cannot give more than they have.
	const rest = left.isNeg()
		? Decimal.max(due.plus(left), Decimal.min(due, 0))
		: due.plus(left);
	const shown = byHand.map((row, i) => ({
		row,
		quantity: i
			? row.expected
			: row.expected.plus(quantity).minus(rest).minus(expected(byHand)),
	}));
	return { open, shown, rest };
}

/// It holds or held something, or somebody set it by hand.
const isHeld = (r: State) =>
	r.later || !(r.expected.isZero() && r.now.isZero());

/// The amounts by row; the same row twice is added up.
function partsOf() {
	const parts = new Map<string, { key: RowKey; quantity: Decimal }>();
	return {
		parts,
		add: (key: RowKey, quantity: Decimal) =>
			parts.set(rowKey(key), {
				key,
				quantity: quantity.plus(parts.get(rowKey(key))?.quantity ?? 0),
			}),
		rows: () =>
			[...parts.values()].map(({ key, quantity }): CountedRow => ({
				expiresOn: key.expiresOn,
				openedOn: key.openedOn,
				lotId: key.lotId ?? null,
				quantity: quantity.toString(),
			})),
	};
}

/// The rows of a count by an app that knows no lots: it shows those with the
/// same dates as one. The known lots get what they should have as far as it
/// goes, the row without a lot gets the rest.
function spreadDates(states: State[], row: CountedRow): CountedRow[] {
	const { expiresOn, openedOn } = row;
	const same = states.filter((r) => datesKey(r) === datesKey(row));
	const spread = beyondHand(same.filter(isHeld), new Decimal(row.quantity));
	let { rest } = spread;
	const { parts, add, rows } = partsOf();
	for (const { row, quantity } of spread.shown) add(row, quantity);
	for (const r of spread.open.filter((r) => r.lotId)) {
		let take = Decimal.max(Decimal.min(r.expected, rest), 0);
		if (r.serial) take = take.floor();
		rest = rest.minus(take);
		add(r, take);
	}
	if (!rest.isZero() || !parts.size || same.some((r) => !r.lotId))
		add({ expiresOn, openedOn }, rest);
	return rows();
}

/// The unopened goods of a lot on its rows as they are at the time of the
/// count: each gets what it should have, the rest goes to the earliest date.
/// Those with a date first, so that the order never depends on ids.
function spreadPile(states: State[], pile: CountedRow): CountedRow[] {
	const { lotId, expiresOn } = pile;
	const same = fefo(
		states
			.filter((r) => r.lotId === lotId && !r.openedOn)
			.sort((a, b) => Number(!a.expiresOn) - Number(!b.expiresOn))
	);
	// Goods are not found where nothing lies any more.
	const spread = beyondHand(same.filter(isHeld), new Decimal(pile.quantity));
	const { open } = spread;
	let { rest } = spread;
	const { parts, add, rows } = partsOf();
	for (const r of same) if (!isHeld(r)) add(r, ZERO);
	for (const { row, quantity } of spread.shown) add(row, quantity);
	for (const r of open) {
		const take = Decimal.max(Decimal.min(r.expected, rest), 0);
		rest = rest.minus(take);
		add(r, take);
	}
	if (!rest.isZero() || !parts.size)
		add(
			open.find((r) => r.expiresOn) ??
				open[0] ?? { lotId, expiresOn, openedOn: null },
			rest
		);
	return rows();
}

/// The rows of a tracked product this amount covers, if somebody set one of them
/// by hand after the count.
function setSince(states: State[], row: CountedRow): State[] {
	const covered = states.filter((r) => namesRow([row], r));
	return covered.some((r) => r.later) &&
		(row.unopenedOfLot || (row.allLots && covered.some((r) => r.tracked)))
		? covered
		: [];
}

/// Whether booking the rest of the difference would not lead to the counted
/// amount, as what was set by hand is no part of it.
function missesCount(states: State[], row: CountedRow) {
	const held = setSince(states, row).filter(isHeld);
	const quantity = new Decimal(row.quantity);
	const { open, rest } = beyondHand(held, quantity);
	const booked = rest.minus(total(open.map((r) => r.expected)));
	const done = total(
		held.flatMap((r) => [r.expected, r.later ? r.laterDelta : ZERO])
	);
	return held.length > 0 && !booked.eq(quantity.minus(done));
}

/// Whether a count by dates has a surplus for the row without a lot, but
/// somebody set that one by hand after the count.
function surplusByHand(states: State[], row: CountedRow) {
	const held = setSince(states, row).filter(isHeld);
	const { open, rest } = beyondHand(held, new Decimal(row.quantity));
	return (
		held.some((r) => r.later && !r.lotId) &&
		rest.gt(total(open.map((r) => Decimal.max(r.expected, 0))))
	);
}

/// What a count of single rows means. `withheld`: amounts whose difference is
/// not booked but reported.
function resultByRow(
	states: State[],
	entry: CountEntry,
	own: CountedRow[],
	withheld = own.filter((r) => missesCount(states, r))
): Pick<Line, 'rows' | 'skipped' | 'expected' | 'counted'> {
	const asCounted = states.map((r) => ({ ...r, later: false }));
	const counts = own.flatMap((r) =>
		spread(withheld.includes(r) ? asCounted : states, r)
	);
	const rows = withCounts(states, counts).map((r) => ({
		...r,
		withheld: namesRow(withheld, r),
	}));
	let skipped: CountSkip | null = withheld.length ? 'COUNTED_LATER' : null;
	const open = rows.filter((r) => r.counted && !r.withheld);
	const lacking: RowKey[] = [];
	let short = ZERO;
	for (const row of open) {
		const wanted = row.counted!.minus(row.expected);
		if (wanted.isZero()) continue;
		if (row.later) {
			skipped = 'COUNTED_LATER';
			continue;
		}
		row.correction = Decimal.max(wanted, Decimal.max(row.now, 0).neg());
		const lacks = row.correction.minus(wanted);
		// No other device stands in for one that is gone.
		if (row.serial) {
			if (!lacks.isZero()) skipped = 'NEGATIVE';
		} else if (!lacks.isZero()) {
			short = short.plus(lacks);
			lacking.push(row);
		}
	}
	// Bookings took from a row what the shelf no longer had there: it came
	// from the other ones.
	const others = open.filter((r) => !r.later && !r.serial);
	if (!takeFrom(others, short).isZero()) {
		const missed = own.filter(
			(r) =>
				!withheld.includes(r) &&
				setSince(states, r).length &&
				lacking.some((l) => namesRow([r], l))
		);
		if (missed.length)
			return resultByRow(states, entry, own, [...withheld, ...missed]);
		skipped = 'NEGATIVE';
	}
	for (const amount of own.filter((r) => surplusByHand(states, r))) {
		const covered = rows.filter((r) => namesRow([amount], r));
		if (covered.every((r) => r.correction.isZero()))
			for (const row of covered) row.withheld = true;
	}
	return {
		rows,
		skipped,
		expected: total(rows.flatMap((r) => (r.counted ? r.expected : []))),
		counted: entry.quantity,
	};
}

/// The rows a count has to do with, with what was counted.
function withCounts(states: State[], counts: CountedRow[]) {
	const counted = new Map(
		counts.map((r) => [rowKey(r), new Decimal(r.quantity)])
	);
	const all = [...states];
	for (const row of counts)
		if (!all.some((r) => rowKey(r) === rowKey(row)))
			all.push(newRow(row, row.serial));
	return all
		.filter(
			(r) =>
				!r.now.isZero() ||
				!r.expected.isZero() ||
				// Counted by hand and used up since: that count still holds.
				r.later ||
				counted.has(rowKey(r))
		)
		.map((r) => ({
			...r,
			counted: counted.get(rowKey(r)) ?? null,
			correction: ZERO,
		}));
}

/// What a count means for the rows. A row counted by hand after it already has
/// the right amount and stays; no row becomes negative through a correction.
function result(states: State[], entry: CountEntry) {
	if (entry.rows)
		return resultByRow(states, entry, entry.rows as CountedRow[]);
	const rows = withCounts(states, []);
	let skipped: CountSkip | null = null;
	const expected = total(rows.map((r) => r.expected));
	const difference = entry.quantity.minus(expected);
	let rest = notByHand(rows, difference);
	const open = rows.filter((r) => !r.later);
	if (!open.length && !rest.isZero()) {
		const row = {
			...newRow({ expiresOn: null, openedOn: null }),
			counted: null,
			correction: ZERO,
		};
		rows.push(row);
		open.push(row);
	}
	if (!rest.eq(difference)) skipped = 'COUNTED_LATER';
	if (!rest.isZero()) {
		// Rows below zero come up as far as the others and the surplus allow.
		const have = total(open.map((r) => Decimal.max(r.now, 0)));
		let raise = Decimal.max(have.plus(rest), 0);
		for (const row of open.filter((r) => r.now.isNeg())) {
			row.correction = Decimal.min(row.now.neg(), raise);
			raise = raise.minus(row.correction);
			rest = rest.minus(row.correction);
		}
		if (rest.gt(0)) {
			// To the earliest date of the unopened: never a promise too long.
			// Nobody said which lot it is, so to the row without one.
			const order = fefo(open);
			const first = order.find((r) => !r.openedOn) ?? order[0]!;
			const key = {
				expiresOn: until(first),
				openedOn: first.openedOn,
			};
			let row = rows.find((r) => rowKey(r) === rowKey(key));
			if (!row) {
				row = { ...newRow(key), counted: null, correction: ZERO };
				rows.push(row);
			}
			if (row.later) skipped = 'COUNTED_LATER';
			else row.correction = row.correction.plus(rest);
		} else if (!takeFrom(open, rest.neg()).isZero()) skipped = 'NEGATIVE';
	}
	return { rows, skipped, expected, counted: entry.quantity };
}

/// `held`: it held anything at the time of the count or does now.
export type KnownRow = RowKey & { held: boolean };

/// The rows of the product at the place, also the empty ones.
export async function knownRows(
	tx: Tx,
	spaceId: string,
	place: Only,
	at: Date
): Promise<KnownRow[]> {
	const state = await stockSince(tx, spaceId, [place.locationId], at, place);
	return state.rowsAt(place, at).map((r) => ({
		...r,
		held: !(r.now.isZero() && r.expected.isZero()),
	}));
}

/// Whether the rows somebody counted cover this one; a sum names none.
export const namesRow = (
	counted: CountedRow[] | null | undefined,
	row: RowKey
) =>
	!!counted?.some((r) => {
		if (r.unopenedOfLot) return r.lotId === row.lotId && !row.openedOn;
		return r.allLots
			? datesKey(r) === datesKey(row)
			: rowKey(r) === rowKey(row);
	});

/// The rows of the same lot, or of no lot, this count adds goods to, if it did
/// not name `row` (one of a lot) itself: they may be the goods that lie in `row`.
/// Who counts a lot the server does not know yet can only count it without one.
export function addsBeside(line: Line, row: RowKey): LineRow[] | null {
	const named = line.rows.filter((r) => r.counted);
	if (named.some((r) => rowKey(r) === rowKey(row))) return null;
	const added = named.filter(
		(r) => (!r.lotId || r.lotId === row.lotId) && r.correction.gt(0)
	);
	return added.length ? added : null;
}

type Session = {
	id: string;
	spaceId: string;
	places: { locationId: string }[];
};

/// The lines of an open session: what is in stock at its places, and what was
/// counted there.
export async function openLines(
	tx: Tx,
	session: Session,
	only?: Only
): Promise<Line[]> {
	const entries = grouped(
		await tx.countEntry.findMany({
			where: { sessionId: session.id, ...only },
			orderBy: latestFirst,
		}),
		placeKey
	);
	const since = [...entries.values()]
		.map(([entry]) => entry!.countedAt)
		.sort((a, b) => a.getTime() - b.getTime())[0];
	const state = await stockSince(
		tx,
		session.spaceId,
		session.places.map((p) => p.locationId),
		since,
		only
	);
	const lines = new Map(
		[
			...state.places,
			...[...entries.values()].map(([entry]) => entry!),
		].map(({ productId, locationId }) => [
			placeKey({ productId, locationId }),
			{ productId, locationId },
		])
	);
	const all = [...lines].map(([key, line]): Line => {
		const own = entries.get(key) ?? [];
		if (!own[0]) {
			const rows = state
				.rowsAt(line)
				.filter((r) => !r.now.isZero())
				.map((r) => ({ ...r, counted: null, correction: ZERO }));
			return {
				...line,
				rows: fefo(rows),
				expected: total(rows.map((r) => r.expected)),
				counted: null,
				correction: null,
				skipped: null,
				entries: own,
			};
		}
		const { rows, ...rest } = result(
			state.rowsAt(line, own[0].countedAt),
			own[0]
		);
		return {
			...line,
			...rest,
			correction: total(rows.map((r) => r.correction)),
			rows: fefo(rows),
			entries: own,
		};
	});
	// Another line of the count may free the device: then all are needed.
	if ((await skipDevicesElsewhere(tx, all)) && only)
		return (await openLines(tx, session)).filter(
			(l) => placeKey(l) === placeKey(only)
		);
	return all;
}

/// Those of these devices that a person has.
export async function issuedLots(tx: Tx, lotIds: string[]) {
	const open = await tx.assignment.findMany({
		where: { openLotId: { in: lotIds } },
		select: { lotId: true },
	});
	return new Set(open.map((a) => a.lotId));
}

/// A device counted at one place while another one still has it, or a person, is
/// not booked: it would be there twice. Whether there were counted devices to book.
async function skipDevicesElsewhere(tx: Tx, lines: Line[]) {
	const devices = lines.flatMap((line) =>
		line.rows
			.filter((r) => r.serial && !r.correction.isZero())
			.map((row) => ({ line, row, lotId: row.lotId! }))
	);
	const found = devices.filter(({ row }) => row.correction.gt(0));
	if (!found.length) return false;
	const out = await issuedLots(
		tx,
		found.map((f) => f.lotId)
	);
	const stock = await tx.stockItem.findMany({
		where: {
			lotId: { in: found.map((f) => f.lotId) },
			quantity: { not: 0 },
		},
		select: { lotId: true, locationId: true, quantity: true },
	});
	const held = new Map<string, Decimal>();
	const add = (lotId: string, delta: Decimal) =>
		held.set(lotId, delta.plus(held.get(lotId) ?? 0));
	for (const s of stock) add(s.lotId!, s.quantity);
	for (const { row, lotId } of devices)
		if (row.correction.isNeg()) add(lotId, row.correction);
	for (const { line, row, lotId } of found) {
		if (out.has(lotId) || held.get(lotId)?.gt(0)) {
			row.correction = ZERO;
			const here = stock.some(
				(s) => s.lotId === lotId && s.locationId === line.locationId
			);
			// It came here since: nothing is wrong with it.
			if (out.has(lotId)) line.skipped = 'SERIAL_ISSUED';
			else if (!here) line.skipped = 'SERIAL_ELSEWHERE';
			line.correction = total(line.rows.map((r) => r.correction));
		} else add(lotId, row.correction);
	}
	return true;
}

/// Rows of closed lines as stored in `CountLine.rows`.
export type StoredRow = RowKey & {
	expected: string | null;
	counted: string | null;
	correction: string;
	/// Missing in counts closed before this was stored.
	withheld?: true;
};

export async function closedLines(
	tx: Tx,
	sessionId: string,
	only?: Only
): Promise<Line[]> {
	const entries = grouped(
		await tx.countEntry.findMany({
			where: { sessionId, ...only },
			orderBy: latestFirst,
		}),
		placeKey
	);
	const lines = await tx.countLine.findMany({
		where: { sessionId, ...only },
	});
	return lines.map((line) => ({
		...line,
		rows: (line.rows as StoredRow[]).map((r) => ({
			...r,
			expected: new Decimal(r.expected ?? 0),
			counted: r.counted === null ? null : new Decimal(r.counted),
			correction: new Decimal(r.correction),
		})),
		entries: entries.get(placeKey(line)) ?? [],
	}));
}

/// The valid counts of the product, per session and place, made at `at` or later.
export async function countsSince(
	tx: Tx,
	namedId: string,
	productId: string,
	at: Date,
	changes: RowChange[],
	status: CountStatus[]
): Promise<CountEntry[]> {
	const named =
		namedId === productId
			? null
			: await tx.product.findUnique({ where: { id: namedId } });
	const seen = new Set<string>();
	// Per session and place only the count that was valid, the latest first.
	return (
		await tx.countEntry.findMany({
			where: {
				locationId: { in: changes.map((c) => c.locationId) },
				countedAt: { gte: at },
				OR: [
					{ productId: namedId },
					...(named?.deletedAt
						? [{ productId, countedAt: { gte: named.deletedAt } }]
						: []),
				],
				session: { status: { in: status } },
			},
			orderBy: latestFirst,
		})
	).filter((c) => {
		const key = `${c.sessionId}:${c.locationId}`;
		return !seen.has(key) && seen.add(key);
	});
}

/// The changes of a late booking that a closed count had already seen: it was
/// made before the count, so its goods were on the shelf (or gone from it) when
/// somebody counted. `namedId` is the product the booking names, `productId`
/// the one it was merged into since: a count of that one says something about
/// the other only if it was made after the merge. `named`: the count named this
/// row, it did not count several as a sum. `byHand`: the count booked nothing
/// there, only whoever set the row since saw the booking.
///
/// shortcut: after two merges in a row (A into B, then B into C) A only knows
/// C and the time of its own merge, so counts of B, or of C between the two, are
/// judged wrongly for late bookings of A; keep every step of the chain once
/// that happens.
export async function alreadyCounted(
	tx: Tx,
	spaceId: string,
	namedId: string,
	productId: string,
	at: Date,
	changes: RowChange[]
): Promise<
	{
		change: RowChange;
		count: CountEntry;
		named: boolean;
		byHand: boolean;
	}[]
> {
	const counts = await countsSince(tx, namedId, productId, at, changes, [
		'closed',
	]);
	const found: {
		change: RowChange;
		count: CountEntry;
		byHand: boolean;
	}[] = [];
	for (const change of changes) {
		for (const count of counts.filter((c) => covers(c, change))) {
			// It booked nothing there, but an earlier one may have. Who set the
			// row by hand since saw the booking too.
			const byHand = await wasWithheld(tx, count, change);
			if (byHand) {
				const { locationId } = change;
				const place = { productId, locationId };
				const rows = await rowsSince(tx, spaceId, place, at);
				const row = rows.find((r) => rowKey(r) === rowKey(change));
				if (!row?.later) continue;
			}
			found.push({ change, count, byHand });
			break;
		}
	}
	// Counted as a sum: opening a pack changed nothing about it.
	const net = (countId: string) =>
		total(
			found
				.filter((f) => f.count.id === countId)
				.map((f) => new Decimal(f.change.delta))
		);
	const late = found.filter(
		({ change, count }) =>
			!new Decimal(change.delta).isZero() &&
			(count.rows || !net(count.id).isZero())
	);
	const missed = await Promise.all(
		late.map(({ change, count }) => leftOut(tx, count, change))
	);
	return late
		.filter((_, i) => !missed.at(i))
		.map(({ change, count, byHand }) => ({
			change,
			count,
			byHand,
			named: namesRow(
				(count.rows as CountedRow[] | null)?.filter((r) => !r.allLots),
				change
			),
		}));
}

/// Whether the count says something about the row.
export const covers = (count: CountEntry, change: RowChange) =>
	count.locationId === change.locationId &&
	(!count.rows || namesRow(count.rows as CountedRow[], change));

/// The app waits this long for an answer (`TIMEOUT_MS` of its queue), and
/// `serverTime` adds the time a request takes to the time of its booking.
const SLOWEST_REQUEST_MS = 20_000;

/// The rows at the place as `userId` saw them who set one by hand at `at`. A
/// count made before, but closed since, had already found what it corrected. A
/// phone sends in order: what this person booked only shortly after, but is
/// here already, was made before.
export async function rowsSeen(
	tx: Tx,
	spaceId: string,
	place: Only,
	at: Date,
	userId: string
) {
	const { productId, locationId } = place;
	const counts = await tx.countEntry.groupBy({
		by: ['sessionId'],
		where: {
			locationId,
			product: { OR: [{ id: productId }, { mergedIntoId: productId }] },
			session: { status: 'closed', closedAt: { gt: at } },
		},
		_max: { countedAt: true },
	});
	const before = counts
		.filter((c) => c._max.countedAt! < at)
		.map((c) => c.sessionId);
	const state = await stockSince(
		tx,
		spaceId,
		[locationId],
		at,
		place,
		(m) =>
			before.includes(m.countSessionId ?? '') ||
			(m.userId === userId &&
				m.occurredAt.getTime() - at.getTime() <= SLOWEST_REQUEST_MS)
	);
	return state.rowsAt(place, at);
}

/// The rows of the product at the place as they were at `at`.
export const rowsSince = async (
	tx: Tx,
	spaceId: string,
	place: Only,
	at: Date
) =>
	(await stockSince(tx, spaceId, [place.locationId], at, place)).rowsAt(
		place,
		at
	);

const storedLine = (tx: Tx, { sessionId, productId, locationId }: CountEntry) =>
	tx.countLine.findUnique({
		where: {
			sessionId_productId_locationId: {
				sessionId,
				productId,
				locationId,
			},
		},
	});

/// The counted amounts that cover the row.
const covering = (count: CountEntry, row: RowKey) =>
	((count.rows ?? []) as CountedRow[]).filter((r) => namesRow([r], row));

/// Whether closing only reported the amount that covers the row.
async function wasWithheld(tx: Tx, count: CountEntry, change: RowChange) {
	const own = covering(count, change);
	if (!own.some((r) => r.allLots || r.unopenedOfLot)) return false;
	const line = await storedLine(tx, count);
	return !!(line?.rows as StoredRow[] | undefined)?.some(
		(r) => r.withheld && namesRow(own, r)
	);
}

/// The rows closing would have corrected had it known these late bookings,
/// where it only reported the amount: nobody can tell what lies there.
export async function unsettled(
	tx: Tx,
	spaceId: string,
	namedId: string,
	productId: string,
	at: Date,
	changes: RowChange[]
): Promise<(RowKey & { locationId: string })[]> {
	const counts = await countsSince(tx, namedId, productId, at, changes, [
		'closed',
	]);
	const rows = [];
	for (const change of changes) {
		const { locationId } = change;
		// Only the last one says what lies there.
		const count = counts.find((c) => covers(c, change));
		if (!count || !(await wasWithheld(tx, count, change))) continue;
		const place = { productId, locationId };
		const states = await rowsSince(tx, spaceId, place, count.countedAt);
		// What was taken back from a row set by hand since is no correction by
		// hand any more.
		for (const { rowChanges } of await tx.movement.findMany({
			where: {
				productId,
				toLocationId: locationId,
				countSessionId: count.sessionId,
				occurredAt: { lte: count.countedAt },
			},
		}))
			for (const back of rowChanges as RowChange[]) {
				const row = states.find((r) => rowKey(r) === rowKey(back));
				if (!row?.later) continue;
				row.expected = row.expected.minus(back.delta);
				row.laterDelta = row.laterDelta.plus(back.delta);
			}
		const own = covering(count, change);
		for (const row of result(states, count).rows)
			if (!row.correction.isZero() && namesRow(own, row))
				rows.push({ ...row, locationId });
	}
	return rows;
}

/// Whether the change is the one closing could not book, as the device was
/// still in stock elsewhere or handed out: now that it arrived, nothing is to be taken back.
async function leftOut(tx: Tx, count: CountEntry, change: RowChange) {
	if (!change.lotId) return false;
	const line = await storedLine(tx, count);
	const row =
		(line?.skipped === 'SERIAL_ELSEWHERE' ||
			line?.skipped === 'SERIAL_ISSUED') &&
		(line.rows as StoredRow[]).find((r) => rowKey(r) === rowKey(change));
	return (
		!!row &&
		new Decimal(row.counted ?? 0)
			.minus(row.expected ?? 0)
			.minus(row.correction)
			.eq(change.delta)
	);
}
