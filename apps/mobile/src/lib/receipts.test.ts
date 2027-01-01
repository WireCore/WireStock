import { onlineManager } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
	clearSession,
	receiptKey,
	setAccount,
	setToken,
	signOut,
} from './auth';
import { GqlError } from './api';
import { confirmServer, setServerUrl } from './config';
import { ordersKey } from './context';
import { keepSpace, openCopy, writePages, type CopyProduct } from './copy';
import type { Order, OrderLine } from './orders';
import { queryClient } from './queryClient';
import { queueState } from './queue';
import {
	arrivedRows,
	baseOf,
	bookReceipt,
	changedText,
	draftOf,
	dropDraft,
	editDraft,
	findArticle,
	formOf,
	inputOf,
	overLines,
	draftsOf,
	openText,
	otherSerials,
	refusalOfRow,
	restsOf,
	rowProblem,
	seenBy,
	storedDraft,
	withAllRows,
	withRow,
	type Draft,
	type ReceiptRow,
} from './receipts';
import { storage } from './storage';
import { changesAnswer, EMPTY_PAGE } from './test-data';

vi.mock('react-native', () => ({ AppState: {} }));

const now = new Date('2026-12-30T10:00:00');
const line = (id: string, more: Partial<OrderLine> = {}): OrderLine => ({
	id,
	productId: `p-${id}`,
	product: { id: `p-${id}`, codes: [] },
	name: id,
	baseUnit: 'Stück',
	gone: false,
	quantity: '10',
	unitName: null,
	unitQuantity: null,
	open: '10',
	closed: false,
	stockUnit: 'Stück',
	tracking: 'none',
	shelfLifeDays: null,
	suggestedLocationId: 'l1',
	orderNumber: null,
	...more,
});
const sockets = line('Dosen');
const cable = line('Kabel', {
	baseUnit: 'm',
	stockUnit: 'm',
	quantity: '100',
	open: '100',
	unitName: 'Ring',
	unitQuantity: '2',
});
const order = (lines: OrderLine[] = [sockets, cable]): Order => ({
	id: 'o1',
	number: 'B-2026-031',
	status: 'ordered',
	supplier: { name: 'Nord' },
	lines,
	receipts: [],
});
const places = [{ id: 'l1' }, { id: 'l2' }];
const space = { modules: ['batches', 'serials', 'orders'] };
const product = (id: string, more: Partial<CopyProduct> = {}): CopyProduct => ({
	id,
	name: id.slice(2),
	category: null,
	tags: [],
	baseUnit: 'Stück',
	manufacturer: null,
	manufacturerNumber: null,
	shelfLifeDays: null,
	openedLifeDays: null,
	imageUrl: null,
	labelCode: null,
	wcpdProductId: null,
	tracking: 'none',
	customFields: [],
	codes: [],
	units: [],
	revision: 1,
	...more,
});

/// What the server answers a receipt, and what it was sent.
let answer: () => Response | Promise<Response>;
let sent: { id: string; lines: Record<string, unknown>[] }[];
let syncs: number;
const refusal = (extensions: object) =>
	Response.json({ errors: [{ message: 'no', extensions }], data: null });
const booked = (now: Order) =>
	Response.json({ data: { receiveOrder: { order: now } } });

beforeEach(async () => {
	setServerUrl('https://stock.example.com');
	confirmServer('https://stock.example.com');
	await setToken('t');
	setAccount('a');
	openCopy(null);
	openCopy('a');
	onlineManager.setOnline(true);
	queryClient.clear();
	for (const { orderId } of draftsOf('s1')) dropDraft('s1', orderId);
	sent = [];
	syncs = 0;
	vi.stubGlobal('fetch', async (_url: unknown, init: RequestInit) => {
		const { query, variables } = JSON.parse(init.body as string) as {
			query: string;
			variables: { input: (typeof sent)[number] };
		};
		if (query.includes('AppReceiveOrder')) {
			sent.push(variables.input);
			return answer();
		}
		if (query.includes('AppChanges')) {
			syncs++;
			return Response.json(changesAnswer(EMPTY_PAGE));
		}
		throw new TypeError('Network failed');
	});
	return () => vi.unstubAllGlobals();
});

const fresh = (of = order()): Draft => withAllRows(draftOf('r1', of), of, now);
const row = (draft: Draft, lineId: string) =>
	draft.rows.find((r) => r.lineId === lineId)!;
