import { afterEach, expect, it, vi } from 'vitest';
import { setAccount, setToken } from './auth';
import {
	applyBooking as apply,
	book,
	bookingInput,
	inDays,
	toQuantity,
	type Booking,
	type Row,
} from './booking';
import { setServerUrl } from './config';
import { queueState } from './queue';

const milk = { id: 'p1', name: 'Milk', baseUnit: 'l' };
const fridge = { id: 'l1', name: 'Fridge' };
const cellar = { id: 'l2', name: 'Cellar' };
const row = {
	id: 'r1',
	expiresOn: '2026-12-30',
	openedOn: null,
	quantity: '2',
	needsReview: false,
	updatedAt: '2026-12-01T00:00:00Z',
	product: milk,
	location: fridge,
};
const base = {
	movementId: 'm1',
	spaceId: 's1',
	product: milk,
} as const;

/// As the queue hands a booking to the overlay.
const applyBooking = (rows: Row[], { movementId, row, ...b }: Booking): Row[] =>
	apply(rows, { ...b, id: movementId, stockItemId: row?.id });

afterEach(() => {
	vi.clearAllTimers();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

it('receive adds to the row of the same place and date, else a new row', () => {
	const same: Booking = {
		...base,
		type: 'receive',
		location: fridge,
		quantity: '1.5',
		expiresOn: '2026-12-30',
	};
	expect(applyBooking([row], same)).toMatchObject([{ quantity: '3.5' }]);
	const other = applyBooking([row], { ...same, expiresOn: null });
	expect(other).toHaveLength(2);
	expect(other[1]).toMatchObject({
		quantity: '1.5',
		expiresOn: null,
		location: fridge,
	});
});

it('a receipt that brings a negative row to zero hides it', () => {
	const receive: Booking = {
		...base,
		type: 'receive',
		location: fridge,
		quantity: '2',
		expiresOn: '2026-12-30',
	};
	expect(applyBooking([{ ...row, quantity: '-2' }], receive)).toEqual([]);
});

it('consume takes from the row and may go negative', () => {
	const consume: Booking = {
		...base,
		type: 'consume',
		location: fridge,
		row,
		quantity: '0.5',
	};
	expect(applyBooking([row], consume)).toMatchObject([{ quantity: '1.5' }]);
	expect(applyBooking([row], { ...consume, quantity: '3' })).toMatchObject([
		{ quantity: '-1', needsReview: true },
	]);
	// A row already marked for review stays marked.
	expect(
		applyBooking([{ ...row, needsReview: true }], consume)
	).toMatchObject([{ quantity: '1.5', needsReview: true }]);
	// Exactly zero: the server lists it no more.
	expect(applyBooking([row], { ...consume, quantity: '2' })).toEqual([]);
});

it('empty removes the row, move shifts the quantity', () => {
	expect(
		applyBooking([row], { ...base, type: 'empty', location: fridge, row })
	).toEqual([]);
	const moved = applyBooking([row], {
		...base,
		type: 'move',
		location: fridge,
		toLocation: cellar,
		row,
		quantity: '1',
	});
	expect(moved).toMatchObject([
		{ id: 'r1', quantity: '1' },
		{ quantity: '1', location: cellar, expiresOn: '2026-12-30' },
	]);
});

it('builds the server input with the row and the time of the booking', () => {
	expect(
		bookingInput(
			{
				...base,
				type: 'move',
				location: fridge,
				toLocation: cellar,
				row,
				quantity: '1',
			},
			'2026-12-22T10:00:00.000Z'
		)
	).toEqual({
		movementId: 'm1',
		spaceId: 's1',
		type: 'move',
		productId: 'p1',
		locationId: 'l1',
		toLocationId: 'l2',
		stockItemId: 'r1',
		quantity: '1',
		occurredAt: '2026-12-22T10:00:00.000Z',
	});
});

it('an opened row stays apart, amounts do not drift', () => {
	const opened = { ...row, id: 'r2', openedOn: '2026-12-20' };
	const receive: Booking = {
		...base,
		type: 'receive',
		location: fridge,
		quantity: '0.2',
		expiresOn: '2026-12-30',
	};
	expect(
		applyBooking([opened, { ...row, quantity: '0.1' }], receive)
	).toMatchObject([
		{ id: 'r2', quantity: '2' },
		{ id: 'r1', quantity: '0.3' },
	]);
	const moved = applyBooking([opened], {
		...base,
		type: 'move',
		location: fridge,
		toLocation: cellar,
		row: opened,
		quantity: '1',
	});
	expect(moved[1]).toMatchObject({
		location: cellar,
		openedOn: '2026-12-20',
	});
	// The row is gone on the server: nothing is made up.
	expect(
		applyBooking([], {
			...base,
			type: 'move',
			location: fridge,
			toLocation: cellar,
			row,
			quantity: '1',
		})
	).toEqual([]);
});

it('the same booking twice is queued once, with the moment of confirming', async () => {
	vi.useFakeTimers({ now: new Date('2026-12-22T10:00:00Z') });
	vi.stubGlobal(
		'fetch',
		vi.fn(async () => {
			throw new TypeError('Network request failed');
		})
	);
	setServerUrl('https://stock.example.com');
	await setToken('t');
	setAccount('a');
	const consume: Booking = {
		...base,
		type: 'consume',
		location: fridge,
		row,
		quantity: '1',
	};

	book(consume, 'de');
	vi.setSystemTime(new Date('2026-12-22T10:00:05Z'));
	book(consume, 'de');
	const { pending } = queueState();
	expect(pending).toHaveLength(1);
	expect(pending[0]!.variables).toMatchObject({
		input: { movementId: 'm1', occurredAt: '2026-12-22T10:00:00.000Z' },
	});
});

it('the suggested best-before date counts local days, across months', () => {
	expect(inDays(14, new Date(2026, 11, 23, 23, 30))).toBe('2027-01-06');
	expect(inDays(0, new Date(2026, 1, 28))).toBe('2026-02-28');
});

it('a quantity field value becomes the decimal string, above 0 only', () => {
	expect(toQuantity(2)).toBe('2');
	expect(toQuantity(0.1 + 0.2)).toBe('0.3');
	expect(toQuantity(1.2345)).toBe('1.235');
	expect(toQuantity(0)).toBeNull();
	expect(toQuantity(0.0004)).toBeNull();
	expect(toQuantity(0.0005)).toBe('0.001');
	expect(toQuantity(-1)).toBeNull();
	expect(toQuantity(null)).toBeNull();
	expect(toQuantity(Number.NaN)).toBeNull();
	expect(toQuantity(1e21)).toBeNull();
});
