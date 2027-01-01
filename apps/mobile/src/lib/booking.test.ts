import { afterEach, expect, it, vi } from 'vitest';
import { setAccount, setToken } from './auth';
import {
	applyBookings,
	book,
	bookingInput,
	inDays,
	inOrder,
	openedUntil,
	readAmount,
	todayIn,
	toQuantity,
	type Booking,
	type Row,
	type StockChange,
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
	lotId: null,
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
	applyBookings(rows, [{ ...b, id: movementId, stockItemId: row?.id }]);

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

it('rows of batches stay apart, and what is moved or opened stays in its batch', () => {
	const batch: Row = { ...row, id: 'r2', lotId: 'b1' };
	const rows = [batch, row];
	// What comes without a batch is of none.
	expect(
		applyBooking(rows, {
			...base,
			type: 'receive',
			location: fridge,
			quantity: '1',
			expiresOn: '2026-12-30',
		}).map((r) => r.quantity)
	).toEqual(['2', '3']);
	const moved = applyBooking(rows, {
		...base,
		type: 'move',
		location: fridge,
		toLocation: cellar,
		row: batch,
		quantity: '1',
	});
	expect(moved.map((r) => [r.location.id, r.lotId, r.quantity])).toEqual([
		['l1', 'b1', '1'],
		['l1', null, '2'],
		['l2', 'b1', '1'],
	]);
	const opened = applyBooking(rows, {
		...base,
		type: 'open',
		location: fridge,
		row: batch,
		quantity: '1',
		openedOn: '2026-12-20',
		expiresOn: null,
	});
	expect(opened.at(-1)).toMatchObject({
		openedOn: '2026-12-20',
		lotId: 'b1',
	});
	// Two new rows with the same dates are two rows.
	const both = applyBookings(rows, [
		{
			...base,
			id: 'm1',
			type: 'move',
			location: fridge,
			toLocation: cellar,
			stockItemId: 'r1',
			quantity: '1',
		},
		{
			...base,
			id: 'm1',
			type: 'move',
			location: fridge,
			toLocation: cellar,
			stockItemId: 'r2',
			quantity: '1',
		},
	]);
	expect(new Set(both.map((r) => r.id)).size).toBe(4);
});

it('a row without a date has the one of its batch, for the order and what is taken', () => {
	const batch = (id: string, expiresOn: string | null): Row => ({
		...row,
		id,
		expiresOn: null,
		lotId: id,
		lot: { kind: 'batch', code: id, expiresOn },
	});
	const late = { ...row, expiresOn: '2031-06-01' };
	const rows = [batch('none', null), late, batch('early', '2031-01-01')];
	expect(inOrder(rows).map((r) => r.id)).toEqual(['early', 'r1', 'none']);
	const take: StockChange = {
		...base,
		id: 'm1',
		type: 'consume',
		location: fridge,
		quantity: '3',
	};
	expect(applyBookings(rows, [take]).map((r) => [r.id, r.quantity])).toEqual([
		['none', '2'],
		['r1', '1'],
	]);
	// A named date is also that of the batch.
	expect(
		applyBookings(rows, [
			{ ...take, quantity: '1', expiresOn: '2031-01-01' },
		]).map((r) => r.quantity)
	).toEqual(['2', '2', '1']);
	// An opened amount keeps the date of the batch when that is earlier.
	const open = (expiresOn: string | null) =>
		applyBookings(rows, [
			{
				...take,
				type: 'open',
				stockItemId: 'early',
				quantity: '1',
				openedOn: '2030-12-20',
				expiresOn,
			},
		]).at(-1)!;
	expect(open(null).expiresOn).toBe('2031-01-01');
	expect(open('2031-03-01').expiresOn).toBe('2031-01-01');
	expect(open('2030-12-27').expiresOn).toBe('2030-12-27');
	// What is moved keeps the date of its batch, and the key of its row.
	const moved = applyBookings(rows, [
		{
			...take,
			type: 'move',
			stockItemId: 'early',
			toLocation: cellar,
			quantity: '1',
		},
	]).at(-1)!;
	expect(moved).toMatchObject({
		expiresOn: null,
		lotId: 'early',
		lot: { expiresOn: '2031-01-01' },
	});
});

it('no device is there less than not at all: what is missing is of no number', () => {
	const device = (id: string): Row => ({
		...row,
		id,
		expiresOn: null,
		quantity: '1',
		lotId: id,
		lot: { kind: 'serial', code: 'd', expiresOn: null },
	});
	const consume: StockChange = {
		...base,
		id: 'm1',
		type: 'consume',
		location: fridge,
		stockItemId: 'd1',
		quantity: '3',
	};
	const after = applyBookings([device('d1'), device('d2')], [consume]);
	expect(after.map((r) => [r.lotId, r.quantity, r.needsReview])).toEqual([
		['d2', '1', false],
		[null, '-2', true],
	]);
	// The row without a number takes it, the one without a date first.
	const none = { ...row, id: 'none', expiresOn: null, quantity: '1' };
	expect(
		applyBookings([device('d1'), row, none], [consume]).map((r) => [
			r.id,
			r.quantity,
		])
	).toEqual([
		['r1', '2'],
		['none', '-1'],
	]);
	// All of a place: every device there, then the same.
	expect(
		applyBookings(
			[device('d1'), device('d2')],
			[{ ...consume, stockItemId: undefined }]
		).map((r) => [r.lotId, r.quantity])
	).toEqual([[null, '-1']]);
	// Moved: the missing one arrives without a number.
	expect(
		applyBookings(
			[device('d1')],
			[{ ...consume, type: 'move', toLocation: cellar, quantity: '2' }]
		).map((r) => [r.location.id, r.lotId, r.quantity])
	).toEqual([
		['l1', null, '-1'],
		['l2', 'd1', '1'],
		['l2', null, '1'],
	]);
	// Gone meanwhile, but the booking knows that it was a device.
	expect(
		applyBookings(
			[],
			[
				{
					...consume,
					quantity: '1',
					row: {
						expiresOn: null,
						openedOn: null,
						lotId: 'd1',
						lot: { kind: 'serial', code: 'd', expiresOn: null },
					},
				},
			]
		).map((r) => [r.lotId, r.quantity])
	).toEqual([[null, '-1']]);
});

it('a used up row is found again by its batch, one of 0.3.0 by its dates', () => {
	const batch: Row = { ...row, id: 'r9', lotId: 'b1' };
	const consume = (lot: { lotId?: string | null }): StockChange => ({
		...base,
		id: 'm1',
		type: 'consume',
		location: fridge,
		stockItemId: 'gone',
		row: { expiresOn: '2026-12-30', openedOn: null, ...lot },
		quantity: '1',
	});
	expect(applyBookings([batch, row], [consume({ lotId: null })])).toEqual([
		batch,
		expect.objectContaining({ id: 'r1', quantity: '1' }),
	]);
	expect(applyBookings([batch], [consume({})])).toEqual([
		expect.objectContaining({ id: 'r9', quantity: '1' }),
	]);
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

/// An unopened and an opened pack of the same product and place.
const closed: Row = { ...row, quantity: '1' };
const opened: Row = {
	...row,
	id: 'r2',
	expiresOn: '2026-12-24',
	openedOn: '2026-12-21',
	quantity: '1',
};
const shown = (rows: Row[]) =>
	rows.map((r) => [r.location.id, r.openedOn, r.expiresOn, r.quantity]);
const consume = (quantity: string, from?: Row): Booking => ({
	...base,
	type: 'consume',
	location: fridge,
	row: from,
	quantity,
});

it('what an unopened row lacks comes from the opened ones', () => {
	expect(applyBooking([closed, opened], consume('2', closed))).toEqual([]);
	expect(
		shown(applyBooking([closed, opened], consume('1.5', closed)))
	).toEqual([['l1', '2026-12-21', '2026-12-24', '0.5']]);
	// More than both hold: the named row goes negative.
	expect(applyBooking([closed, opened], consume('3', closed))).toMatchObject([
		{ id: 'r1', quantity: '-1', needsReview: true },
	]);
	// Enough there, or an opened row named: only that one.
	expect(shown(applyBooking([closed, opened], consume('1', closed)))).toEqual(
		[['l1', '2026-12-21', '2026-12-24', '1']]
	);
	expect(applyBooking([closed, opened], consume('2', opened))).toMatchObject([
		{ id: 'r1', quantity: '1' },
		{ id: 'r2', quantity: '-1' },
	]);
	// An opened pack at another place stays out.
	const away = { ...opened, location: cellar };
	expect(applyBooking([closed, away], consume('2', closed))).toMatchObject([
		{ id: 'r1', quantity: '-1' },
		{ id: 'r2', quantity: '1' },
	]);
});

it('opened packs go by their date, earliest first', () => {
	const later = { ...opened, id: 'r3', expiresOn: '2026-12-27' };
	const never = { ...opened, id: 'r4', expiresOn: null };
	expect(
		applyBooking([never, later, closed, opened], consume('3', closed)).map(
			(r) => r.id
		)
	).toEqual(['r4']);
});

it('without a row opened ones go first, then the earliest date', () => {
	const old = { ...closed, id: 'r5', expiresOn: '2026-12-22' };
	const rows = [closed, old, opened];
	expect(applyBooking(rows, consume('1'))).toMatchObject([
		{ id: 'r1' },
		{ id: 'r5' },
	]);
	expect(applyBooking(rows, consume('2'))).toMatchObject([{ id: 'r1' }]);
});

it('a move takes the opened part along with its dates', () => {
	const moved = applyBooking([closed, opened], {
		...consume('2', closed),
		type: 'move',
		toLocation: cellar,
	});
	expect(shown(moved)).toEqual([
		['l2', null, '2026-12-30', '1'],
		['l2', '2026-12-21', '2026-12-24', '1'],
	]);
	// Lists need an id per row.
	expect(new Set(moved.map((r) => r.id)).size).toBe(2);
});

const open = (more: Partial<Booking> = {}): Booking => ({
	...base,
	type: 'open',
	location: fridge,
	row,
	quantity: '1',
	openedOn: '2026-12-22',
	expiresOn: '2026-12-25',
	...more,
});

it('opening moves an amount into a row of its own', () => {
	expect(shown(applyBooking([row], open()))).toEqual([
		['l1', null, '2026-12-30', '1'],
		['l1', '2026-12-22', '2026-12-25', '1'],
	]);
	// The last one.
	expect(shown(applyBooking([row], open({ quantity: '2' })))).toEqual([
		['l1', '2026-12-22', '2026-12-25', '2'],
	]);
	// It joins what was opened on the same day with the same date.
	expect(
		applyBooking(
			[row, { ...opened, expiresOn: '2026-12-25' }],
			open({ openedOn: '2026-12-21' })
		)
	).toMatchObject([
		{ id: 'r1', quantity: '1' },
		{ id: 'r2', quantity: '2' },
	]);
});

it('an opened amount never gets a later date than its row', () => {
	const dates = (expiresOn: string | null, from = row) =>
		applyBooking([from], open({ row: from, expiresOn })).at(-1)!.expiresOn;
	expect(dates('2027-01-05')).toBe('2026-12-30');
	expect(dates(null)).toBe('2026-12-30');
	expect(dates('2027-01-05', { ...row, expiresOn: null } as never)).toBe(
		'2027-01-05'
	);
});

it('shows no opening that the server refuses', () => {
	expect(applyBooking([row], open({ quantity: '3' }))).toEqual([row]);
	expect(applyBooking([opened], open({ row: opened }))).toEqual([opened]);
});

it('a row used up by one booking takes what the next one adds', () => {
	const rows = applyBookings(
		[row],
		[
			{ ...consume('2'), id: 'm1', stockItemId: 'r1' },
			{
				...consume('3'),
				type: 'receive',
				id: 'm2',
				expiresOn: row.expiresOn,
			},
		]
	);
	expect(rows).toMatchObject([{ id: 'r1', quantity: '3' }]);
});

it('sends an opening with its day and date, null included', () => {
	const input = bookingInput(open({ expiresOn: null }), 'now');
	expect(input).toMatchObject({
		type: 'open',
		stockItemId: 'r1',
		openedOn: '2026-12-22',
		expiresOn: null,
	});
	expect(bookingInput(consume('1', row), 'now')).not.toHaveProperty(
		'expiresOn'
	);
});

it('sends the amount in the unit with the factor that was shown', () => {
	const unit = { id: 'u1', name: 'Karton', factor: '120' };
	expect(bookingInput({ ...consume('2', row), unit }, 'now')).toMatchObject({
		quantity: '2',
		unitId: 'u1',
		unitFactor: '120',
	});
	expect(readAmount(2, unit)).toEqual({ quantity: '2', base: 240 });
	expect(readAmount(2)).toEqual({ quantity: '2', base: 2 });
	// Half up, without float errors.
	expect(readAmount(1.005, { ...unit, factor: '100' })?.base).toBe(100.5);
	expect(readAmount(0.001, { ...unit, factor: '0.5' })?.base).toBe(0.001);
	// The server refuses what rounds to nothing.
	expect(readAmount(0.001, { ...unit, factor: '0.4' })).toBeNull();
	expect(readAmount(null, unit)).toBeNull();
});

it('the date after opening is the earlier one', () => {
	expect(openedUntil('2026-12-30', '2026-12-29', 3)).toBe('2026-12-30');
	expect(openedUntil('2027-03-01', '2026-12-30', 3)).toBe('2027-01-02');
	expect(openedUntil(null, '2026-12-30', 0)).toBe('2026-12-30');
	expect(openedUntil('2026-12-30', '2026-12-22', null)).toBe('2026-12-30');
	expect(openedUntil(null, '2026-12-22', null)).toBeNull();
});

it('today is the day in the time zone of the space', () => {
	const now = new Date('2026-12-30T23:30:00Z');
	expect(todayIn('Europe/Berlin', now)).toBe('2026-12-31');
	expect(todayIn('America/New_York', now)).toBe('2026-12-30');
});
