import { formatQuantity, parseQuantity, todayIso } from '@wirestock/client';
import { t } from '../i18n';
import { queryClient } from './queryClient';
import { enqueue, flush } from './queue';

type Place = { id: string; name: string };
type Product = { id: string; name: string; baseUnit: string };

/// A row of the stock list (`AppStock`).
export type Row = {
	id: string;
	expiresOn?: string | null;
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
	/// When the sheet opened; with the id it makes the payload of one booking.
	occurredAt: string;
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

/// The `BookingInput`; `occurredAt` is when the person booked, also offline.
export function bookingInput(b: Booking) {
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
		occurredAt: b.occurredAt,
	};
}

const day = (date?: string | null) => date?.slice(0, 10) ?? null;
// Display only until the server's numbers arrive.
const plus = (a: string, b: number) =>
	String(Math.round((Number(a) + b) * 1e6) / 1e6);

/// Adds `quantity` to the row of the product at `location` with that date, or
/// a new row (its id is a placeholder until the stock is loaded again).
function into(
	rows: Row[],
	b: Booking,
	location: Place,
	expiresOn: string | null,
	quantity: number
): Row[] {
	const match = (r: Row) =>
		r.product.id === b.product.id &&
		r.location.id === location.id &&
		day(r.expiresOn) === day(expiresOn);
	if (rows.some(match))
		return rows.map((r) =>
			match(r) ? { ...r, quantity: plus(r.quantity, quantity) } : r
		);
	return [
		...rows,
		{
			id: `pending-${b.movementId}`,
			expiresOn,
			quantity: String(quantity),
			needsReview: false,
			updatedAt: new Date().toISOString(),
			product: b.product,
			location,
		},
	];
}

/// The stock list as it is after the booking, before the server answered.
export function applyBooking(rows: Row[], b: Booking): Row[] {
	const q = Number(b.quantity ?? 0);
	if (b.type === 'receive')
		return into(rows, b, b.location, b.expiresOn ?? null, q);
	const taken = rows
		.map((r) => {
			if (r.id !== b.row?.id) return r;
			if (b.type === 'empty') return null;
			const quantity = plus(r.quantity, -q);
			return {
				...r,
				quantity,
				needsReview: r.needsReview || Number(quantity) < 0,
			};
		})
		// The server does not list rows at exactly zero.
		.filter((r): r is Row => r !== null && Number(r.quantity) !== 0);
	return b.type === 'move' && b.toLocation
		? into(taken, b, b.toLocation, b.row?.expiresOn ?? null, q)
		: taken;
}

/// Queues the booking, shows it in the cached stock at once and sends it.
export function book(b: Booking, locale: string): void {
	const amount = b.quantity
		? formatQuantity(Number(b.quantity), b.product.baseUnit, locale)
		: '';
	const added = enqueue({
		id: b.movementId,
		spaceId: b.spaceId,
		mutation: 'book',
		variables: { input: bookingInput(b) },
		label: [t(`booking.${b.type}`), b.product.name, amount]
			.filter(Boolean)
			.join(' · '),
	});
	// A second submit of the same booking: already queued and shown.
	if (!added) return;
	// shortcut: also filtered lists get the change, refetch corrects them.
	queryClient.setQueriesData<Row[]>(
		{ queryKey: ['stock', b.spaceId] },
		(rows) => rows && applyBooking(rows, b)
	);
	void flush();
}
