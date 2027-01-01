import { useQuery } from '@tanstack/react-query';
import { graphql } from '@wirestock/api-types';
import {
	formatQuantity,
	formatUnits,
	inUnit,
	type Unit,
} from '@wirestock/client';
import { useMemo } from 'react';
import { t, type TextKey } from '../i18n';
import { gql, GqlError, gqlWithin } from './api';
import { getAccount } from './auth';
import {
	amountText,
	inBase,
	readAmount,
	unitInput,
	type Device,
	type LotName,
	type Row,
} from './booking';
import { countsKey } from './context';
import {
	copyProducts,
	fold,
	foldCode,
	useCopy,
	type CopyProduct,
} from './copy';
import { syncSpace } from './copySync';
import {
	fetchCounts,
	storeStatus,
	submitCountDocument,
	type CountLine,
	type CountSession,
} from './countData';
import {
	readIn,
	readingNotice,
	resolveLabel,
	targetNotice,
	type Notice,
	type Source,
	readSerial,
} from './labels';
import { findDevice } from './devices';
import { byCode } from './lots';
import { canCreate } from './products';
import { queryClient } from './queryClient';
import {
	countOf,
	enqueue,
	flush,
	isMine,
	NEW,
	queueState,
	useQueue,
	waitingCode,
	waitingLotId,
	type QueueEntry,
	type QueueState,
} from './queue';
import { errorKey, errorText, resolveCode, scanNotice } from './resolveCode';
import { labelProduct, unitIn, type ScanProduct } from './scanList';
import { useStock } from './shownStock';
import { expiryOf } from './stock';

/// A line as the app shows it; `waiting`: its count was not sent yet.
export type ShownLine = CountLine & { waiting?: true };
export type ShownCount = Omit<CountSession, 'lines'> & { lines: ShownLine[] };
/// A best-before date and an opening day; both null: neither. With a `lotId`
/// (null: of no batch) only the rows of it, with `pile` all unopened goods of the
/// batch together, whatever date they were booked with.
export type RowKey = Pick<Row, 'expiresOn' | 'openedOn'> &
	Partial<Pick<Row, 'lotId' | 'lot'>> & { pile?: true };

const day = (date?: string | null) => date?.slice(0, 10) ?? null;
export const rowKey = (r: Partial<RowKey>) =>
	[
		day(r.expiresOn) ?? '',
		day(r.openedOn) ?? '',
		// The id last: one that only waits here has the code in it.
		...(r.lotId === undefined ? [] : [r.pile ? 'pile' : '', r.lotId ?? '']),
	].join('|');

type Lots = (LotName & { id: string })[];
/// The key of a batch that only waited here with the batch's own id, once the
/// copy knows it.
function knownKey(key: string, lots: Lots): string {
	const at = key.indexOf(NEW);
	// All are of one product.
	const code = at >= 0 && waitingCode(key.slice(at));
	const lot = code !== false && lots.find((l) => foldCode(l.code) === code);
	return lot ? key.slice(0, at) + lot.id : key;
}

/// What was typed (by `rowKey`), under the batches the copy knows by now. Typed
/// for a batch before and after that, the later amount counts.
export function withKnownLots(
	typed: ReadonlyMap<string, number | null>,
	lots: Lots
): ReadonlyMap<string, number | null> {
	const moved = new Map<string, number | null>();
	for (const [key, value] of typed) {
		const known = knownKey(key, lots);
		// Under its own id it can only have been typed later.
		moved.set(
			known,
			(key === known ? value : typed.get(known)) ??
				moved.get(known) ??
				value
		);
	}
	return moved;
}

/// How a row of the stock or of a line is counted when the batches are told
/// apart.
function inLot({
	expiresOn,
	openedOn,
	lot,
	lotId = lot?.id ?? null,
}: Pick<Row, 'expiresOn' | 'openedOn'> & {
	lotId?: string | null;
	lot?: (LotName & { id?: string }) | null;
}): RowKey & { lotId: string | null } {
	return lot?.kind === 'batch' && !openedOn
		? { expiresOn: null, openedOn: null, lotId, lot, pile: true }
		: { expiresOn: day(expiresOn), openedOn: day(openedOn), lotId, lot };
}