const put = (draft: Draft, lineId: string, change: Partial<ReceiptRow>) =>
	withRow(draft, { ...row(draft, lineId), ...change }, places);

describe('the form', () => {
	it('starts with what is open, in the unit of the order when that is even', () => {
		const draft = fresh(
			order([
				sockets,
				cable,
				line('Rest', { ...cable, id: 'Rest', open: '70' }),
				line('Odd', {
					quantity: '9',
					unitName: 'Kiste',
					unitQuantity: '1',
					open: '0.001',
				}),
				line('Voll', { open: '0' }),
				line('Weg', { gone: true }),
				line('Milch', { shelfLifeDays: 3 }),
			])
		);
		expect(
			draft.rows.map((r) => [
				r.lineId,
				r.quantity,
				r.inUnit,
				r.locationId,
			])
		).toEqual([
			['Dosen', 10, false, 'l1'],
			['Kabel', 2, true, 'l1'],
			['Rest', 1.4, true, 'l1'],
			['Odd', 0.001, false, 'l1'],
			['Weg', null, false, 'l1'],
			['Milch', 10, false, 'l1'],
		]);
		expect(row(draft, 'Milch').lot.expiresOn).toBe('2027-01-02');
	});

	it('a later answer changes no row, it only adds a line that is open again', () => {
		const draft = put(fresh(), 'Dosen', { quantity: 4 });
		const later = order([
			{ ...sockets, open: '6' },
			cable,
			line('Neu', { open: '1' }),
		]);
		const now = withAllRows(draft, later);
		expect(row(now, 'Dosen')).toEqual(row(draft, 'Dosen'));
		// Nobody entered it: the next press must not take it along.
		expect(row(now, 'Neu').quantity).toBeNull();
		expect(formOf(now)).toBe(formOf(draft));
		// The same object while nothing is added.
		expect(withAllRows(draft, order())).toBe(draft);
	});

	it('0 and an empty amount did not arrive; what stays open is named', () => {
		const draft = put(put(fresh(), 'Dosen', { quantity: 0 }), 'Kabel', {
			quantity: 1,
		});
		expect(arrivedRows(draft, order()).map((r) => r.lineId)).toEqual([
			'Kabel',
		]);
		expect(restsOf(draft, order(), 'de')).toEqual([
			'10 Stück Dosen',
			'50 m Kabel',
		]);
		expect(
			arrivedRows(put(draft, 'Kabel', { quantity: null }), order())
		).toEqual([]);
		// Too fine for the server: it is checked, not left out.
		const fine = { ...row(draft, 'Kabel'), quantity: 0.0001 };
		expect(baseOf(fine, cable)).toBeNull();
		// Of a deleted article nothing can come.
		expect(baseOf(row(draft, 'Kabel'), { ...cable, gone: true })).toBe(0);
	});

	it('says what is open in the unit of the order', () => {
		expect(openText(cable, 'de')).toBe('2 Ring (100 m)');
		expect(openText({ ...cable, open: '33.333' }, 'de')).toBe('33,333 m');
	});

	it('a place chosen for one line is taken by those without any', () => {
		const of = order([
			line('A', { suggestedLocationId: null }),
			line('B', { suggestedLocationId: null }),
			line('C', { suggestedLocationId: 'l1' }),
			// Deleted since.
			line('D', { suggestedLocationId: 'l9' }),
		]);
		const draft = put(fresh(of), 'A', { locationId: 'l2' });
		expect(draft.rows.map((r) => r.locationId)).toEqual([
			'l2',
			'l2',
			'l1',
			'l2',
		]);
	});

	it('an amount gives the other lines no place', () => {
		const of = order([line('A'), line('B', { suggestedLocationId: null })]);
		const draft = put(fresh(of), 'A', { quantity: 9 });
		expect(row(draft, 'B').locationId).toBeNull();
	});
});

