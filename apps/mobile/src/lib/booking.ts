import {
	formatQuantity,
	formatUnits,
	parseQuantity,
	toBaseQuantity,
	todayIso,
	type Unit,
} from '@wirestock/client';
import { t } from '../i18n';
import { fold, type CopyLot, type CopyProduct } from './copy';
import { enqueueAll, flush, type NewEntry } from './queue';
import { expiryOf } from './stock';

type Place = { id: string; name: string };
type Product = {
	id: string;
	name: string;
	baseUnit: string;
	imageUrl?: string | null;
	/// Missing in entries of an app before 0.4.
	tracking?: CopyProduct['tracking'];
};
/// What is said of a batch or device.
export type LotName = Pick<CopyLot, 'kind' | 'code' | 'expiresOn'>;
/// A device by the id of its number.
export type Device = { id: string; code: string };
/// What a booking says of its project.
export type ProjectName = { id: string; name: string; number: string | null };

/// A row of the stock list (`AppStock`).
export type Row = {
	id: string;
	expiresOn: string | null;
	/// The day this amount was opened.
	openedOn: string | null;
	quantity: string;
	needsReview: boolean;
	updatedAt: string;
	/// The batch or device; null: of no known one.
	lotId: string | null;
	/// Of `lotId`. Its date is that of a row without one: `expiryOf`.
	lot?: LotName | null;
	product: Product;
	location: Place;
};

export type BookingKind = 'receive' | 'consume' | 'move' | 'empty' | 'open';

/// What the booking sheet hands over; `row` for the row actions.
export type Booking = {
	movementId: string;
	spaceId: string;
	type: BookingKind;
	product: Product;
	location: Place;
	toLocation?: Place;
	row?: Row;
	/// A `Decimal` string from parseQuantity, in `unit`; none for empty.
	quantity?: string;
	/// The unit as it was shown; none is the base unit.
	unit?: Unit;
	/// For open the date the opened amount gets, null when it has none.
	expiresOn?: string | null;
	/// For open the day, for what comes back from a project the one it has.
	openedOn?: string | null;
	/// Only for receive: the batch, a new or a known one.
	lotCode?: string;
	/// For consume all of this batch and nothing else, for what comes back from a
	/// project the batch it has.
	lotId?: string;
	/// What is known of that batch.
	lot?: LotName | null;
	/// For consume and move exactly these devices; the quantity is their number.
	devices?: Device[];
	/// Only for receive: a serial number for each piece.
	serials?: string[];
	/// What is taken is for it, what is received comes back from it.
	project?: ProjectName;
	/// Of what comes back: where it was taken from.
	takenFromSpaceId?: string;
};

/// What tells a product's rows at a place apart. Without `lotId` (an entry of
/// an app before 0.4) the dates decide alone.
export type RowKey = Pick<Row, 'expiresOn' | 'openedOn'> &
	Partial<Pick<Row, 'lotId' | 'lot'>>;

/// What a waiting booking does to the shown stock; the quantity is in base
/// units.
export type StockChange = Pick<
	Booking,
	| 'type'
	| 'product'
	| 'location'
	| 'toLocation'
	| 'quantity'
	| 'expiresOn'
	| 'openedOn'
	| 'lotId'
	| 'lot'
	| 'project'
> & {
	/// The movement id.
	id: string;
	stockItemId?: string;
	/// The dates and lot of that row.
	row?: RowKey;
};

/// The local date `days` after `now`, as `YYYY-MM-DD`.
export function inDays(days: number, now = new Date()): string {
	const d = new Date(now);
	d.setDate(d.getDate() + days);
	return todayIso(d);
}

/// The value of a quantity field as the API's `Decimal` string; null when
/// empty or not above 0 once rounded to the 3 decimals the API takes (a
/// stepped 0.1 + 0.2 counts, 0.0004 does not).
export function toQuantity(value: number | null): string | null {
	if (value === null) return null;
	const rounded = Math.round(value * 1000) / 1000;
	return rounded > 0 ? parseQuantity(String(rounded)) : null;
}

/// The units a quantity can be entered in next to the base unit: none without
/// the module.
export const unitsOf = (
	space: { modules: string[] } | null | undefined,
	product: { units?: Unit[] } | null | undefined
): Unit[] => (space?.modules.includes('units') ? (product?.units ?? []) : []);

/// What the server books in base units for a quantity in a unit: its factor
/// wins that the person saw.
export const inBase = (quantity: string, unitFactor?: string | null): number =>
	unitFactor ? toBaseQuantity(quantity, unitFactor) : Number(quantity);