/// Whether a product is counted by batch at a place: it is tracked by batch, or
/// batches lie there. `must`: a sum would not say which was counted.
export function countsByLot(
	product: { tracking?: CopyProduct['tracking'] },
	stock: Row[],
	place: { productId: string; locationId: string },
	line?: CountLine
) {
	const must = [...rowsAt(stock, place), ...(line?.rows ?? [])].some(
		(r) => r.lot?.kind === 'batch'
	);
	return { must, byLot: must || product.tracking === 'batch' };
}
const placeKey = (l: { location: { id: string }; product: { id: string } }) =>
	`${l.location.id}:${l.product.id}`;
/// In thousandths, so no float error shows.
const sum = (values: (string | number)[]) =>
	values.reduce<number>((a, b) => a + Math.round(Number(b) * 1000), 0) / 1000;

/// What the stock has of a product at a place, by date and opening. The rows of
/// a line nobody counted.
const stockRows = (rows: Row[]): CountLine['rows'] =>
	rows.map((r) => ({
		expiresOn: day(r.expiresOn),
		openedOn: day(r.openedOn),
		...(r.lot && r.lotId && { lot: { id: r.lotId, ...r.lot } }),
		expected: r.quantity,
		counted: null,
	}));

/// A count with its lines: what was counted, also what waits to be sent, and
/// what is in stock at its places (`stock` with the waiting bookings), as the
/// server works them out (`openLines` in CountState.ts).
export function shownCount(
	count: CountSession,
	stock: Row[],
	{ pending }: QueueState
): ShownCount {
	const lines = new Map<string, ShownLine>(
		count.lines.map((l) => [placeKey(l), l])
	);
	for (const e of pending) {
		if (!e.line || countOf(e) !== count.id || !isMine(e)) continue;
		const before = lines.get(placeKey(e.line))?.entries ?? [];
		// Its answer got lost, or is being stored.
		if (before.some((b) => b.id === e.id)) continue;
		// Made after everything that is known here, whatever the clocks say.
		lines.set(placeKey(e.line), {
			...e.line,
			entries: [...e.line.entries, ...before],
			waiting: true,
		});
	}
	const open = new Map<string, Row[]>();
	const places = new Set(count.locationIds);
	for (const row of stock) {
		const key = placeKey(row);
		if (!places.has(row.location.id) || lines.has(key)) continue;
		const rows = open.get(key);
		if (rows) rows.push(row);
		else open.set(key, [row]);
	}
	return {
		...count,
		lines: [
			...lines.values(),
			...[...open].map(([key, rows]) => ({
				id: `${count.id}:${key}`,
				product: rows[0]!.product,
				location: rows[0]!.location,
				expected: String(sum(rows.map((r) => r.quantity))),
				counted: null,
				rows: stockRows(rows),
				withheld: false,
				entries: [],
			})),
		],
	};
}

export const differenceOf = (line: CountLine) =>
	sum([line.counted ?? 0, -Number(line.expected ?? 0)]);

/// Whether a counted line has anything to correct, in any of its rows, or the
/// stock still differs from it and closing does not book that (`withheld`).
export const differs = (line: CountLine): boolean =>
	line.counted != null &&
	(line.withheld ||
		differenceOf(line) !== 0 ||
		line.rows.some(
			(r) => r.counted != null && Number(r.counted) !== Number(r.expected)
		));

export const isCounted = (line: CountLine) => line.counted != null;

export const progressOf = ({ lines }: ShownCount) => ({
	counted: lines.filter(isCounted).length,
	total: lines.length,
	differences: lines.filter(differs).length,
	withheld: lines.filter((l) => l.withheld).length,
});

/// Who counted; the signed-in account has its own words.
export function countersOf({ lines }: ShownCount) {
	const people = new Map(
		lines.flatMap((l) => l.entries.map((e) => [e.user.id, e.user.name]))
	);
	const me = getAccount() ?? '';
	const mine = people.delete(me);
	return { mine, others: [...people.values()] };
}

/// The lines by place, in the order of `placeIds`, and by name within.
export function linesByPlace<L extends CountLine>(
	lines: L[],
	placeIds: string[]
): { placeId: string; data: L[] }[] {
	const groups = new Map<string, { name: string; line: L }[]>();
	for (const line of lines) {
		const named = { name: fold(line.product.name), line };
		const group = groups.get(line.location.id);
		if (group) group.push(named);
		else groups.set(line.location.id, [named]);
	}
	const at = new Map(placeIds.map((id, i) => [id, i]));
	return [...groups]
		.sort(([a], [b]) => (at.get(a) ?? Infinity) - (at.get(b) ?? Infinity))
		.map(([placeId, group]) => ({
			placeId,
			data: group
				.sort((a, b) =>
					a.name < b.name ? -1 : Number(a.name > b.name)
				)
				.map((g) => g.line),
		}));
}