describe('what is wrong with a line', () => {
	it('a number that is in another line of the article', () => {
		const of = order([
			line('A', { productId: 'p', tracking: 'serial', open: '1' }),
			line('B', { productId: 'p', tracking: 'serial', open: '1' }),
			line('C', { productId: 'q', tracking: 'serial', open: '1' }),
		]);
		let draft = put(fresh(of), 'A', { serials: ['SN-1'] });
		draft = put(draft, 'B', { serials: ['sn-1'] });
		draft = put(draft, 'C', { serials: ['SN-1'] });
		const problem = (at: number) =>
			rowProblem(
				's1',
				space,
				of.lines.at(at)!,
				draft.rows.at(at)!,
				places,
				'de',
				otherSerials(draft, of, of.lines.at(at)!)
			);
		expect(problem(0)).toContain('SN-1');
		expect(problem(1)).toContain('sn-1');
		expect(problem(2)).toBeUndefined();
	});

	const drill = line('Bohrer', {
		open: '3',
		quantity: '3',
		tracking: 'serial',
	});
	const milk = line('Milch', { tracking: 'batch' });
	const problem = (of: OrderLine, change: Partial<ReceiptRow>, in_ = space) =>
		rowProblem(
			's1',
			in_,
			of,
			{ ...row(fresh(order([of])), of.id), ...change },
			places,
			'de'
		);

	it('a place that is missing or gone, an amount that is none', () => {
		expect(problem(sockets, {})).toBeUndefined();
		expect(problem(sockets, { locationId: null })).toContain('Lagerort');
		expect(problem(sockets, { locationId: 'l9' })).toContain('Lagerort');
		expect(problem(sockets, { quantity: 0.0001 })).toContain('3');
		// It did not come.
		expect(problem(sockets, { locationId: null, quantity: 0 })).toBe(
			undefined
		);
	});

	it('a serial number for each piece, all or none', () => {
		expect(problem(drill, {})).toContain('0 von 3');
		expect(problem(drill, { serials: ['1', '2', '3'] })).toBeUndefined();
		expect(problem(drill, { serials: ['1', '2', '3', '4'] })).toContain(
			'4'
		);
		expect(problem(drill, { quantity: 1.5 })).toContain('ganze');
		// Entered, and then said to have not come.
		expect(problem(drill, { quantity: 0, serials: ['1'] })).toContain('1');
		// Without them on purpose, or with the module off.
		expect(problem(drill, { serials: null })).toBeUndefined();
		expect(problem(drill, {}, { modules: [] })).toBeUndefined();
	});

	it('a known batch with another date', () => {
		keepSpace('s1');
		writePages('s1', [
			{
				...EMPTY_PAGE,
				products: [product('p-Milch', { tracking: 'batch' })],
				lots: [
					{
						id: 'b1',
						productId: 'p-Milch',
						kind: 'batch',
						code: 'L1',
						expiresOn: '2027-03-01',
					},
				],
			},
		]);
		const lot = { code: 'l1', expiresOn: '2027-04-01' };
		expect(problem(milk, { lot })).toContain('01.03.2027');
		expect(
			problem(milk, { lot: { ...lot, expiresOn: '2027-03-01' } })
		).toBeUndefined();
	});
});

describe('what is sent', () => {
	it('the lines that came, each once, with what is asked for', () => {
		const of = order([
			sockets,
			cable,
			line('Milch', { tracking: 'batch' }),
			line('Bohrer', { tracking: 'serial', open: '1' }),
		]);
		let draft = put(fresh(of), 'Dosen', { quantity: 0 });
		draft = put(draft, 'Milch', {
			lot: { code: ' L1 ', expiresOn: '2027-03-01' },
		});
		draft = put(draft, 'Bohrer', { serials: ['SN-1'] });
		const input = inputOf({ ...draft, note: ' 55214 ' }, of, space, []);
		expect(input).toEqual({
			id: 'r1',
			deliveryNote: '55214',
			lines: [
				{
					lineId: 'Kabel',
					open: '100',
					quantity: '2',
					inUnit: true,
					over: false,
					locationId: 'l1',
					expiresOn: null,
				},
				{
					lineId: 'Milch',
					open: '10',
					quantity: '10',
					inUnit: false,
					over: false,
					locationId: 'l1',
					expiresOn: '2027-03-01',
					lotCode: 'L1',
				},
				{
					lineId: 'Bohrer',
					open: '1',
					quantity: '1',
					inUnit: false,
					over: false,
					locationId: 'l1',
					expiresOn: null,
					lotCodes: ['SN-1'],
				},
			],
		});
	});

	it('more than is open is named, and sent as confirmed for that line only', () => {
		const draft = put(fresh(), 'Dosen', { quantity: 12 });
		expect(overLines(draft, order(), 'de')).toEqual([
			{
				id: 'Dosen',
				text: 'Dosen: 12 Stück eingegangen, offen 10 Stück',
			},
		]);
		expect(
			inputOf(draft, order(), space, ['Dosen']).lines.map((l) => l.over)
		).toEqual([true, false]);
	});
});

const book = (draft: Draft, of = order()) =>
	bookReceipt('s1', of, draft, inputOf(draft, of, space, []));
