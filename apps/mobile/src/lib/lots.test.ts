import { onlineManager } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setAccount, setToken } from './auth';
import {
	book,
	bookingInput,
	forecast,
	type Booking,
	type Row,
	type StockChange,
} from './booking';
import { confirmServer, setServerUrl } from './config';
import {
	copyLots,
	copyStock,
	dropSpace,
	keepSpace,
	openCopy,
	writePages,
	type CopyLot,
	type CopyProduct,
} from './copy';
import type { Changes } from './copySync';
import {
	asksLot,
	dateConflict,
	firstTake,
	codeItems,
	lotByCode,
	lotLabel,
	takes,
	withCode,
	withDate,
} from './lots';
import { flush, queueState } from './queue';
import { stockOf } from './shownStock';
import { EMPTY_PAGE } from './test-data';

vi.mock('react-native', () => ({ AppState: {} }));

const salmon: CopyProduct = {
	id: 'p1',
	name: 'Lachs',
	category: null,
	tags: [],
	baseUnit: 'kg',
	manufacturer: null,
	manufacturerNumber: null,
	shelfLifeDays: null,
	openedLifeDays: null,
	codes: [],
	units: [],
	imageUrl: null,
	labelCode: null,
	wcpdProductId: null,
	tracking: 'batch',
	customFields: [],
	revision: 1,
};
const place = (id: string) => ({
	id,
	name: id,
	type: 'fridge' as const,
	movable: false,
	imageUrl: null,
	labelCode: null,
	revision: 1,
	parent: null,
});
const item = (
	id: string,
	quantity: string,
	lotId: string | null,
	more: Partial<Changes['stockItems'][number]> = {}
): Changes['stockItems'][number] => ({
	id,
	expiresOn: null,
	openedOn: null,
	quantity,
	needsReview: false,
	updatedAt: '2026-12-30T08:00:00.000Z',
	lotId,
	product: { id: 'p1' },
	location: { id: 'l1' },
	...more,
});
const lot = (id: string, expiresOn: string | null) => ({
	id,
	productId: 'p1',
	kind: 'batch' as const,
	code: id.toUpperCase(),
	expiresOn,
});
const page = (more: Partial<Changes>): Changes => ({
	...EMPTY_PAGE,
	products: [salmon],
	locations: [place('l1'), place('l2')],
	...more,
});
const fridge = { id: 'l1', name: 'l1' };

beforeEach(async () => {
	setServerUrl('https://stock.example.com');
	confirmServer('https://stock.example.com');
	await setToken('t');
	setAccount('a');
	openCopy('a');
	keepSpace('s1');
	onlineManager.setOnline(false);
	vi.stubGlobal('fetch', async () => {
		throw new TypeError('Network failed');
	});
	return () => {
		dropSpace('s1', false);
		onlineManager.setOnline(true);
		vi.unstubAllGlobals();
		vi.clearAllTimers();
	};
});

const booking = (more: Partial<Booking>): Booking => ({
	movementId: 'm1',
	spaceId: 's1',
	type: 'receive',
	product: salmon,
	location: fridge,
	quantity: '1',
	...more,
});
const take = (quantity: string, more: Partial<StockChange> = {}) =>
	forecast(stockOf('s1'), {
		id: '',
		type: 'consume',
		product: salmon,
		location: fridge,
		quantity,
		...more,
	});
const parts = (plan: ReturnType<typeof forecast>) =>
	plan.parts.map(({ row, quantity, left }) => [row.id, quantity, left]);