/// Counting needs a running count, a writable space and the member role.
export const canCount = (
	space: Parameters<typeof canCreate>[0],
	count: Pick<CountSession, 'status'>
) => canCreate(space) && count.status === 'running';

/// The value of an amount field; 0 is a count, an empty field is none. Null
/// also when the server would refuse it, or with more than 3 decimals.
export function readCount(value: number | null, unit?: Unit) {
	if (value === 0) return { quantity: '0', base: 0 };
	const amount = readAmount(value, unit);
	// A stepped 0.1 + 0.2 has no more decimals than 0.3.
	const exact =
		amount &&
		Math.abs(Number(amount.quantity) - value!) <=
			1e-12 * Math.max(1, value!);
	return exact ? amount : null;
}

/// What was counted before, as a hint: in base units where the unit does not
/// divide it.
export function lastCounted(
	base: string,
	baseUnit: string,
	locale: string,
	unit?: Unit
): string {
	const quantity = unit ? inUnit(base, unit.factor) : null;
	return t('count.last', {
		amount:
			quantity === null
				? formatQuantity(Number(base), baseUnit, locale)
				: formatUnits(quantity, unit!.name, locale),
	});
}

/// The rows a product can be counted by at a place: what is in stock there now,
/// what was counted before, and those something was typed for (by `rowKey`),
/// which may be gone from the stock since. With `lots`, the known batches of the
/// product, by batch.
export function rowsToCount(
	stock: Row[],
	place: { productId: string; locationId: string },
	counted?: CountLine,
	typed: string[] = [],
	lots?: Lots
) {
	const keyOf = (r: Row | CountLine['rows'][number]) =>
		lots
			? knownKey(rowKey(inLot(r)), lots)
			: rowKey({ expiresOn: r.expiresOn, openedOn: r.openedOn });
	const before = new Map<string, number>();
	for (const r of counted?.rows ?? [])
		if (r.counted != null)
			before.set(keyOf(r), sum([before.get(keyOf(r)) ?? 0, r.counted]));
	const here = rowsAt(stock, place);
	const known = new Set([...here.map(keyOf), ...before.keys()]);
	const names = new Map<string, LotName>([
		...(lots ?? []).map((l) => [l.id, l] as const),
		...[...here, ...(counted?.rows ?? [])].flatMap((r) => {
			const { lotId, lot } = inLot(r);
			return lotId && lot ? [[lotId, lot] as const] : [];
		}),
	]);
	/// Its receipt was refused or discarded: the code is all that is left.
	const waiting = (id: string): LotName | null =>
		id.startsWith(NEW)
			? { kind: 'batch', code: waitingCode(id), expiresOn: null }
			: null;
	/// Without a date of its own, the dates its batches have.
	const lotDates = (key: string) =>
		[
			...new Set(
				here
					.filter((r) => keyOf(r) === key && !r.expiresOn)
					.map((r) => day(expiryOf(r)))
			),
		].sort((a, b) => (a ?? '9').localeCompare(b ?? '9'));
	const keys = new Set([...known, ...typed]);
	const shown = (r: {
		expiresOn: string | null;
		lot?: LotName | null;
		lotDates?: (string | null)[];
	}) => day(expiryOf(r)) ?? r.lotDates?.[0] ?? '9';
	return (
		[...keys]
			.map((key) => {
				const [expiresOn, openedOn, pile, ...id] = key.split('|');
				const lotId = id.join('|') || null;
				const dates = lots ? [] : lotDates(key);
				const was = before.get(key);
				return {
					expiresOn: expiresOn || null,
					openedOn: openedOn || null,
					...(lots && {
						lotId,
						lot:
							(lotId && (names.get(lotId) ?? waiting(lotId))) ||
							null,
						...(pile && { pile: true as const }),
						inStock: here.some(
							(r) => keyOf(r) === key && Number(r.quantity) !== 0
						),
					}),
					counted: was === undefined ? null : String(was),
					...(!known.has(key) && { added: true }),
					...(dates.some(Boolean) && { lotDates: dates }),
				};
			})
			// Opened ones first, then by date, as bookings take them.
			.sort(
				(a, b) =>
					Number(!a.openedOn) - Number(!b.openedOn) ||
					shown(a).localeCompare(shown(b))
			)
	);
}

