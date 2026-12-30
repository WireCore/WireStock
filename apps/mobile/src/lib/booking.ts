import { formatQuantity, parseQuantity, todayIso } from '@wirestock/client';
import { t } from '../i18n';
import { enqueue, flush } from './queue';

type Place = { id: string; name: string };
type Product = {
	id: string;
	name: string;
	baseUnit: string;
	imageUrl?: string | null;
};

/// A row of the stock list (`AppStock`).
export type Row = {
	id: string;
	expiresOn: string | null;
	/// The day this amount was opened.
	openedOn: string | null;
	quantity: string;
	needsReview: boolean;
	updatedAt: string;
	product: Product;
	location: Place;
};

export type BookingKind = 'receive' | 'consume' | 'move' | 'empty';

/// What the booking sheet hands over; `row` for the row actions.
export type Booking = {
	movementId: string;
	spaceId: string;
	type: BookingKind;
	product: Product;
	location: Place;
	toLocation?: Place;
	row?: Row;
	/// A `Decimal` string from parseQuantity; none for empty.
	quantity?: string;
	expiresOn?: string | null;
};

/// What a waiting booking does to the shown stock.
export type StockChange = Pick<
	Booking,
	'type' | 'product' | 'location' | 'toLocation' | 'quantity' | 'expiresOn'
> & {
	/// The movement id.
	id: string;
	stockItemId?: string;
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
		...(b.expiresOn && { expiresOn: b.expiresOn }),
		occurredAt,
	};
}

const day = (date?: string | null) => date?.slice(0, 10) ?? null;
/// `a` + `b` in whole thousandths, so no float error shows.
const plus = (a: string, b: string, sign = 1) =>
	String(
		(Math.round(Number(a) * 1000) + sign * Math.round(Number(b) * 1000)) /
			1000
	);

/// Adds `quantity` to the row of the product at `location` with those dates, or
/// a new row (its id is a placeholder until the booking was sent).
function into(
	rows: Row[],
	b: StockChange,
	location: Place,
	{ expiresOn, openedOn }: Pick<Row, 'expiresOn' | 'openedOn'>,
	quantity: string
): Row[] {
	const match = (r: Row) =>
		r.product.id === b.product.id &&
		r.location.id === location.id &&
		day(r.expiresOn) === day(expiresOn) &&
		day(r.openedOn) === day(openedOn);
	if (rows.some(match))
		return rows.map((r) =>
			match(r) ? { ...r, quantity: plus(r.quantity, quantity) } : r
		);
	return [
		...rows,
		{
			id: `pending-${b.id}`,
			expiresOn,
			openedOn,
			quantity,
			needsReview: false,
			updatedAt: new Date().toISOString(),
			product: b.product,
			location,
		},
	];
}

/// The stock list as it is after the booking, before the server answered. The
/// server does not list rows at exactly zero.
export const applyBooking = (rows: Row[], b: StockChange): Row[] =>
	booked(rows, b).filter((r) => Number(r.quantity) !== 0);

function booked(rows: Row[], b: StockChange): Row[] {
	const q = b.quantity ?? '0';
	if (b.type === 'receive')
		return into(
			rows,
			b,
			b.location,
			{ expiresOn: b.expiresOn ?? null, openedOn: null },
			q
		);
	const from = rows.find((r) => r.id === b.stockItemId);
	// shortcut: a row that others used up, or that a merge joined with another,
	// shows no change until the booking was sent; map it when people miss it.
	if (!from) return rows;
	const taken = rows
		.map((r) => {
			if (r !== from) return r;
			if (b.type === 'empty') return null;
			const quantity = plus(r.quantity, q, -1);
			return {
				...r,
				quantity,
				needsReview: r.needsReview || Number(quantity) < 0,
			};
		})
		.filter((r) => r !== null);
	return b.type === 'move' && b.toLocation
		? into(taken, b, b.toLocation, from, q)
		: taken;
}

/// Queues the booking and sends it; the shown stock has it at once (`stockOf`).
export function book(b: Booking, locale: string): void {
	const amount = b.quantity
		? formatQuantity(Number(b.quantity), b.product.baseUnit, locale)
		: '';
	// A second submit of the same booking changes nothing.
	enqueue({
		id: b.movementId,
		spaceId: b.spaceId,
		mutation: 'book',
		variables: { input: bookingInput(b, new Date().toISOString()) },
		names: {
			product: b.product,
			location: b.location,
			toLocation: b.toLocation,
		},
		label: [t(`booking.${b.type}`), b.product.name, amount]
			.filter(Boolean)
			.join(' · '),
	});
	void flush();
}