describe('what a withdrawal takes', () => {
	beforeEach(() =>
		writePages('s1', [
			page({
				lots: [lot('a', '2031-01-10'), lot('b', '2031-01-20')],
				stockItems: [
					item('b1', '6', 'b', { expiresOn: '2031-01-20' }),
					// Booked before its batch had a date.
					item('a1', '4.2', 'a'),
					item('b2', '0.5', 'b', {
						expiresOn: '2031-01-15',
						openedOn: '2031-01-02',
					}),
					item('x', '1', null),
					item('far', '9', 'a', { location: { id: 'l2' } }),
				],
			}),
		])
	);

	it('opened ones, then the earliest date, those without one last', () => {
		expect(parts(take('0.4'))).toEqual([['b2', 0.4, 0.1]]);
		expect(parts(take('5'))).toEqual([
			['b2', 0.5, 0],
			['a1', 4.2, 0],
			['b1', 0.3, 5.7],
		]);
		expect(take('5').missing).toBe(0);
		// Another amount, another list.
		expect(parts(take('11')).at(-1)).toEqual(['x', 0.3, 0.7]);
	});

	it('more than there is: the last one goes below zero, and it says so', () => {
		const plan = take('13');
		expect(plan.missing).toBe(1.3);
		expect(parts(plan).at(-1)).toEqual(['x', 2.3, -1.3]);
	});

	it('a waiting booking is counted in', () => {
		book(booking({ type: 'consume', quantity: '4' }), 'de');
		expect(parts(take('2'))).toEqual([
			['a1', 0.7, 0],
			['b1', 1.3, 4.7],
		]);
		// One that only waits here is taken from too.
		book(
			booking({
				movementId: 'm2',
				lotCode: 'NEU',
				expiresOn: '2031-01-01',
				quantity: '1',
			}),
			'de'
		);
		const [first, second] = take('2').parts;
		expect(first).toMatchObject({
			row: { lot: { code: 'NEU' } },
			quantity: 1,
		});
		expect(second!.row.id).toBe('a1');
	});

	it('a chosen batch is never filled up from another one', () => {
		const plan = take('7', { lotId: 'b' });
		expect(parts(plan)).toEqual([
			['b2', 0.5, 0],
			['b1', 6.5, -0.5],
		]);
		expect(plan.missing).toBe(0.5);
		expect(
			bookingInput(
				booking({ type: 'consume', lotId: 'b', quantity: '7' }),
				'2031-01-01T10:00:00.000Z'
			)
		).toMatchObject({ type: 'consume', lotId: 'b', quantity: '7' });
		book(booking({ type: 'consume', lotId: 'b', quantity: '7' }), 'de');
		const shown = stockOf('s1');
		expect(shown.find((r) => r.id === 'a1')!.quantity).toBe('4.2');
		expect(shown.find((r) => r.id === 'b1')!.quantity).toBe('-0.5');
	});

	it('never offers a row that only waits here: the server does not know it', () => {
		const received = (movementId: string, more: Partial<Booking>) =>
			book(
				booking({
					movementId,
					location: { id: 'l3', name: 'l3' },
					...more,
				}),
				'de'
			);
		received('m1', { expiresOn: '2031-01-01' });
		received('m2', { lotCode: 'NEU' });
		// A known batch that is new at this place.
		received('m3', { lotCode: 'A' });
		const rows = stockOf('s1').filter((r) => r.location.id === 'l3');
		expect(rows).toHaveLength(3);
		for (const own of rows) {
			const first = firstTake(rows, own);
			for (const chosen of [first, `row:${own.id}`])
				expect(takes(rows, own, chosen).map((o) => o.source)).toEqual([
					{},
					{ lotId: 'a' },
				]);
			expect(takes(rows, own, first).some((o) => o.key === first)).toBe(
				true
			);
		}
	});

	it('the only row of a batch is the batch, also when it was read again', () => {
		const read = () => stockOf('s1').filter((r) => r.location.id === 'l1');
		const own = read().find((r) => r.id === 'a1')!;
		expect(firstTake(read(), own)).toBe('lot:a');
	});

	it('offers each batch, the rows without one and the tapped row', () => {
		const rows = stockOf('s1').filter((r) => r.location.id === 'l1');
		const by = (id: string) => rows.find((r) => r.id === id)!;
		const keys = (own: Row, chosen: string) =>
			takes(rows, own, chosen).map((o) => o.key);
		// The one that goes first anyway: oldest first.
		expect(firstTake(rows, by('b2'))).toBe('oldest');
		// Another one was tapped: that one, not silently the oldest.
		expect(firstTake(rows, by('a1'))).toBe('lot:a');
		expect(firstTake(rows, by('b1'))).toBe('row:b1');
		expect(firstTake(rows, by('x'))).toBe('row:x');
		expect(keys(by('a1'), 'oldest')).toEqual([
			'oldest',
			'lot:b',
			'lot:a',
			'row:x',
		]);
		expect(keys(by('b1'), 'row:b1')).toContain('row:b1');
		const of = (key: string) =>
			takes(rows, by('b1'), key).find((o) => o.key === key)?.source;
		expect(of('oldest')).toEqual({});
		expect(of('lot:a')).toEqual({ lotId: 'a' });
		expect(of('row:b1')).toEqual({ row: by('b1') });
		// Gone meanwhile: no other one instead.
		expect(
			takes(
				rows.filter((r) => r.lotId !== 'a'),
				by('b1'),
				'lot:a'
			).some((o) => o.key === 'lot:a')
		).toBe(false);
	});
});