/// The rows a sheet showed so far, in their order, with their batches.
type Seen = { key: string; lot?: LotName | null }[];
type CountRow = ReturnType<typeof rowsToCount>[number];
/// Stays the same when a batch that only waited here gets its own id.
export const fieldKey = (r: RowKey) =>
	// Within one product.
	rowKey(
		r.lot && r.lotId ? { ...r, lotId: waitingLotId('', r.lot.code) } : r
	);

/// With the rows that are new; the same list when there are none.
export function seenRows(rows: CountRow[], seen: Seen): Seen {
	const added = rows
		.map((r) => ({ key: fieldKey(r), lot: r.lot }))
		.filter((r) => !seen.some((s) => s.key === r.key));
	return added.length ? [...seen, ...added] : seen;
}

/// The rows in the order they were seen in, whatever changes meanwhile: a tap
/// must not land on another one. A batch whose receipt was refused keeps its
/// code as it was typed.
export function inPlace(rows: CountRow[], seen: Seen): CountRow[] {
	const at = new Map(seen.map((s, i) => [s.key, i]));
	const placeOf = (r: CountRow) => at.get(fieldKey(r)) ?? seen.length;
	return rows
		.map((r) =>
			r.lotId?.startsWith(NEW)
				? { ...r, lot: seen[placeOf(r)]?.lot ?? r.lot }
				: r
		)
		.sort((a, b) => placeOf(a) - placeOf(b));
}

/// What was typed for the rows (by `rowKey`). A count replaces the whole one
/// before, so the rows counted then are needed again (`missing`): their old
/// amounts may be wrong by now and are never sent as counted now. Neither is a
/// date dropped that somebody added. `left`: what lies there by batch and was not
/// counted; it stays as it is.
export function typedRows<
	R extends RowKey & {
		counted: string | null;
		added?: boolean;
		inStock?: boolean;
	},
>(rows: R[], typed: ReadonlyMap<string, number | null>, unit?: Unit) {
	const valueOf = (r: R) => typed.get(rowKey(r)) ?? null;
	const all = rows.filter((r) => valueOf(r) !== null);
	// A row that only an earlier count found is taken back by leaving it out.
	const real = all.filter(
		(r) =>
			!(
				r.lotId &&
				!r.pile &&
				r.counted !== null &&
				!r.inStock &&
				valueOf(r) === 0
			)
	);
	const filled = real.length ? real : all;
	const missing = rows.filter(
		(r) => (r.counted !== null || r.added) && valueOf(r) === null
	);
	const amounts = filled.flatMap((r) => {
		const amount = readCount(valueOf(r), unit);
		const { expiresOn, openedOn, lotId, lot, pile } = r;
		return amount
			? [
					{
						expiresOn,
						openedOn,
						...(lotId !== undefined && { lotId, lot }),
						...(pile && { pile }),
						quantity: amount.quantity,
					},
				]
			: [];
	});
	return {
		rows: amounts,
		missing,
		left: rows.filter((r) => r.inStock && valueOf(r) === null),
		valid:
			amounts.length > 0 &&
			amounts.length === filled.length &&
			!missing.length,
	};
}

/// Whether the devices of a product are ticked one by one at a place.
export const countsDevices = (
	product: { tracking?: CopyProduct['tracking'] },
	stock: Row[],
	place: { productId: string; locationId: string },
	line?: CountLine
) =>
	product.tracking === 'serial' ||
	[...rowsAt(stock, place), ...(line?.rows ?? [])].some(
		(r) => r.lot?.kind === 'serial'
	);

export type CountDevice = Device & {
	/// Stays the same when one that only waited here gets its own id.
	key: string;
	/// Its rows here, the one it lies in now first; none for one found here.
	rows: RowKey[];
	/// What the last count said.
	found?: boolean;
};