const cached = () =>
	queryClient.getQueryData<Order>(ordersKey('s1', 'one', 'o1'));

describe('booking it once', () => {
	it('a timeout is not certain; the same goes out again, and it is one receipt', async () => {
		keepSpace('s1');
		const draft = fresh();
		answer = () => {
			throw new TypeError('Network failed');
		};
		expect(await book(draft)).toEqual({ kind: 'unsure' });
		const waiting = storedDraft('s1', 'o1')!;
		expect(waiting.sent?.form).toBe(formOf(waiting));
		// Nothing of it waits in the queue.
		expect(queueState().pending).toEqual([]);
		const after = { ...order([]), receipts: [{ id: 'r1' }] };
		answer = () => booked(after);
		const before = syncs;
		expect(
			await bookReceipt('s1', order(), waiting, waiting.sent!.input)
		).toEqual({ kind: 'booked' });
		expect(sent).toHaveLength(2);
		expect(sent[1]).toEqual(sent[0]);
		expect(storedDraft('s1', 'o1')).toBeUndefined();
		expect(cached()?.receipts).toEqual([{ id: 'r1' }]);
		// The stock is right at once.
		await vi.waitFor(() => expect(syncs).toBeGreaterThan(before));
	});

	it.each(['INTERNAL', 'NETWORK'])(
		'%s is not certain either',
		async (code) => {
			answer = () => refusal({ code });
			expect(await book(fresh())).toEqual({ kind: 'unsure' });
			expect(storedDraft('s1', 'o1')?.sent).toBeDefined();
		}
	);

	it('it is kept before it is sent, for an app that is killed meanwhile', async () => {
		let done: (response: Response) => void = () => {};
		answer = () => new Promise<Response>((resolve) => (done = resolve));
		const running = book(fresh());
		await vi.waitFor(() => expect(sent).toHaveLength(1));
		expect(storedDraft('s1', 'o1')?.sent?.input).toEqual(sent[0]);
		done(booked(order()));
		await running;
	});

	it('a clear refusal is certain, unless an earlier try was not', async () => {
		answer = () => refusal({ code: 'A-FORBIDDEN' });
		expect(await book(fresh())).toMatchObject({ kind: 'refused' });
		expect(storedDraft('s1', 'o1')?.sent).toBeUndefined();
		answer = () => refusal({ code: 'INTERNAL' });
		await book(storedDraft('s1', 'o1')!);
		for (const extensions of [
			{ code: 'RATE_LIMIT' },
			// The policy comes before the receipt is looked up.
			{ code: 'WC-SUS', reason: 'SUSPENDED' },
		]) {
			answer = () => refusal(extensions);
			await book(storedDraft('s1', 'o1')!);
			expect(storedDraft('s1', 'o1')?.sent).toBeDefined();
		}
		// The server looked and did not have it.
		answer = () => refusal({ code: 'VALIDATION', reason: 'LOCATION_GONE' });
		await book(storedDraft('s1', 'o1')!);
		expect(storedDraft('s1', 'o1')?.sent).toBeUndefined();
	});

	it('changed after a lost answer, and the first try was booked', async () => {
		answer = () => refusal({ code: 'INTERNAL' });
		await book(fresh());
		const other = put(storedDraft('s1', 'o1')!, 'Dosen', { quantity: 1 });
		answer = () =>
			refusal({ code: 'VALIDATION', reason: 'RECEIPT_STORED' });
		expect(await book(other)).toMatchObject({ kind: 'refused' });
		expect(storedDraft('s1', 'o1')).toMatchObject({ stored: true });
	});

	it('two different ones without an answer: nobody knows which is booked', async () => {
		answer = () => refusal({ code: 'INTERNAL' });
		await book(fresh());
		await book(storedDraft('s1', 'o1')!);
		expect(storedDraft('s1', 'o1')?.mixed).toBeUndefined();
		await book(put(storedDraft('s1', 'o1')!, 'Dosen', { quantity: 8 }));
		expect(storedDraft('s1', 'o1')?.mixed).toBe(true);
		// The same again changes nothing about that.
		await book(storedDraft('s1', 'o1')!);
		expect(storedDraft('s1', 'o1')?.mixed).toBe(true);
		answer = () => refusal({ code: 'VALIDATION', reason: 'LOCATION_GONE' });
		await book(storedDraft('s1', 'o1')!);
		expect(storedDraft('s1', 'o1')?.mixed).toBeUndefined();
	});

	it('an order asked for before does not bring the old amounts back', async () => {
		let late: (order: Order) => void = () => {};
		const old = queryClient
			.fetchQuery({
				queryKey: ordersKey('s1', 'one', 'o1'),
				queryFn: () =>
					new Promise<Order>((resolve) => (late = resolve)),
			})
			.catch(() => undefined);
		answer = () => booked({ ...order([]), receipts: [{ id: 'r1' }] });
		await book(fresh());
		late(order());
		await old;
		expect(cached()?.receipts).toEqual([{ id: 'r1' }]);
	});
});

