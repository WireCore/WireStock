import {
	type CountEntry,
	type CountSkip,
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

/// Calendar dates; both null: no best-before date, unopened.
export type RowKey = { expiresOn: string | null; openedOn: string | null };
/// An entry of `Movement.rowChanges`. `set`: the row was counted by hand.
export type RowChange = RowKey & {
	locationId: string;
	delta: string;
	set?: true;
};
/// An entry of `CountEntry.rows`, in base units.
export type CountedRow = RowKey & { quantity: string };

export const dayText = (day: Date | null) =>
	day?.toISOString().slice(0, 10) ?? null;
export const dayDate = (day: string | null) =>
	day ? new Date(`${day}T00:00:00Z`) : null;
export const rowKey = (r: RowKey) => `${r.expiresOn ?? ''}|${r.openedOn ?? ''}`;

export type LineRow = RowKey & {
	expected: Decimal;
	/// Null: this row was not counted.
	counted: Decimal | null;
	/// What closing books for the row.
	correction: Decimal;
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

const latestFirst = [
	{ countedAt: 'desc' },
	{ seq: 'desc' },
] satisfies Prisma.CountEntryOrderByWithRelationInput[];

const placeKey = (l: { productId: string; locationId: string }) =>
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
	now: Decimal;
	/// At the moment asked for.
	expected: Decimal;
	/// Counted by hand since then, and by how much that changed it.
	later: boolean;
	laterDelta: Decimal;
};

/// The stock at the places of a session with the bookings made since `since`.
async function stockSince(
	tx: Tx,
	spaceId: string,
	locationIds: string[],
	since: Date | undefined,
	only?: Only
) {
	const stock = grouped(
		await tx.stockItem.findMany({
			where: { spaceId, locationId: { in: locationIds }, ...only },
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
				},
			})
		: [];
	const changes = grouped(
		movements.flatMap(({ productId, occurredAt, createdAt, rowChanges }) =>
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
				};
				rows.set(rowKey(row), {
					...row,
					now: r.quantity,
					expected: r.quantity,
					later: false,
					laterDelta: ZERO,
				});
			}
			for (const change of changes.get(placeKey(line)) ?? []) {
				const row = rows.get(rowKey(change));
				if (!row || !at || change.at <= at) continue;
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
const fefo = <R extends RowKey>(rows: R[]) =>
	[...rows].sort(
		(a, b) =>
			Number(!a.openedOn) - Number(!b.openedOn) ||
			(a.expiresOn ?? '9').localeCompare(b.expiresOn ?? '9')
	);

const newRow = (key: RowKey): State => ({
	expiresOn: key.expiresOn,
	openedOn: key.openedOn,
	now: ZERO,
	expected: ZERO,
	later: false,
	laterDelta: ZERO,
});

const total = (values: Decimal[]) => values.reduce((a, b) => a.plus(b), ZERO);

/// Takes `amount` from what the corrections leave in the rows, in the order of
/// bookings; the answer is what they do not have.
function takeFrom(rows: (LineRow & State)[], amount: Decimal) {
	let rest = amount;
	for (const row of fefo(rows)) {
		const left = Decimal.max(row.now.plus(row.correction), 0);
		const take = Decimal.min(left, rest);
		row.correction = row.correction.minus(take);
		rest = rest.minus(take);
	}
	return rest;
}

/// What a count means for the rows. A row counted by hand after it already has
/// the right amount and stays; no row becomes negative through a correction.
function result(states: State[], entry: CountEntry) {
	const counts = entry.rows as CountedRow[] | null;
	const counted = new Map(
		counts?.map((r) => [rowKey(r), new Decimal(r.quantity)])
	);
	const all = [...states];
	for (const row of counts ?? [])
		if (!all.some((r) => rowKey(r) === rowKey(row))) all.push(newRow(row));
	const rows = all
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
	let skipped: CountSkip | null = null;

	if (counts) {
		let short = ZERO;
		for (const row of rows) {
			if (!row.counted) continue;
			const wanted = row.counted.minus(row.expected);
			if (wanted.isZero()) continue;
			if (row.later) {
				skipped = 'COUNTED_LATER';
				continue;
			}
			row.correction = Decimal.max(wanted, Decimal.max(row.now, 0).neg());
			short = short.plus(row.correction).minus(wanted);
		}
		// Bookings took from a row what the shelf no longer had there: it came
		// from the other ones.
		const others = rows.filter((r) => r.counted && !r.later);
		if (!takeFrom(others, short).isZero()) skipped = 'NEGATIVE';
		const named = rows.filter((r) => r.counted);
		return {
			rows,
			skipped,
			expected: total(named.map((r) => r.expected)),
			counted: entry.quantity,
		};
	}

	const expected = total(rows.map((r) => r.expected));
	const difference = entry.quantity.minus(expected);
	let rest = difference;
	const byHand = rows.filter((r) => r.later);
	// Who counted a row by hand has booked that part of the difference.
	const done = total(byHand.map((r) => r.laterDelta));
	if (done.times(rest).gt(0)) {
		rest = done.abs().gte(rest.abs()) ? ZERO : rest.minus(done);
	}
	const open = rows.filter((r) => !r.later);
	if (!open.length && !rest.isZero()) {
		if (byHand.length) rest = ZERO;
		else {
			const row = {
				...newRow({ expiresOn: null, openedOn: null }),
				counted: null,
				correction: ZERO,
			};
			rows.push(row);
			open.push(row);
		}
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
			const order = fefo(open);
			const row = order.find((r) => !r.openedOn) ?? order[0]!;
			row.correction = row.correction.plus(rest);
		} else if (!takeFrom(open, rest.neg()).isZero()) skipped = 'NEGATIVE';
	}
	return { rows, skipped, expected, counted: entry.quantity };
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
	return [...lines].map(([key, line]) => {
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
}

/// Rows of closed lines as stored in `CountLine.rows`.
export type StoredRow = RowKey & {
	expected: string | null;
	counted: string | null;
	correction: string;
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

/// The changes of a late booking that a closed count had already seen: it was
/// made before the count, so its goods were on the shelf (or gone from it) when
/// somebody counted. `namedId` is the product the booking names, `productId`
/// the one it was merged into since: a count of that one says something about
/// the other only if it was made after the merge.
///
/// shortcut: after two merges in a row (A into B, then B into C) A only knows
/// C and the time of its own merge, so counts of B, or of C between the two, are
/// judged wrongly for late bookings of A; keep every step of the chain once
/// that happens.
export async function alreadyCounted(
	tx: Tx,
	namedId: string,
	productId: string,
	at: Date,
	changes: RowChange[]
): Promise<{ change: RowChange; sessionId: string }[]> {
	const named =
		namedId === productId
			? null
			: await tx.product.findUnique({ where: { id: namedId } });
	const seen = new Set<string>();
	// Per session and place only the count that was valid, the latest first.
	const counts = (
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
				session: { status: 'closed' },
			},
			orderBy: latestFirst,
		})
	).filter((c) => {
		const key = `${c.sessionId}:${c.locationId}`;
		return !seen.has(key) && seen.add(key);
	});
	const found = changes.flatMap((change) => {
		const count = counts.find(
			(c) =>
				c.locationId === change.locationId &&
				(c.rows as CountedRow[] | null)?.some(
					(r) => rowKey(r) === rowKey(change)
				) !== false
		);
		return count ? [{ change, count }] : [];
	});
	// Counted as a sum: opening a pack changed nothing about it.
	const net = (countId: string) =>
		total(
			found
				.filter((f) => f.count.id === countId)
				.map((f) => new Decimal(f.change.delta))
		);
	return found
		.filter(
			({ change, count }) =>
				!new Decimal(change.delta).isZero() &&
				(count.rows || !net(count.id).isZero())
		)
		.map(({ change, count }) => ({ change, sessionId: count.sessionId }));
}