/// The value of a quantity field in `unit`: as it is sent and in base units.
/// Null when the server would refuse it.
export function readAmount(value: number | null, unit?: Unit) {
	const quantity = toQuantity(value);
	if (!quantity) return null;
	const base = inBase(quantity, unit?.factor);
	return base > 0 && base < 1e15 ? { quantity, base } : null;
}

/// The unit of a `BookingInput` or a receipt: with the factor that was shown.
export const unitInput = (unit?: Unit) =>
	unit && { unitId: unit.id, unitFactor: unit.factor };

/// Today in the space's time zone, else the phone's: the latest day the
/// server takes as the day of opening.
export function todayIn(timeZone?: string, now = new Date()): string {
	const [month, date, year] = new Intl.DateTimeFormat('en-US', {
		timeZone,
		year: 'numeric',
		month: '2-digit',
		day: '2-digit',
	})
		.format(now)
		.split('/');
	return `${year}-${month}-${date}`;
}

/// The best-before date an opened amount gets: the earlier of the row's and
/// the day of opening plus the days it keeps; without days the row's.
export function openedUntil(
	rowDate: string | null,
	openedOn: string,
	days: number | null
): string | null {
	if (days === null) return day(rowDate);
	const until = new Date(openedOn);
	until.setUTCDate(until.getUTCDate() + days);
	const date = until.toISOString().slice(0, 10);
	return rowDate && day(rowDate)! < date ? day(rowDate) : date;
}

/// The `BookingInput`; `occurredAt` is when the person confirmed, also offline.
export function bookingInput(b: Booking, occurredAt: string) {
	return {
		movementId: b.movementId,
		spaceId: b.spaceId,
		type: b.type,
		productId: b.product.id,
		locationId: b.location.id,
		...(b.toLocation && { toLocationId: b.toLocation.id }),
		// Exactly this row, not every row of the product there.
		...(b.row && { stockItemId: b.row.id }),
		...(b.quantity && { quantity: b.quantity }),
		...unitInput(b.unit),
		// Null keeps the row's date; without it the server would compute one.
		...(b.type === 'open'
			? { openedOn: b.openedOn, expiresOn: b.expiresOn ?? null }
			: {
					...(b.expiresOn && { expiresOn: b.expiresOn }),
					...(b.openedOn && { openedOn: b.openedOn }),
				}),
		...(b.lotCode && { lotCode: b.lotCode }),
		...(b.lotId && { lotId: b.lotId }),
		...(b.devices && { lotIds: b.devices.map((d) => d.id) }),
		...(b.serials?.length && { lotCodes: b.serials }),
		...(b.project && { projectId: b.project.id }),
		...(b.takenFromSpaceId && { takenFromSpaceId: b.takenFromSpaceId }),
		occurredAt,
	};
}

const day = (date?: string | null) => date?.slice(0, 10) ?? null;
// Thousandths as whole numbers, so no float error shows.
const milli = (quantity: string) => Math.round(Number(quantity) * 1000);
const plus = (quantity: string, delta: number) =>
	String((milli(quantity) + delta) / 1000);

/// Whether a row is the one of the product at `location` with that key.
const isRow =
	(b: StockChange, location: Place, { expiresOn, openedOn, lotId }: RowKey) =>
	(r: Row) =>
		r.product.id === b.product.id &&
		r.location.id === location.id &&
		day(r.expiresOn) === day(expiresOn) &&
		day(r.openedOn) === day(openedOn) &&
		(lotId === undefined || r.lotId === lotId);

/// Adds `delta` thousandths to the row of the product at `location` with that
/// key, or a new row (its id is a placeholder until the booking was sent).
function into(
	rows: Row[],
	b: StockChange,
	location: Place,
	{ expiresOn, openedOn, lotId, lot }: RowKey,
	delta: number
): Row[] {
	const match = isRow(b, location, { expiresOn, openedOn, lotId });
	if (rows.some(match))
		return rows.map((r) =>
			match(r) ? { ...r, quantity: plus(r.quantity, delta) } : r
		);
	return [
		...rows,
		{
			// One booking may make several rows, with different dates or lots.
			id: `pending-${b.id}-${day(expiresOn)}-${day(openedOn)}-${lotId}`,
			expiresOn,
			openedOn,
			quantity: plus('0', delta),
			needsReview: false,
			updatedAt: new Date().toISOString(),
			lotId: lotId ?? null,
			lot,
			product: b.product,
			location,
		},
	];
}