describe('the order changed meanwhile', () => {
	it('the new open amounts are shown, the input stays and goes after a look', async () => {
		queryClient.setQueryData(ordersKey('s1', 'one', 'o1'), order());
		const draft = put(fresh(), 'Dosen', { quantity: 8 });
		answer = () =>
			refusal({
				code: 'VALIDATION',
				reason: 'RECEIPT_OPEN_CHANGED',
				lines: [
					{ lineId: 'Dosen', open: '6' },
					{ lineId: 'Kabel', open: '100' },
				],
			});
		expect(await book(draft)).toMatchObject({ kind: 'refused' });
		const after = storedDraft('s1', 'o1')!;
		const now = cached()!;
		expect(after.rows).toEqual(draft.rows);
		expect(after.id).toBe('r1');
		expect(after.sent).toBeUndefined();
		expect(changedText(after, now, 'de')).toBe('6 Stück Dosen');
		// Seen: then it can go, here only after the question.
		const seen = seenBy(after, now);
		expect(changedText(seen, now, 'de')).toBeUndefined();
		expect(formOf(seen)).toBe(formOf(after));
		expect(overLines(seen, now, 'de').map((o) => o.id)).toEqual(['Dosen']);
		expect(inputOf(seen, now, space, ['Dosen']).lines[0]).toMatchObject({
			open: '6',
			quantity: '8',
			over: true,
		});
	});

	it('a line of which nothing came does not matter', () => {
		const draft = put(fresh(), 'Dosen', { quantity: 0 });
		const now = order([{ ...sockets, open: '6' }, cable]);
		expect(changedText(draft, now, 'de')).toBeUndefined();
	});
});

describe('a refused line', () => {
	const error = (reason: string, more: Partial<GqlError> = {}) =>
		Object.assign(new GqlError('VALIDATION', '', undefined, reason), more);
	const serials = {
		...row(fresh(), 'Dosen'),
		serials: ['A', 'B'],
		quantity: 2,
	};
	const batch = {
		...row(fresh(), 'Dosen'),
		lot: { code: 'L1', expiresOn: '2027-04-01' },
	};

	it('everything typed stays, and the line is named', async () => {
		const draft = { ...fresh(), note: '55214' };
		answer = () =>
			refusal({
				code: 'VALIDATION',
				reason: 'LOT_DATE',
				lineId: 'Kabel',
				expiresOn: '2027-03-01',
			});
		const result = await book(draft);
		expect(result).toMatchObject({
			kind: 'refused',
			error: { lineId: 'Kabel', expiresOn: '2027-03-01' },
		});
		expect(storedDraft('s1', 'o1')).toMatchObject({
			id: 'r1',
			note: '55214',
			rows: draft.rows,
		});
	});

	it('a batch with another date takes the right one, or goes without', () => {
		const { text, ways } = refusalOfRow(
			batch,
			error('LOT_DATE', { expiresOn: '2027-03-01' }),
			'de'
		);
		expect(text).toContain('01.03.2027');
		expect(ways.map((w) => w.row.lot)).toEqual([
			{ code: 'L1', expiresOn: '2027-03-01' },
			{ code: '', expiresOn: '2027-04-01' },
		]);
	});

	it('numbers that are in stock are left out with their pieces', () => {
		const { text, ways } = refusalOfRow(
			serials,
			error('SERIAL_IN_STOCK', { codes: ['a'] }),
			'de'
		);
		expect(text).toContain('a');
		expect(ways[0]!.row).toMatchObject({ serials: ['B'], quantity: 1 });
		// None would be left: then it did not come.
		expect(
			refusalOfRow(
				serials,
				error('SERIAL_ISSUED', { codes: ['A', 'B'] }),
				'de'
			).ways
		).toEqual([]);
	});

	it.each(['MODULE_OFF', 'NOT_TRACKED'])('%s goes without', (reason) => {
		expect(
			refusalOfRow(serials, error(reason), 'de').ways[0]!.row.serials
		).toBeNull();
		expect(
			refusalOfRow(batch, error(reason), 'de').ways[0]!.row.lot.code
		).toBe('');
	});

	it('says once that nothing was booked, and what a device needs', () => {
		const text = (extensions: Partial<GqlError>) =>
			refusalOfRow(
				row(fresh(), 'Dosen'),
				Object.assign(new GqlError('VALIDATION', 'no'), extensions),
				'de'
			).text;
		expect(text({ reason: 'SERIAL_IN_STOCK', codes: ['SN-1'] })).toBe(
			'Schon im Bestand: SN-1.'
		);
		expect(text({ reason: 'WHOLE_NUMBER' })).toContain('ganze Zahl');
		expect(text({ reason: 'SERIAL_COUNT' })).toContain('Seriennummer');
	});

	it('a deleted article or place, and what has no words of its own', () => {
		for (const reason of ['PRODUCT_GONE', 'LOCATION_GONE', 'SOMETHING'])
			expect(refusalOfRow(batch, error(reason), 'de')).toEqual({
				text: expect.stringMatching(/\w/) as string,
				ways: [],
			});
	});
});