/// The devices to tick at a place: in stock there, counted there before, and
/// `added` ones, which somebody found.
export function devicesToCount(
	stock: Row[],
	place: { productId: string; locationId: string },
	line?: CountLine,
	added: Device[] = []
): CountDevice[] {
	const devices = new Map<string, CountDevice>();
	const device = ({ id, code }: Device) => {
		const key = foldCode(code);
		const known = devices.get(key);
		const next: CountDevice = {
			...(known ?? { key, rows: [] }),
			// That of the server, once it has one.
			id: known && id.startsWith(NEW) ? known.id : id,
			code,
		};
		devices.set(key, next);
		return next;
	};
	const here = rowsAt(stock, place).flatMap((r) =>
		r.lot?.kind === 'serial' && r.lotId && Number(r.quantity) > 0
			? [{ id: r.lotId, lot: r.lot, row: r, counted: null }]
			: []
	);
	const before = (line?.rows ?? []).flatMap((r) =>
		r.lot?.kind === 'serial'
			? [{ id: r.lot.id, lot: r.lot, row: r, counted: r.counted }]
			: []
	);
	for (const d of added) device(d);
	for (const { id, lot, row, counted } of [...here, ...before]) {
		const d = device({ id, code: lot.code });
		const key: RowKey = {
			expiresOn: day(row.expiresOn),
			openedOn: day(row.openedOn),
			lotId: id,
			lot,
		};
		// Not by the id: one counted before may still have the one it waited with.
		const dates = (r: RowKey) => `${day(r.expiresOn)}|${day(r.openedOn)}`;
		if (!d.rows.some((r) => dates(r) === dates(key)))
			d.rows = [...d.rows, key];
		if (counted !== null) d.found ||= Number(counted) > 0;
	}
	return [...devices.values()].sort(byCode);
}

/// What became of ticked devices while the sheet was open: those the place has
/// no more, and those somebody has by now. Nothing of it is left out silently.
export function lostTicks(
	ticked: ReadonlyMap<string, Device>,
	devices: CountDevice[],
	holderOf: (device: Device) => string | undefined
): { moved: Device[]; issued: (Device & { name: string })[] } {
	const here = new Set(devices.map((d) => d.key));
	const moved: Device[] = [];
	const issued: (Device & { name: string })[] = [];
	for (const [key, device] of ticked) {
		const name = holderOf(device);
		if (name !== undefined) issued.push({ ...device, name });
		else if (!here.has(key)) moved.push(device);
	}
	return { moved, issued };
}

/// A scan while the devices of a product are counted. Those on the list
/// (`devices`) are known also without a copy.
export function readDevice(
	spaceId: string,
	{ id, devices }: { id: string; devices: Device[] },
	raw: string,
	source: Source
):
	| { device: Device; problem?: undefined }
	| { device?: undefined; problem: string } {
	const listed = devices.find((d) => foldCode(d.code) === foldCode(raw));
	if (listed) return { device: { id: listed.id, code: listed.code } };
	const read = readSerial(spaceId, raw, source);
	if (read.problem !== undefined) return { problem: read.problem };
	const found = findDevice(spaceId, read.code, id);
	return found
		? { device: { id: found.id, code: found.code } }
		: { problem: t('count.deviceNotKnown', { code: read.code }) };
}

/// What the ticks (by `key`) say of each row: a device is one piece, where it
/// lies now. Every one that is not ticked is said to be missing; one only found
/// here is taken back by leaving it out.
export const deviceRows = (
	devices: CountDevice[],
	ticked: ReadonlySet<string>
): (RowKey & { quantity: string })[] =>
	devices.flatMap(({ id, code, key, rows }) => {
		const quantity = ticked.has(key) ? '1' : '0';
		if (rows.length)
			return rows.map((r, i) => ({
				...r,
				lotId: id,
				quantity: i ? '0' : quantity,
			}));
		return ticked.has(key)
			? [
					{
						expiresOn: null,
						openedOn: null,
						lotId: id,
						lot: { kind: 'serial', code, expiresOn: null },
						quantity,
					},
				]
			: [];
	});

/// The goods at the place that are no devices, which are counted by amount.
export const goodsToCount = (
	stock: Row[],
	place: { productId: string; locationId: string },
	line?: CountLine,
	typed: string[] = []
) =>
	rowsToCount(stock, place, line, typed, []).filter(
		(r) => r.lot?.kind !== 'serial'
	);

/// The most rows of one count the server takes.
export const MAX_ROWS = 1000;