/// The stock list as it is after the bookings, before the server answered. A
/// row at zero stays until all are applied, as a later one may add to it; the
/// server does not list it.
export const applyBookings = (rows: Row[], changes: StockChange[]): Row[] =>
	changes.reduce(booked, rows).filter((r) => milli(r.quantity) !== 0);

/// The rows in the order of the server's list: by name and dates, without one
/// last.
export function inOrder(rows: Row[]): Row[] {
	const names = new Map<string, string>();
	for (const { product } of rows)
		if (!names.has(product.id)) names.set(product.id, fold(product.name));
	const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
	return [...rows].sort(
		(x, y) =>
			compare(names.get(x.product.id)!, names.get(y.product.id)!) ||
			compare(x.product.id, y.product.id) ||
			compare(day(expiryOf(x)) ?? '9999', day(expiryOf(y)) ?? '9999') ||
			compare(day(x.openedOn) ?? '9999', day(y.openedOn) ?? '9999') ||
			compare(x.id, y.id)
	);
}

const isDevice = (r: Row) => r.lot?.kind === 'serial';

/// Opened ones first, then the earliest date (`fefo` in StockService.ts).
export const inTakingOrder = (rows: Row[]): Row[] =>
	[...rows].sort(
		(x, y) =>
			Number(!x.openedOn) - Number(!y.openedOn) ||
			// No date comes last.
			(day(expiryOf(x)) ?? '9999').localeCompare(
				day(expiryOf(y)) ?? '9999'
			) ||
			(x.openedOn ?? '').localeCompare(y.openedOn ?? '')
	);

/// The rows a booking takes from, in the server's order (`bookIn` and `fefo`
/// in StockService.ts): the named one, and the opened ones after it when an
/// unopened one holds too little. Without a name all of the product there,
/// opened ones first, then the earliest date.
function sources(rows: Row[], b: StockChange): Row[] {
	const here = inTakingOrder(
		rows.filter(
			(r) =>
				r.product.id === b.product.id &&
				r.location.id === b.location.id &&
				// Before sorting: there may be thousands of devices.
				(b.stockItemId || !b.lotId || r.lotId === b.lotId)
		)
	);
	if (!b.stockItemId)
		return here.filter(
			(r) => !b.expiresOn || day(expiryOf(r)) === day(b.expiresOn)
		);
	// A row that was used up is not listed, one booked in since is the same.
	const named =
		rows.find((r) => r.id === b.stockItemId) ??
		(b.row && rows.find(isRow(b, b.location, b.row)));
	if (!named) return [];
	const more = b.type === 'consume' || b.type === 'move';
	return more && !named.openedOn
		? [named, ...here.filter((r) => r.openedOn && r.lotId === named.lotId)]
		: [named];
}

/// The stock with the row a booking names: the server still has a used up one,
/// and takes it below zero.
const withNamed = (rows: Row[], b: StockChange) =>
	b.row && !rows.some((r) => r.id === b.stockItemId)
		? into(rows, b, b.location, b.row, 0)
		: rows;

/// What is taken from which row, in thousandths; `rows` may have one more, for
/// what nobody can say a number of.
function split(listed: Row[], b: StockChange) {
	let rows = withNamed(listed, b);
	const from = sources(rows, b);
	const parts = new Map<Row, number>();
	let rest = milli(b.quantity ?? '0');
	if (!from.length) return { rows, parts, missing: rest };
	for (const row of from) {
		const most = Math.min(rest, Math.max(milli(row.quantity), 0));
		// Devices only whole.
		const take = isDevice(row) ? most - (most % 1000) : most;
		if (take) parts.set(row, take);
		rest -= take;
	}
	// More than there is: the named row, else the last one, goes negative.
	let short = b.stockItemId ? from[0]! : from.at(-1)!;
	// No device is there less than not at all: nobody said which one is missing,
	// so it is taken from the goods without a number, as on the server.
	if (rest && isDevice(short)) {
		const [unnamed] = rows
			.filter(
				(r) =>
					r.product.id === b.product.id &&
					r.location.id === b.location.id &&
					!r.lotId &&
					!r.openedOn
			)
			.sort((x, y) =>
				(x.expiresOn ?? '').localeCompare(y.expiresOn ?? '')
			);
		if (!unnamed) {
			const key = { expiresOn: b.expiresOn ?? null, openedOn: null };
			rows = into(rows, b, b.location, { ...key, lotId: null }, 0);
		}
		short = unnamed ?? rows.at(-1)!;
	}
	if (rest) parts.set(short, (parts.get(short) ?? 0) + rest);
	return { rows, parts, missing: rest };
}