describe('the typed form', () => {
	it('is there after a restart; a damaged one counts as none', async () => {
		editDraft('s1', put(fresh(), 'Dosen', { quantity: 7 }));
		vi.resetModules();
		const again = await import('./receipts');
		const auth = await import('./auth');
		await auth.loadSession();
		const draft = again.storedDraft('s1', 'o1')!;
		expect(draft.id).toBe('r1');
		expect(draft.rows[0]!.quantity).toBe(7);
		expect(draft.order).toEqual({ number: 'B-2026-031', supplier: 'Nord' });
		for (const bad of ['{', '{"a":1}', 'null']) {
			storage.setItemSync(auth.receiptKey()!, bad);
			expect(again.draftsOf('s1')).toEqual([]);
		}
	});

	it('belongs to the account and the space, and goes with a sign-out by hand', async () => {
		editDraft('s1', fresh());
		expect(draftsOf('s2')).toEqual([]);
		expect(draftsOf('s1').map((d) => d.orderId)).toEqual(['o1']);
		setAccount('b');
		expect(draftsOf('s1')).toEqual([]);
		setAccount('a');
		await clearSession();
		await setToken('t');
		setAccount('a');
		expect(draftsOf('s1')).toHaveLength(1);
		const key = receiptKey()!;
		await signOut();
		expect(storage.getItemSync(key)).toBeNull();
	});

	it('an answer after a change of the account writes nothing', async () => {
		let done: (response: Response) => void = () => {};
		answer = () => new Promise<Response>((resolve) => (done = resolve));
		const running = book(fresh());
		await vi.waitFor(() => expect(sent).toHaveLength(1));
		setAccount('b');
		done(refusal({ code: 'VALIDATION', reason: 'LOCATION_GONE' }));
		await running;
		expect(draftsOf('s1')).toEqual([]);
		setAccount('a');
		expect(storedDraft('s1', 'o1')?.sent).toBeDefined();
	});
});

describe('scanning an article', () => {
	const box = { id: 'u1', name: 'Karton', factor: '12', codes: ['99'] };
	const find = (code: string, online = false) =>
		findArticle('s1', code, 'barcode', online);
	beforeEach(() => {
		keepSpace('s1');
		writePages('s1', [
			{
				...EMPTY_PAGE,
				products: [
					product('p-Dosen', { codes: ['11', '99'], units: [box] }),
				],
			},
		]);
	});

	it('the code of the article and of a pack', async () => {
		for (const code of ['11', '99'])
			expect(await find(code)).toMatchObject({
				product: { id: 'p-Dosen' },
			});
	});

	it('a foreign code, and one that nobody can look up', async () => {
		expect(await find('77')).toMatchObject({
			notice: { title: 'net.offline' },
		});
		vi.stubGlobal('fetch', async () =>
			Response.json({
				data: {
					lookupCode: {
						product: null,
						unit: null,
						device: null,
						suggestion: null,
						existsInCatalog: false,
					},
				},
			})
		);
		expect(await find('77', true)).toEqual({ code: '77' });
	});

	it('an error of the server is said', async () => {
		vi.stubGlobal('fetch', async () => refusal({ code: 'RATE_LIMIT' }));
		const { notice } = await find('77', true);
		expect(notice?.text).toMatch(/\w/);
	});
});