/// The rows of a count of devices: the ticks, and the goods without a number.
/// Null while an amount is missing or no whole number; goods nobody knows of
/// need none.
export function countOfDevices(
	devices: CountDevice[],
	ticked: ReadonlySet<string>,
	goods: CountRow[],
	typed: ReadonlyMap<string, number | null>
): (RowKey & { quantity: string })[] | null {
	const asked = goods.filter(
		(r) => !r.added || (typed.get(rowKey(r)) ?? null) !== null
	);
	const { rows } = typedRows(asked, typed);
	return rows.length === asked.length &&
		rows.every((r) => Number.isInteger(Number(r.quantity)))
		? [...deviceRows(devices, ticked), ...rows]
		: null;
}

const rowsAt = (
	stock: Row[],
	{ productId, locationId }: { productId: string; locationId: string }
) =>
	stock.filter(
		(r) => r.product.id === productId && r.location.id === locationId
	);

/// What somebody counted: all of a product at a place, or row by row.
export type Counted = {
	id: string;
	spaceId: string;
	countId: string;
	product: { id: string; name: string; baseUnit: string };
	location: { id: string; name: string };
	/// The unit of the amounts as it was shown; none is the base unit.
	unit?: Unit;
} & (
	| { quantity: string; rows?: undefined }
	| { rows: (RowKey & { quantity: string })[]; quantity?: undefined }
);

/// A row as the server takes it: by its exact key, null included, a pile by its
/// batch alone.
const rowInput = ({
	expiresOn,
	openedOn,
	lotId,
	pile,
	quantity,
}: RowKey & { quantity: string }) =>
	pile
		? { lotId, unopenedOfLot: true, quantity }
		: {
				expiresOn,
				openedOn,
				...(lotId !== undefined && { lotId }),
				quantity,
			};

/// Queues a count and sends it. What was expected is the stock at this moment
/// (`stock` with the waiting bookings): a later booking does not change it. The
/// same id again (a double tap) counts once.
export function countItem(c: Counted, stock: Row[], locale: string): void {
	const { product, location, unit } = c;
	const countedAt = new Date().toISOString();
	const base = (quantity: string) => inBase(quantity, unit?.factor);
	const byRow = new Map(c.rows?.map((r) => [rowKey(r), base(r.quantity)]));
	const byLot = c.rows?.some((r) => r.lotId !== undefined);
	const keyOf = (r: CountLine['rows'][number]) =>
		rowKey(
			byLot ? inLot(r) : { expiresOn: r.expiresOn, openedOn: r.openedOn }
		);
	const rows: CountLine['rows'] = [];
	for (const r of stockRows(
		rowsAt(stock, { productId: product.id, locationId: location.id })
	)) {
		// A pile is one row, as it is counted.
		const pile =
			byLot && inLot(r).pile && rows.find((k) => keyOf(k) === keyOf(r));
		if (pile) pile.expected = String(sum([pile.expected, r.expected]));
		else rows.push(r);
	}
	for (const r of c.rows ?? [])
		if (!rows.some((known) => keyOf(known) === rowKey(r)))
			rows.push({
				expiresOn: r.expiresOn,
				openedOn: r.openedOn,
				...(r.lot && r.lotId && { lot: { ...r.lot, id: r.lotId } }),
				expected: '0',
				counted: null,
			});
	const counted = rows.map((r) => {
		const amount = byRow.get(keyOf(r));
		return amount === undefined ? r : { ...r, counted: String(amount) };
	});
	// Rows nobody counted stay as they are.
	const expected = String(
		sum(
			counted
				.filter((r) => !c.rows || r.counted != null)
				.map((r) => r.expected)
		)
	);
	const entered =
		c.quantity ?? String(sum(c.rows.map(({ quantity }) => quantity)));
	const total = String(c.rows ? sum([...byRow.values()]) : base(c.quantity));
	enqueue({
		id: c.id,
		spaceId: c.spaceId,
		mutation: 'countLine',
		variables: {
			input: {
				id: c.id,
				countId: c.countId,
				productId: product.id,
				locationId: location.id,
				...(c.rows
					? { rows: c.rows.map(rowInput) }
					: { quantity: c.quantity }),
				...unitInput(unit),
				countedAt,
				expectedSeen: expected,
			},
		},
		label: [
			t('count.counted'),
			product.name,
			amountText(entered, unit, product.baseUnit, locale),
			location.name,
		].join(' · '),
		line: {
			id: `${c.countId}:${location.id}:${product.id}`,
			product,
			location,
			expected,
			counted: total,
			rows: counted,
			withheld: false,
			entries: [
				{
					id: c.id,
					quantity: total,
					unitName: unit?.name ?? null,
					unitQuantity: unit ? entered : null,
					countedAt,
					user: { id: getAccount()!, name: '' },
				},
			],
		},
	});
	void flush();
}