/// What a withdrawal would take from which row of the shown stock, in the order
/// of the server, and how much is not there. What is booked is the server's to
/// say: its stock may be newer.
export function forecast(rows: Row[], b: StockChange) {
	const { parts, missing } = split(rows, b);
	return {
		parts: [...parts].map(([row, take]) => ({
			row,
			quantity: take / 1000,
			left: (milli(row.quantity) - take) / 1000,
		})),
		missing: missing / 1000,
	};
}

function booked(listed: Row[], b: StockChange): Row[] {
	const named = withNamed(listed, b);
	const q = milli(b.quantity ?? '0');
	if (b.type === 'receive')
		return into(
			named,
			b,
			b.location,
			{
				// What comes back lies as it was taken, a receipt has the date of
				// its batch.
				expiresOn:
					b.expiresOn ??
					(b.project ? null : (b.lot?.expiresOn ?? null)),
				openedOn: b.openedOn ?? null,
				lotId: b.lotId ?? null,
				lot: b.lot,
			},
			q
		);
	const from = sources(named, b);
	const [first] = from;
	if (!first) return named;
	if (b.type === 'empty')
		return named.map((r) =>
			from.includes(r) ? { ...r, quantity: '0', needsReview: false } : r
		);
	// The server refuses these.
	if (b.type === 'open' && (first.openedOn || q > milli(first.quantity)))
		return named;
	const { rows, parts } = split(named, b);
	const taken = rows.map((r) => {
		const take = parts.get(r);
		if (!take) return r;
		const quantity = plus(r.quantity, -take);
		return {
			...r,
			quantity,
			needsReview: r.needsReview || Number(quantity) < 0,
		};
	});
	if (b.type === 'open') {
		const { lotId, lot } = first;
		const expiresOn = expiryOf(first);
		const until = b.expiresOn;
		const keeps = !until || (expiresOn && day(expiresOn)! < day(until)!);
		return into(
			taken,
			b,
			b.location,
			{
				expiresOn: keeps ? expiresOn : until,
				openedOn: b.openedOn ?? null,
				lotId,
				lot,
			},
			q
		);
	}
	const { toLocation } = b;
	return b.type === 'move' && toLocation
		? [...parts].reduce(
				(all, [row, take]) => into(all, b, toLocation, row, take),
				taken
			)
		: taken;
}

/// "3 l", in a unit "2 Karton (24 Stück)"; the quantity is one in the unit.
export function amountText(
	quantity: string,
	unit: Pick<Unit, 'name' | 'factor'> | undefined,
	baseUnit: string,
	locale: string
): string {
	const base = formatQuantity(
		inBase(quantity, unit?.factor),
		baseUnit,
		locale
	);
	return unit
		? `${formatUnits(Number(quantity), unit.name, locale)} (${base})`
		: base;
}

function entryOf(b: Booking, occurredAt: string, locale: string): NewEntry {
	const amount =
		b.quantity &&
		amountText(b.quantity, b.unit, b.product.baseUnit, locale);
	return {
		id: b.movementId,
		spaceId: b.spaceId,
		mutation: 'book',
		variables: { input: bookingInput(b, occurredAt) },
		names: {
			product: b.product,
			location: b.location,
			toLocation: b.toLocation,
			...(b.lot && { lot: b.lot }),
			...(b.devices && { devices: b.devices }),
			...(b.project && { project: b.project }),
			...(b.row && {
				row: {
					expiresOn: b.row.expiresOn,
					openedOn: b.row.openedOn,
					lotId: b.row.lotId,
					lot: b.row.lot,
				},
			}),
		},
		label: [t(`booking.${b.type}`), b.product.name, amount]
			.filter(Boolean)
			.join(' · '),
	};
}

/// Queues the bookings, all or none, and sends them; the shown stock has them at
/// once (`stockOf`). A second submit of the same ones changes nothing; one that
/// may have been sent already needs its `occurredAt` again.
export function bookAll(
	bookings: Booking[],
	locale: string,
	occurredAt = new Date().toISOString()
): void {
	enqueueAll(bookings.map((b) => entryOf(b, occurredAt, locale)));
	void flush();
}

export const book = (b: Booking, locale: string): void => bookAll([b], locale);