describe('a receipt with a batch', () => {
	const known = (): CopyLot[] => copyLots('s1', { productId: 'p1' });
	beforeEach(() =>
		writePages('s1', [
			page({
				lots: [lot('a', '2031-01-10'), lot('n', null)],
				stockItems: [item('a1', '4', 'a', { expiresOn: '2031-01-10' })],
			}),
		])
	);

	it('asks only for a product tracked by batch with the module on', () => {
		const on = { modules: ['batches'] };
		expect(asksLot(on, salmon)).toBe(true);
		expect(asksLot({ modules: ['serials'] }, salmon)).toBe(false);
		expect(asksLot(on, { ...salmon, tracking: 'none' })).toBe(false);
		// Until the devices have their pages: as it was.
		expect(asksLot(on, { ...salmon, tracking: 'serial' })).toBe(false);
		expect(asksLot(undefined, salmon)).toBe(false);
		expect(asksLot(on, {})).toBe(false);
	});

	it('a known batch brings its date, another code gives the old one back', () => {
		const typed = { code: '', expiresOn: '2031-02-02' };
		const brought = withCode(typed, ' a ', known());
		expect(brought).toMatchObject({ expiresOn: '2031-01-10' });
		expect(withCode(brought, 'a2', known())).toEqual({
			code: 'a2',
			expiresOn: '2031-02-02',
		});
		// One without a date leaves the typed one.
		expect(withCode(typed, 'N', known()).expiresOn).toBe('2031-02-02');
	});

	it('another date for a known batch is told before sending', () => {
		const other = withDate(
			withCode({ code: '', expiresOn: null }, 'A', known()),
			'2031-03-03'
		);
		expect(other).toEqual({ code: 'A', expiresOn: '2031-03-03' });
		expect(dateConflict(other, known())?.id).toBe('a');
		expect(dateConflict({ ...other, code: 'B' }, known())).toBeUndefined();
		expect(dateConflict({ ...other, code: 'N' }, known())).toBeUndefined();
		// The batch has its date, nothing was said against it.
		expect(
			dateConflict({ code: 'A', expiresOn: null }, known())
		).toBeUndefined();
	});

	it('codes are the same as for the server: no case, but accents', () => {
		const lots = [{ code: 'KÜHL-1' }, { code: 'Ａ②' }, { code: 'ΟΔΟΣ' }];
		expect(lotByCode(lots, ' kühl-1 ')).toBe(lots[0]);
		expect(lotByCode(lots, 'ku\u0308hl-1')).toBe(lots[0]);
		expect(lotByCode(lots, 'KUHL-1')).toBeUndefined();
		expect(lotByCode(lots, 'a2')).toBe(lots[1]);
		expect(lotByCode(lots, 'οδοσ')).toBe(lots[2]);
		// The same batch while it waits, and when the copy knows it.
		for (const [i, lotCode] of ['Öl-1', 'ÖL-1', 'öl-1'].entries())
			book(booking({ movementId: `m${i}`, lotCode }), 'de');
		const shown = () => stockOf('s1').filter((r) => r.lot?.code === 'Öl-1');
		expect(shown()).toMatchObject([{ quantity: '3' }]);
		writePages('s1', [
			page({ lots: [{ ...lot('o', null), code: 'Öl-1' }] }),
		]);
		expect(shown()).toMatchObject([{ quantity: '3', lotId: 'o' }]);
		expect(copyLots('s1', { code: 'öL-1' })).toMatchObject([{ id: 'o' }]);
	});

	it('offers the known batches and the typed one as a new one', () => {
		const list = (search: string, current = '') =>
			codeItems([{ code: 'L-1' }, { code: 'ÖL-2' }], search, current).map(
				(i) => i.label
			);
		expect(list('')).toEqual(['L-1', 'ÖL-2']);
		expect(list('öl')).toEqual(['Neue Charge „öl“', 'ÖL-2']);
		// Known already, whatever the case.
		expect(list(' l-1 ')).toEqual(['L-1']);
		// The field shows what was entered before.
		expect(list('', 'L-9')).toEqual(['L-9', 'L-1', 'ÖL-2']);
		expect(list('', 'l-1')).toEqual(['l-1', 'ÖL-2']);
		// What the lookup finds the list shows, and more: accents do not matter.
		const wide = [{ code: 'Ａ②' }, { code: 'ÖL-2' }];
		expect(codeItems(wide, 'a2', '')).toMatchObject([{ value: 'Ａ②' }]);
		expect(codeItems(wide, 'ol', '').map((i) => i.value)).toEqual([
			'ol',
			'ÖL-2',
		]);
	});

	it('shows at once under its batch, a known one in its row', () => {
		book(booking({ lotCode: 'a', quantity: '2' }), 'de');
		expect(stockOf('s1')).toMatchObject([{ id: 'a1', quantity: '6' }]);
		book(booking({ movementId: 'm2', lotCode: 'Q7' }), 'de');
		book(booking({ movementId: 'm3', lotCode: 'q7' }), 'de');
		book(booking({ movementId: 'm4' }), 'de');
		const shown = stockOf('s1');
		expect(shown.map((r) => [lotLabel(r), r.quantity])).toEqual([
			['Charge A', '6'],
			['Charge Q7', '2'],
			['ohne Charge', '1'],
		]);
		expect(queueState().pending[1]!.variables.input).toMatchObject({
			lotCode: 'Q7',
		});
	});

	it('the batch of the answer is known before the next sync', async () => {
		onlineManager.setOnline(true);
		vi.stubGlobal('fetch', async (_url: string, init: RequestInit) =>
			Response.json(
				(init.body as string).includes('AppBook')
					? {
							data: {
								book: {
									stockItems: [
										{
											...item('new', '1', 'q', {
												updatedAt:
													'2031-01-01T00:00:00.000Z',
											}),
											product: {
												id: 'p1',
												name: 'Lachs',
												baseUnit: 'kg',
												tracking: 'batch',
											},
											location: fridge,
											lot: {
												kind: 'batch',
												code: 'Q7',
												expiresOn: null,
											},
										},
									],
								},
							},
						}
					: { errors: [{ extensions: { code: 'INTERNAL' } }] }
			)
		);
		book(booking({ lotCode: 'Q7' }), 'de');
		await flush();
		expect(queueState().pending).toEqual([]);
		expect(
			copyStock('s1')
				.filter((r) => r.id === 'new')
				.map(lotLabel)
		).toEqual(['Charge Q7']);
	});
});