/// The place a product is counted at when it was not tapped in the list.
/// `held`: the place whose label was scanned; `last`: where something was
/// counted last; `unlisted`: picked as one that is not on the list, so only
/// places that do not list it. Undefined: the person has to choose.
export function presetPlace(
	count: ShownCount,
	productId: string,
	{
		held,
		last,
		unlisted,
	}: { held?: string; last?: string; unlisted?: boolean } = {}
): string | undefined {
	const known = count.lines
		.filter((l) => l.product.id === productId)
		.map((l) => l.location.id);
	const possible = unlisted
		? count.locationIds.filter((l) => !known.includes(l))
		: count.locationIds;
	if (held && possible.includes(held)) return held;
	if (possible.length === 1) return possible[0];
	const likely = unlisted || !known.length ? possible : known;
	// Known elsewhere than where the person counts: either can be right.
	if (last) return likely.includes(last) ? last : undefined;
	return likely.length === 1 ? likely[0] : undefined;
}

export type CountScan =
	/// `device`: one of it, by its number.
	| { kind: 'product'; product: ScanProduct; unit?: Unit; device?: Device }
	/// The label of a place of the count: what follows is counted there.
	| { kind: 'place'; place: { id: string; name: string } }
	/// Nobody knows the code yet; the product can be created.
	| {
			kind: 'new';
			code: string;
			suggestion?: { name: string; wcpdProductId: string };
	  }
	| { kind: 'notice'; notice: Notice };

const notice = (notice: Notice): CountScan => ({ kind: 'notice', notice });

/// What a scan at the shelf stands for. Never throws an API error.
export async function scanToCount(
	spaceId: string,
	space: Parameters<typeof scanNotice>[1] & { modules: string[] },
	count: Pick<CountSession, 'locationIds'>,
	content: string,
	online: boolean,
	source: Source
): Promise<CountScan> {
	const reading = readIn(spaceId, content, source);
	try {
		if (reading.kind === 'label') {
			const target = await resolveLabel(spaceId, reading.label, online);
			if (target.kind === 'product')
				return await labelProduct(spaceId, target.product.id, online);
			if (target.kind !== 'place') return notice(targetNotice(target));
			const { id, name } = target.place;
			return count.locationIds.includes(id)
				? { kind: 'place', place: { id, name } }
				: notice({ text: t('count.placeElsewhere', { place: name }) });
		}
		if (reading.kind !== 'code') return notice(readingNotice(reading));
		const found = await resolveCode(spaceId, reading.code, online);
		if (found.kind === 'product')
			return {
				kind: 'product',
				product: found.product,
				unit: unitIn(space, found),
			};
		if (found.kind === 'device')
			return {
				kind: 'product',
				product: found.product,
				device: found.device,
			};
		if (found.kind === 'offline')
			return notice({
				title: 'net.offline',
				text: t('count.codeOffline'),
			});
		const refused = scanNotice(found, space);
		if (refused)
			return notice({ title: refused.title, text: t(refused.text) });
		return {
			kind: 'new',
			code: reading.code.replace(/\s+/g, ''),
			...(found.kind === 'suggestion' && { suggestion: found.wcpd }),
		};
	} catch (error) {
		return notice({ text: errorText(error) });
	}
}

/// Loads the counts and the stock of a space again.
export const refreshCounts = (spaceId: string) =>
	Promise.all([
		// Only what is kept; the queries only run without a copy.
		syncSpace(spaceId),
		queryClient.invalidateQueries({ queryKey: countsKey(spaceId) }),
		queryClient.invalidateQueries({ queryKey: ['stock', spaceId] }),
	]);

/// Hands a count in for the check. The counts that wait go first; while one does
/// not get through, or was refused and needs a look, nothing is handed in. Null
/// when it is done, else what to say. Repeating it is harmless.
export async function handIn(
	spaceId: string,
	{ id, revision }: Pick<CountSession, 'id' | 'revision'>,
	online: boolean
): Promise<TextKey | null> {
	if (!online) return 'count.handInOffline';
	await flush();
	const { pending, failed } = queueState();
	const here = (e: QueueEntry) => countOf(e) === id && isMine(e);
	if (pending.some(here)) return 'count.handInWaiting';
	if (failed.some(here)) return 'count.handInReview';
	try {
		const { submitCount } = await gqlWithin(20_000, submitCountDocument, {
			id,
			revision,
		});
		storeStatus(spaceId, submitCount);
		return null;
	} catch (error) {
		if (!(error instanceof GqlError)) return 'count.handInNoAnswer';
		// Its state here is older than the server's.
		void refreshCounts(spaceId);
		if (error.reason === 'COUNT_CANCELLED') return 'count.cancelled';
		return error.code === 'CONFLICT' ? 'count.changed' : errorKey(error);
	}
}

/// Why the server will never take a count, and what happened to the number.
const REFUSALS = new Map<string | undefined, TextKey>([
	['COUNT_CLOSED', 'count.refused.closed'],
	['COUNT_CANCELLED', 'count.refused.cancelled'],
	['COUNT_SUBMITTED', 'count.refused.submitted'],
	['COUNT_PLACE', 'count.refused.place'],
	['COUNT_MERGED', 'count.refused.merged'],
	['PRODUCT_GONE', 'count.refused.gone'],
	['LOT_ROWS', 'count.refused.lots'],
	['LOT_DATE', 'count.refused.lots'],
	['SERIAL_COUNT', 'count.refused.serial'],
]);

export const countRefusal = (e: QueueEntry): TextKey | undefined =>
	e.line &&
	(e.lastError?.code === 'NOT_FOUND'
		? 'count.refused.notFound'
		: REFUSALS.get(e.lastError?.reason));

/// Whether sending a refused count again can help: a submitted count takes it
/// once a manager reopened it, the other refusals are final.
export const canResendCount = (e: QueueEntry): boolean =>
	!countRefusal(e) || e.lastError?.reason === 'COUNT_SUBMITTED';

const ALL = { locationId: null, search: '', expiringWithinDays: null };

/// The open counts of a space as they were loaded; `enabled`: also without a
/// copy.
export function useOpenCounts(spaceId: string, enabled = true) {
	const copy = useCopy(spaceId);
	const query = useQuery({
		queryKey: countsKey(spaceId),
		queryFn: () => fetchCounts(spaceId),
		enabled: enabled && !copy,
	});
	const loaded = copy ? copy.counts : query.data;
	const data = useMemo(
		() =>
			loaded?.filter(
				(c) => c.status === 'running' || c.status === 'submitted'
			),
		[loaded]
	);
	return {
		data,
		isError: copy
			? !copy.syncing && (copy.failed || (copy.complete && !copy.counts))
			: query.isError,
		isRefetching: query.isRefetching,
	};
}

/// The open counts of a space as shown, and the stock they were worked out with;
/// undefined until both were loaded once.
export function useCounts(spaceId: string) {
	const queue = useQueue();
	const stock = useStock(spaceId, ALL);
	const { data: counts, ...query } = useOpenCounts(spaceId);
	const rows = stock.data;
	const data = useMemo(
		() => rows && counts?.map((c) => shownCount(c, rows, queue)),
		[counts, rows, queue]
	);
	return {
		data,
		stock: rows ?? [],
		isError: !data && (query.isError || stock.isError),
		isRefetching: stock.isRefetching || query.isRefetching,
		updatedAt: stock.updatedAt,
	};
}

export const findProductsDocument = graphql(`
	query AppFindProducts($spaceId: ID!, $search: String!) {
		products(spaceId: $spaceId, search: $search, take: 20) {
			id
			name
			category
			baseUnit
			imageUrl
		}
	}
`);

/// Products of the catalog by a search, from the copy when there is one; at most
/// 20, none without a search.
export function useFoundProducts(spaceId: string, search: string) {
	const version = useCopy(spaceId)?.version;
	const local = useMemo(
		() =>
			version === undefined
				? undefined
				: search
					? copyProducts(spaceId, search, 20)
					: [],
		[version, spaceId, search]
	);
	const query = useQuery({
		queryKey: ['products', spaceId, search],
		queryFn: async () =>
			(await gql(findProductsDocument, { spaceId, search })).products,
		enabled: !local && !!search,
	});
	return local ?? query.data ?? [];
}
