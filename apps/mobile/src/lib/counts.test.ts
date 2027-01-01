import { onlineManager } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../i18n';
import { clearSession, setAccount, setToken } from './auth';
import { book, type Row } from './booking';
import { confirmServer, setServerUrl } from './config';
import { countsKey } from './context';
import {
	dropSpace,
	keepSpace,
	openCopy,
	readableCopy,
	writePages,
	type CopyProduct,
} from './copy';
import { syncSpace, type Changes } from './copySync';
import type { CountLine, CountSession } from './countData';
import { fetchCounts } from './countData';
import {
	canCount,
	canResendCount,
	countersOf,
	countItem,
	countOfDevices,
	countsDevices,
	deviceRows,
	devicesToCount,
	goodsToCount,
	lostTicks,
	readDevice,
	countRefusal,
	inPlace,
	seenRows,
	differenceOf,
	differs,
	handIn,
	lastCounted,
	linesByPlace,
	presetPlace,
	progressOf,
	readCount,
	rowKey,
	rowsToCount,
	scanToCount,
	shownCount,
	typedRows,
	withKnownLots,
	type Counted,
} from './counts';
import { lotLabel } from './lots';
import { queryClient } from './queryClient';
import { flush, mayBeBooked, queueState, retry, waitingLotId } from './queue';
import { stockOf } from './shownStock';
import { changesAnswer, EMPTY_PAGE } from './test-data';

vi.mock('react-native', () => ({ AppState: {} }));

const OWN = 'https://stock.example.com';
const box = { id: 'u1', name: 'Karton', factor: '12', codes: ['99'] };
const product = (
	id: string,
	name: string,
	more: Partial<CopyProduct> = {}
): CopyProduct => ({
	id,
	name,
	category: null,
	tags: [],
	baseUnit: 'Stück',
	manufacturer: null,
	manufacturerNumber: null,
	shelfLifeDays: null,
	openedLifeDays: null,
	codes: [],
	units: [],
	imageUrl: null,
	labelCode: null,
	wcpdProductId: null,
	tracking: 'none',
	customFields: [],
	revision: 1,
	...more,
});
const place = (id: string, labelCode: string | null = null) => ({
	id,
	name: id,
	type: 'shelf' as const,
	movable: false,
	imageUrl: null,
	labelCode,
	revision: 1,
	parent: null,
});
const row = (
	id: string,
	productId: string,
	quantity: string,
	more: Partial<Changes['stockItems'][number]> = {}
): Changes['stockItems'][number] => ({
	id,
	expiresOn: null,
	openedOn: null,
	quantity,
	needsReview: false,
	updatedAt: '2026-12-30T08:00:00.000Z',
	lotId: null,
	product: { id: productId },
	location: { id: 'l1' },
	...more,
});
const page = (more: Partial<Changes> = {}): Changes => ({
	...EMPTY_PAGE,
	...more,
});
const line = (
	productId: string,
	expected: string,
	counted: string,
	more: Partial<CountLine> = {}
): CountLine => ({
	id: `k1:l1:${productId}`,
	product: { id: productId, name: productId, baseUnit: 'Stück' },
	location: { id: 'l1', name: 'l1' },
	expected,
	counted,
	rows: [{ expiresOn: null, openedOn: null, expected, counted: null }],
	withheld: false,
	entries: [
		{
			id: `e-${productId}`,
			quantity: counted,
			unitName: null,
			unitQuantity: null,
			countedAt: '2026-12-30T09:00:00.000Z',
			user: { id: 'b', name: 'Sophie' },
		},
	],
	...more,
});
const session = (more: Partial<CountSession> = {}): CountSession => ({
	id: 'k1',
	name: 'Halle',
	status: 'running',
	revision: 1,
	locationIds: ['l1', 'l2'],
	lines: [],
	...more,
});
const cable = { id: 'p1', name: 'Kabel', baseUnit: 'Stück' };
const shelf = { id: 'l1', name: 'l1' };
const space = { modules: ['units'], myRole: 'member', readOnlyReason: null };

type Input = {
	id: string;
	productId: string;
	quantity?: string;
	countedAt: string;
	sentAt: string;
};
/// The server: its open counts, the inputs it got, and how it answers.
let counts: CountSession[];
let inputs: Input[];
let submits: { id: string; revision: number }[];
/// `lost`: the server does it, but the answer does not arrive.
let mode: 'up' | 'down' | 'lost' | { code: string; reason?: string };
let onCounts: (() => void | Promise<void>) | undefined;

const json = (body: unknown) =>
	new Response(JSON.stringify(body), {
		headers: { 'content-type': 'application/json' },
	});
const down = () => {
	throw new TypeError('Network failed');
};

beforeEach(async () => {
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
	vi.setSystemTime(new Date('2026-12-30T10:00:00Z'));
	setServerUrl(OWN);
	confirmServer(OWN);
	onlineManager.setOnline(true);
	counts = [session()];
	inputs = [];
	submits = [];
	mode = 'down';
	onCounts = undefined;
	vi.stubGlobal(
		'fetch',
		vi.fn<typeof globalThis.fetch>(async (_url, init) => {
			const { query, variables } = JSON.parse(init!.body as string) as {
				query: string;
				variables: { input: Input; id: string; revision: number };
			};
			if (mode === 'down') return down();
			if (query.includes('AppChanges'))
				return json(changesAnswer(page()));
			if (query.includes('AppCounts')) {
				const answer = structuredClone(counts);
				await onCounts?.();
				return json({ data: { countSessions: answer } });
			}
			if (typeof mode === 'object')
				return json({
					errors: [{ message: 'x', extensions: { ...mode } }],
				});
			if (query.includes('AppBook'))
				return json({ data: { book: { stockItems: [] } } });
			if (query.includes('AppSubmitCount')) {
				const { id, revision } = variables;
				submits.push({ id, revision });
				if (mode === 'lost') return down();
				return json({
					data: {
						submitCount: { id, status: 'submitted', revision: 2 },
					},
				});
			}
			const { input } = variables;
			inputs.push(input);
			if (mode === 'lost') return down();
			return json({
				data: {
					// Another expected amount than the phone's.
					countLine: line(input.productId, '9', input.quantity!, {
						entries: [
							{
								id: input.id,
								quantity: input.quantity!,
								unitName: null,
								unitQuantity: null,
								countedAt: input.countedAt,
								user: { id: 'a', name: 'Florian' },
							},
						],
					}),
				},
			});
		})
	);
	await setToken('t');
	setAccount('a');
	openCopy(null);
	openCopy('a');
	keepSpace('s1');
	writePages('s1', [
		page({
			products: [
				product('p1', 'Kabel', {
					units: [box],
					codes: ['11', '99'],
					labelCode: 'abcdefgh23',
				}),
				product('p2', 'Dosen'),
			],
			locations: [
				place('l1', 'abcdefgh24'),
				place('l2'),
				place('l3', 'abcdefgh25'),
			],
			stockItems: [
				row('r1', 'p1', '10'),
				row('r2', 'p2', '5'),
				row('r3', 'p2', '7', { location: { id: 'l3' } }),
			],
		}),
	]);
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	queryClient.clear();
});

const shown = (count = session()) =>
	shownCount(count, stockOf('s1'), queueState());
const short = (count = session()) =>
	shown(count).lines.map((l) => [l.product.id, l.expected, l.counted]);
const count = (more: Partial<Counted> = {}) =>
	countItem(
		{
			id: 'c1',
			spaceId: 's1',
			countId: 'k1',
			product: cable,
			location: shelf,
			quantity: '8',
			...more,
		} as Counted,
		stockOf('s1'),
		'de'
	);
/// Lets the attempt to send it at once fail.
const settle = () => vi.advanceTimersByTimeAsync(0);
const consume = (quantity: string, movementId = `m${quantity}`) =>
	book(
		{
			movementId,
			spaceId: 's1',
			type: 'consume',
			product: cable,
			location: shelf,
			quantity,
		},
		'de'
	);
const later = (minutes: number) =>
	vi.setSystemTime(Date.now() + minutes * 60_000);

it('a line that closing does not book is listed among the differences', () => {
	const count = {
		id: 'k1',
		name: 'x',
		status: 'submitted' as const,
		revision: 1,
		locationIds: ['l1'],
		lines: [
			line('a', '2', '2'),
			line('b', '2', '3'),
			line('c', '2', '2', { withheld: true }),
		],
	};
	expect(progressOf(count)).toEqual({
		counted: 3,
		total: 3,
		differences: 2,
		withheld: 1,
	});
});

describe('the lines of a count', () => {
	it('are what is in stock at its places and what was counted', () => {
		expect(short()).toEqual([
			['p2', '5', null],
			['p1', '10', null],
		]);
		// Counted: as the server has it, also something that is not in stock.
		const counted = session({
			lines: [line('p1', '10', '8'), line('p9', '0', '2')],
		});
		expect(short(counted)).toEqual([
			['p1', '10', '8'],
			['p9', '0', '2'],
			['p2', '5', null],
		]);
		expect(progressOf(shown(counted))).toEqual({
			counted: 2,
			total: 3,
			differences: 2,
			withheld: 0,
		});
	});

	it('expect the stock with the waiting bookings', () => {
		consume('3');
		expect(short()).toContainEqual(['p1', '7', null]);
		consume('7');
		// Used up: nothing is expected any more.
		expect(short()).toEqual([['p2', '5', null]]);
	});

	it('a booking before a count changes what it expects, one after it does not', () => {
		consume('3');
		later(1);
		count({ quantity: '7' });
		later(1);
		consume('2');
		expect(short()).toContainEqual(['p1', '7', '7']);
		expect(differs(shown().lines[0]!)).toBe(false);
		// All of them go out in order with their own times.
		expect(
			queueState().pending.map(
				(e) =>
					(e.variables.input as Record<string, string>).countedAt ??
					(e.variables.input as Record<string, string>).occurredAt
			)
		).toEqual([
			'2026-12-30T10:00:00.000Z',
			'2026-12-30T10:01:00.000Z',
			'2026-12-30T10:02:00.000Z',
		]);
		// Counted anew: the stock of now.
		later(1);
		count({ id: 'c2', quantity: '7' });
		expect(short()).toContainEqual(['p1', '5', '7']);
	});

	it('a waiting count replaces the one of somebody else, which stays visible', () => {
		const theirs = session({ lines: [line('p1', '10', '9')] });
		count();
		const [first] = shown(theirs).lines;
		expect(first).toMatchObject({ counted: '8', waiting: true });
		expect(first!.entries.map((e) => [e.user.name, e.quantity])).toEqual([
			['', '8'],
			['Sophie', '9'],
		]);
		expect(countersOf(shown(theirs))).toEqual({
			mine: true,
			others: ['Sophie'],
		});
		// Of two waiting ones the later one counts.
		count({ id: 'c2', quantity: '6' });
		expect(shown().lines[0]).toMatchObject({ counted: '6' });
		expect(progressOf(shown())).toMatchObject({ counted: 1, total: 2 });
	});

	it('another count, account or server does not see a waiting count', async () => {
		count();
		expect(progressOf(shown(session({ id: 'k2' }))).counted).toBe(0);
		setAccount('z');
		expect(progressOf(shown()).counted).toBe(0);
		setAccount('a');
		// An expired session keeps it.
		await clearSession();
		await setToken('t2');
		setAccount('a');
		expect(queueState().pending).toHaveLength(1);
		expect(progressOf(shown()).counted).toBe(1);
	});

	it('a count whose answer got lost is not listed twice', () => {
		count();
		// The server had it, and somebody counted again since.
		const [own] = queueState().pending[0]!.line!.entries;
		const theirs = line('p1', '10', '9');
		const [first] = shown(
			session({
				lines: [{ ...theirs, entries: [...theirs.entries, own!] }],
			})
		).lines;
		expect(first).toMatchObject({ counted: '9' });
		expect(first!.entries.map((e) => e.id)).toEqual(['e-p1', 'c1']);
	});

	it('are listed by place in the given order and by name', () => {
		const at = (id: string, productId: string, name: string) =>
			line(productId, '1', '1', {
				product: { id: productId, name, baseUnit: 'Stück' },
				location: { id, name: id },
			});
		const groups = linesByPlace(
			[
				at('l2', 'a', 'Zange'),
				at('l2', 'b', 'äpfel'),
				at('l1', 'c', 'X'),
			],
			['l1', 'l2']
		);
		expect(
			groups.map((g) => [g.placeId, g.data.map((l) => l.product.name)])
		).toEqual([
			['l1', ['X']],
			['l2', ['äpfel', 'Zange']],
		]);
	});
});

describe('amounts', () => {
	it('0 is a count, an empty field is none', () => {
		expect(readCount(0)).toEqual({ quantity: '0', base: 0 });
		expect(readCount(null)).toBeNull();
		expect(readCount(0.0001)).toBeNull();
		expect(readCount(-1)).toBeNull();
		// Not rounded without a word; steps of a float are no decimals.
		expect(readCount(1.2345)).toBeNull();
		expect(readCount(0.1 + 0.2)).toEqual({ quantity: '0.3', base: 0.3 });
		expect(readCount(123456789.123)?.quantity).toBe('123456789.123');
		count({ quantity: '0' });
		const [first] = shown().lines;
		expect(first).toMatchObject({ counted: '0', expected: '10' });
		expect(differenceOf(first!)).toBe(-10);
		expect(progressOf(shown())).toMatchObject({ counted: 1 });
	});

	it('a unit goes out as it was shown and counts in base units', () => {
		count({ quantity: '2', unit: box });
		const [entry] = queueState().pending;
		expect(entry!.variables.input).toMatchObject({
			quantity: '2',
			unitId: 'u1',
			unitFactor: '12',
			expectedSeen: '10',
		});
		expect(entry!.label).toBe('Gezählt · Kabel · 2 Karton (24 Stück) · l1');
		expect(shown().lines[0]).toMatchObject({
			counted: '24',
			entries: [
				{ unitName: 'Karton', unitQuantity: '2', quantity: '24' },
			],
		});
	});

	it('rows are counted one by one, those left out are not 0', () => {
		writePages('s1', [
			page({
				stockItems: [
					row('r1', 'p1', '10', {
						updatedAt: '2026-12-30T09:00:00.000Z',
						expiresOn: '2027-01-05',
					}),
					row('r4', 'p1', '2', {
						expiresOn: '2027-01-02',
						openedOn: '2026-12-29',
					}),
					row('r5', 'p1', '4'),
				],
			}),
		]);
		const at = { productId: 'p1', locationId: 'l1' };
		const rows = rowsToCount(stockOf('s1'), at);
		expect(rows).toEqual([
			{ expiresOn: '2027-01-02', openedOn: '2026-12-29', counted: null },
			{ expiresOn: '2027-01-05', openedOn: null, counted: null },
			{ expiresOn: null, openedOn: null, counted: null },
		]);
		count({
			quantity: undefined,
			rows: [
				{
					expiresOn: '2027-01-02',
					openedOn: '2026-12-29',
					quantity: '0',
				},
				{ expiresOn: '2027-01-05', openedOn: null, quantity: '12' },
			],
		});
		const input = queueState().pending[0]!.variables.input as object;
		expect(input).not.toHaveProperty('quantity');
		expect(input).toHaveProperty('rows.length', 2);
		const [first] = shown().lines;
		// The same sum, but not the same rows.
		expect(first).toMatchObject({ expected: '12', counted: '12' });
		expect(differenceOf(first!)).toBe(0);
		expect(differs(first!)).toBe(true);
		// What was counted before is known as such, and a date is there once.
		expect(
			rowsToCount(stockOf('s1'), at, first, [
				'2027-02-01|',
				'2027-01-05|',
			]).map((r) => r.counted)
		).toEqual(['0', '12', null, null]);
		// Only what is there because of what was typed counts as added.
		expect(
			rowsToCount(stockOf('s1'), at, first, ['2027-02-01|', '|'])
				.filter((r) => r.added)
				.map((r) => r.expiresOn)
		).toEqual(['2027-02-01']);
	});
});

it('a row counted without a date says which one its batches have', () => {
	const at = (
		id: string,
		expiresOn: string | null,
		lot: string | null = null
	): Row => ({
		id,
		expiresOn,
		openedOn: null,
		quantity: '1',
		needsReview: false,
		updatedAt: '2026-12-30T08:00:00.000Z',
		lotId: lot && id,
		lot: lot ? { kind: 'batch', code: 'L', expiresOn: lot } : null,
		product: { id: 'p1', name: 'Lack', baseUnit: 'Dose' },
		location: { id: 'l1', name: 'Regal' },
	});
	const place = { productId: 'p1', locationId: 'l1' };
	expect(
		rowsToCount([at('a', null, '2031-05-01'), at('b', '2031-06-01')], place)
	).toEqual([
		{
			expiresOn: null,
			openedOn: null,
			counted: null,
			lotDates: ['2031-05-01'],
		},
		{ expiresOn: '2031-06-01', openedOn: null, counted: null },
	]);
	// Rows of several batches are counted together here.
	expect(
		rowsToCount(
			[
				at('a', null, '2031-05-01'),
				at('b', null, '2031-04-01'),
				at('c', null, '2031-05-01'),
				at('d', null),
			],
			place
		)
	).toMatchObject([{ lotDates: ['2031-04-01', '2031-05-01', null] }]);
});

describe('a recount row by row', () => {
	const january = { expiresOn: '2027-01-05', openedOn: null };
	const march = { expiresOn: '2027-03-01', openedOn: null };
	const undated = { expiresOn: null, openedOn: null };
	const rows = [
		{ ...january, counted: '5' },
		{ ...march, counted: '3' },
		{ ...undated, counted: null },
	];

	it('takes only what was typed now, and wants every row counted before', () => {
		expect(typedRows(rows, new Map([['2027-03-01|', 4]]))).toEqual({
			rows: [{ ...march, quantity: '4' }],
			missing: [rows[0]],
			left: [],
			valid: false,
		});
		// Emptied again is not typed.
		const typed = new Map<string, number | null>([
			['2027-01-05|', null],
			['2027-03-01|', 4],
		]);
		expect(typedRows(rows, typed).missing).toEqual([rows[0]]);
		// 0 is an amount; a row nobody counted yet may stay empty.
		typed.set('2027-01-05|', 0);
		expect(typedRows(rows, typed)).toEqual({
			rows: [
				{ ...january, quantity: '0' },
				{ ...march, quantity: '4' },
			],
			missing: [],
			left: [],
			valid: true,
		});
	});

	it('wants an amount for a date somebody added', () => {
		const added = { ...march, counted: null, added: true };
		const open = [{ ...undated, counted: null }, added];
		const typed = new Map<string, number | null>([
			['|', 2],
			['2027-03-01|', null],
		]);
		expect(typedRows(open, typed)).toMatchObject({
			missing: [added],
			valid: false,
		});
		expect(typedRows(open, typed.set('2027-03-01|', 0))).toMatchObject({
			missing: [],
			valid: true,
		});
	});

	it('is not valid without any amount or with one that is none', () => {
		const open = [{ ...undated, counted: null }];
		expect(typedRows(open, new Map()).valid).toBe(false);
		expect(typedRows(open, new Map([['|', 1.2345]])).valid).toBe(false);
		expect(typedRows(open, new Map([['|', 2]]), box)).toMatchObject({
			rows: [{ quantity: '2' }],
			valid: true,
		});
	});

	it('shows the earlier amount in base units when the unit does not divide it', () => {
		expect(lastCounted('24', 'Stück', 'de', box)).toBe(
			'Zuletzt gezählt: 2 Karton'
		);
		expect(lastCounted('7', 'Stück', 'de', box)).toBe(
			'Zuletzt gezählt: 7 Stück'
		);
		expect(lastCounted('0', 'Stück', 'de')).toBe(
			'Zuletzt gezählt: 0 Stück'
		);
	});
});

describe('sending', () => {
	it('a lost answer: the same id and time again, sentAt new', async () => {
		count();
		await settle();
		mode = 'lost';
		later(1);
		await flush();
		// It changes no stock, so nothing has to wait for its answer.
		expect(queueState().pending[0]!.unanswered).toBeDefined();
		expect(mayBeBooked('s1')).toBe(false);
		mode = 'up';
		later(1);
		await flush();
		expect(inputs.map((i) => [i.id, i.countedAt, i.sentAt])).toEqual([
			['c1', '2026-12-30T10:00:00.000Z', expect.any(String)],
			['c1', '2026-12-30T10:00:00.000Z', expect.any(String)],
		]);
		expect(inputs[0]!.sentAt < inputs[1]!.sentAt).toBe(true);
		expect(queueState()).toEqual({ pending: [], failed: [] });
	});

	it('a double tap counts once', () => {
		count();
		count();
		expect(queueState().pending).toHaveLength(1);
	});

	it('the answer takes the place of the waiting count', async () => {
		mode = 'up';
		await syncSpace('s1');
		mode = 'down';
		count();
		await settle();
		mode = 'up';
		await flush();
		const [kept] = readableCopy('s1')!.counts!;
		expect(shown(kept).lines[0]).toMatchObject({
			expected: '9',
			counted: '8',
			entries: [{ id: 'c1' }],
		});
		expect(shown(kept).lines[0]).not.toHaveProperty('waiting');
	});

	it('the counts of a kept space survive a restart', async () => {
		counts = [session({ lines: [line('p1', '10', '9')] })];
		expect(readableCopy('s1')!.counts).toBeNull();
		mode = 'up';
		await syncSpace('s1');
		const before = readableCopy('s1')!.counts;
		expect(before).toHaveLength(1);
		vi.resetModules();
		const { openCopy: reopen, readableCopy: read } = await import('./copy');
		reopen('a');
		expect(read('s1')!.counts).toEqual(before);
	});

	it('an older list of counts does not undo an answer', async () => {
		mode = 'up';
		await syncSpace('s1');
		mode = 'down';
		count();
		await settle();
		mode = 'up';
		// The count arrives while the list is on its way.
		onCounts = async () => {
			onCounts = undefined;
			await flush();
			counts = [session({ lines: [line('p1', '9', '8')] })];
		};
		const list = await fetchCounts('s1');
		expect(list[0]!.lines).toHaveLength(1);
	});

	it('counts that do not load leave the stock up to date', async () => {
		mode = 'up';
		await syncSpace('s1');
		const before = readableCopy('s1')!.counts;
		onCounts = down;
		await syncSpace('s1');
		expect(readableCopy('s1')).toMatchObject({
			failed: false,
			syncing: false,
			counts: before,
		});
	});

	it('without a copy the loaded list gets the answer', async () => {
		queryClient.setQueryData(countsKey('s2'), [session()]);
		mode = 'up';
		count({ spaceId: 's2' });
		await flush();
		const [first] = queryClient.getQueryData<CountSession[]>(
			countsKey('s2')
		)!;
		expect(first!.lines).toHaveLength(1);
	});

	it.each([
		['COUNT_CLOSED', 'count.refused.closed', false],
		['COUNT_CANCELLED', 'count.refused.cancelled', false],
		['COUNT_SUBMITTED', 'count.refused.submitted', true],
		['COUNT_PLACE', 'count.refused.place', false],
		['COUNT_MERGED', 'count.refused.merged', false],
		// Deleted, for somebody who saw it; else the server does not tell.
		['PRODUCT_GONE', 'count.refused.gone', false],
		['NOT_FOUND', 'count.refused.notFound', false],
	])('%s waits in „Prüfen“ with its reason', async (reason, text, again) => {
		count();
		await settle();
		mode =
			reason === 'NOT_FOUND'
				? { code: reason }
				: { code: 'VALIDATION', reason };
		await flush();
		const { pending, failed } = queueState();
		expect(pending).toEqual([]);
		expect(failed).toHaveLength(1);
		expect(countRefusal(failed[0]!)).toBe(text);
		expect(canResendCount(failed[0]!)).toBe(again);
		// It does not count here either, and is not sent by itself.
		expect(progressOf(shown()).counted).toBe(0);
		mode = 'up';
		await flush();
		expect(inputs).toEqual([]);
		if (!again) return;
		// Reopened by a manager.
		retry('c1');
		await flush();
		expect(inputs[0]).toMatchObject({
			id: 'c1',
			countedAt: '2026-12-30T10:00:00.000Z',
		});
	});
});

describe('handing in', () => {
	const running = { id: 'k1', revision: 1 };

	it('sends what waits first', async () => {
		count();
		await settle();
		mode = 'up';
		expect(await handIn('s1', running, true)).toBeNull();
		expect(inputs).toHaveLength(1);
		expect(submits).toEqual([running]);
	});

	it('not offline, and not while a count of it waits or was refused', async () => {
		count();
		expect(await handIn('s1', running, false)).toBe('count.handInOffline');
		expect(await handIn('s1', running, true)).toBe('count.handInWaiting');
		mode = { code: 'VALIDATION', reason: 'COUNT_PLACE' };
		expect(await handIn('s1', running, true)).toBe('count.handInReview');
		mode = 'up';
		// Of another count it does not matter.
		expect(await handIn('s1', { id: 'k2', revision: 4 }, true)).toBeNull();
		expect(submits).toEqual([{ id: 'k2', revision: 4 }]);
	});

	it('shows the new state at once', async () => {
		mode = 'up';
		await syncSpace('s1');
		await handIn('s1', running, true);
		expect(readableCopy('s1')!.counts).toMatchObject([
			{ status: 'submitted', revision: 2 },
		]);
	});

	it.each([
		['lost' as const, 'count.handInNoAnswer'],
		[{ code: 'CONFLICT' }, 'count.changed'],
		[{ code: 'VALIDATION', reason: 'COUNT_CANCELLED' }, 'count.cancelled'],
		[{ code: 'A-FORBIDDEN' }, 'errors.forbidden'],
	])('%o is said in words', async (answer, text) => {
		mode = answer;
		expect(await handIn('s1', running, true)).toBe(text);
	});
});

it('only members count, in a writable space and while the count runs', () => {
	expect(canCount(space, session())).toBe(true);
	expect(canCount({ ...space, myRole: 'manager' }, session())).toBe(true);
	expect(canCount({ ...space, myRole: 'viewer' }, session())).toBe(false);
	expect(canCount({ ...space, readOnlyReason: 'SUSPENDED' }, session())).toBe(
		false
	);
	expect(canCount(space, session({ status: 'submitted' }))).toBe(false);
	expect(canCount(undefined, session())).toBe(false);
});

it('presets the place of a scanned product', () => {
	const at = (id: string, productId: string) =>
		line(productId, '1', '1', { location: { id, name: id } });
	const lines = [at('l1', 'p1'), at('l1', 'p2'), at('l2', 'p2')];
	const two = { ...session(), lines };
	const none = undefined;
	// The label of a place wins, also over the only place that has it.
	expect(presetPlace(two, 'p1', { held: 'l2' })).toBe('l2');
	expect(presetPlace(two, 'p1', { held: 'l3' })).toBe('l1');
	expect(presetPlace(two, 'p1', { last: 'l1' })).toBe('l1');
	// Counting elsewhere: only the person knows.
	expect(presetPlace(two, 'p1', { last: 'l2' })).toBe(none);
	expect(presetPlace(two, 'p2', { last: 'l2' })).toBe('l2');
	expect(presetPlace(two, 'p2')).toBe(none);
	expect(presetPlace(two, 'p9')).toBe(none);
	expect(presetPlace(two, 'p9', { last: 'l2' })).toBe('l2');
	expect(
		presetPlace({ ...session({ locationIds: ['l1'] }), lines: [] }, 'p9')
	).toBe('l1');
});

it('presets no place that lists the product when it is "not on the list"', () => {
	const at = (id: string) =>
		line('p1', '1', '1', { location: { id, name: id } });
	const three = {
		...session({ locationIds: ['l1', 'l2', 'l3'] }),
		lines: [at('l1')],
	};
	const preset = (more: { held?: string; last?: string }) =>
		presetPlace(three, 'p1', { ...more, unlisted: true });
	expect(preset({})).toBeUndefined();
	expect(preset({ last: 'l1' })).toBeUndefined();
	expect(preset({ last: 'l2' })).toBe('l2');
	expect(preset({ held: 'l1' })).toBeUndefined();
	expect(preset({ held: 'l3', last: 'l2' })).toBe('l3');
	// The only one left.
	three.lines.push(at('l2'));
	expect(preset({})).toBe('l3');
});

describe('a scan at the shelf', () => {
	const scan = (
		content: string,
		source: 'qr' | 'barcode' | 'typed' = 'qr',
		role = 'member'
	) =>
		scanToCount(
			's1',
			{ ...space, myRole: role },
			session(),
			content,
			false,
			source
		);

	it('finds a product by its code, a pack with its unit, or its label', async () => {
		expect(await scan('11')).toMatchObject({
			kind: 'product',
			product: { id: 'p1' },
			unit: undefined,
		});
		expect(await scan('99')).toMatchObject({
			kind: 'product',
			unit: { id: 'u1' },
		});
		expect(await scan(`${OWN}/q/p/abcdefgh23`)).toMatchObject({
			kind: 'product',
			product: { id: 'p1' },
		});
	});

	it('takes the label of a place of the count only', async () => {
		expect(await scan(`${OWN}/q/l/abcdefgh24`)).toEqual({
			kind: 'place',
			place: { id: 'l1', name: 'l1' },
		});
		expect(await scan(`${OWN}/q/l/abcdefgh25`)).toEqual({
			kind: 'notice',
			notice: { text: t('count.placeElsewhere', { place: 'l3' }) },
		});
	});

	it('says what it cannot use', async () => {
		expect(await scan('77')).toMatchObject({
			notice: { title: 'net.offline' },
		});
		expect(await scan('https://example.com/x')).toMatchObject({
			notice: { title: 'label.otherTitle' },
		});
		// One-dimensional: always a code.
		expect(await scan('https://example.com/x', 'barcode')).toMatchObject({
			notice: { title: 'net.offline' },
		});
	});
});

describe('batches', () => {
	const salmon = { id: 'p4', name: 'Lachs', baseUnit: 'kg' };
	const at = { productId: 'p4', locationId: 'l1' };
	const batch = (id: string, expiresOn: string | null) => ({
		id,
		productId: 'p4',
		kind: 'batch' as const,
		code: id.toUpperCase(),
		expiresOn,
	});
	const of = (id: string, more: Partial<Changes['stockItems'][number]>) =>
		row(id, 'p4', '1', more);
	const lots = [batch('a', '2031-01-10'), batch('b', '2031-01-20')];
	beforeEach(() =>
		writePages('s1', [
			page({
				products: [
					product('p4', 'Lachs', {
						baseUnit: 'kg',
						tracking: 'batch',
					}),
				],
				lots,
				stockItems: [
					// One pile: booked before and after the batch had its date.
					of('a1', { lotId: 'a', quantity: '4' }),
					of('a2', {
						lotId: 'a',
						quantity: '2',
						expiresOn: '2031-01-10',
					}),
					of('a3', {
						lotId: 'a',
						expiresOn: '2031-01-05',
						openedOn: '2031-01-01',
					}),
					of('x', { quantity: '3' }),
				],
			}),
		])
	);
	const pile = (id: string) => rowKey({ lotId: id, pile: true });
	const here = () => stockOf('s1').filter((r) => r.product.id === 'p4');
	const list = (counted?: CountLine, typed: string[] = []) =>
		rowsToCount(here(), at, counted, typed, lots);
	const save = (rows: Extract<Counted, { rows: object }>['rows']) =>
		count({ product: salmon, quantity: undefined, rows });

	it('the unopened goods of a batch are one pile, every other row its own', () => {
		expect(
			list().map((r) => [
				lotLabel({ lot: r.lot, product: { tracking: 'batch' } }),
				r.openedOn,
				!!r.pile,
			])
		).toEqual([
			['Charge A', '2031-01-01', false],
			['Charge A', null, true],
			['ohne Charge', null, false],
		]);
	});

	it('sends each row by its exact key, a pile as one', () => {
		const typed = new Map([
			[rowKey(list()[0]!), 0],
			[pile('a'), 5],
			[rowKey({ lotId: null }), 3],
			[pile('b'), 1],
		]);
		const rows = list(undefined, [...typed.keys()]);
		expect(rows.at(-2)).toMatchObject({ lot: { code: 'B' }, added: true });
		const entered = typedRows(rows, typed);
		expect(entered).toMatchObject({ valid: true, left: [] });
		save(entered.rows);
		const input = queueState().pending[0]!.variables.input;
		expect(input).toMatchObject({ expectedSeen: '10' });
		expect((input as { rows: object }).rows).toEqual([
			{
				expiresOn: '2031-01-05',
				openedOn: '2031-01-01',
				lotId: 'a',
				quantity: '0',
			},
			{ lotId: 'a', unopenedOfLot: true, quantity: '5' },
			{ lotId: 'b', unopenedOfLot: true, quantity: '1' },
			{ expiresOn: null, openedOn: null, lotId: null, quantity: '3' },
		]);
		const line = shown().lines.find((l) => l.product.id === 'p4')!;
		expect(line).toMatchObject({ expected: '10', counted: '9' });
		// The names stay while it waits.
		expect(list(line).map((r) => [r.lot?.code, r.counted])).toEqual([
			['A', '0'],
			['A', '5'],
			['B', '1'],
			[undefined, '3'],
		]);
	});

	it('names what was not counted, before it is saved without it', () => {
		const entered = typedRows(list(), new Map([[pile('a'), 5]]));
		expect(entered.valid).toBe(true);
		expect(entered.left.map((r) => r.openedOn)).toEqual([
			'2031-01-01',
			null,
		]);
	});

	it('a row only an earlier count found is taken back by leaving it out', () => {
		const found = line('p4', '0', '2', {
			rows: [
				{
					expiresOn: '2031-01-02',
					openedOn: '2031-01-01',
					lot: batch('b', '2031-01-20'),
					expected: '0',
					counted: '2',
				},
			],
		});
		const [opened] = list(found).filter((r) => r.lot?.code === 'B');
		const typed = new Map([
			[rowKey(opened!), 0],
			[pile('a'), 6],
		]);
		expect(typedRows(list(found), typed)).toMatchObject({
			valid: true,
			rows: [{ lotId: 'a', quantity: '6' }],
		});
		// Alone it is the count.
		typed.delete(pile('a'));
		expect(typedRows(list(found), typed).rows).toHaveLength(1);
	});

	it('what was typed for a waiting batch stays with it when it is sent', () => {
		const waiting = rowKey({
			lotId: waitingLotId('p2', 'kühl|1'),
			pile: true,
		});
		const known = [...lots, { ...batch('k', null), code: 'KÜHL|1' }];
		const typed = new Map([
			[waiting, 2],
			[pile('a'), 5],
		]);
		// Not known yet, and its receipt is gone: still named by its code.
		expect(withKnownLots(typed, lots)).toEqual(typed);
		expect(list(undefined, [waiting]).at(-1)).toMatchObject({
			added: true,
			lot: { code: 'kühl|1' },
		});
		const moved = withKnownLots(typed, known);
		expect([...moved]).toEqual([
			[pile('k'), 2],
			[pile('a'), 5],
		]);
		const rows = rowsToCount(
			here(),
			at,
			undefined,
			[...moved.keys()],
			known
		);
		expect(rows.at(-1)!.lot?.code).toBe('KÜHL|1');
		expect(typedRows(rows, moved).rows).toMatchObject([
			{ lotId: 'a', quantity: '5' },
			{ lotId: 'k', quantity: '2' },
		]);
		// Typed for the sent one as well: one row, with the later amount.
		expect([
			...withKnownLots(new Map([...typed, [pile('k'), 7]]), known),
		]).toEqual([
			[pile('k'), 7],
			[pile('a'), 5],
		]);
		// An empty field of it does not take the amount away.
		expect(
			withKnownLots(new Map([...typed, [pile('k'), null]]), known).get(
				pile('k')
			)
		).toBe(2);
	});

	it('rows stay where they are while the sheet is open', () => {
		const waiting = rowKey({
			lotId: waitingLotId('p2', 'neu'),
			pile: true,
		});
		const before = list(undefined, [waiting]);
		// As the receipt had it, before it was refused.
		before.at(-1)!.lot!.code = 'NEU';
		const seen = seenRows(before, []);
		const names = (rows: ReturnType<typeof list>) =>
			inPlace(rows, seen).map((r) => r.lot?.code);
		expect(names(before)).toEqual(['A', 'A', undefined, 'NEU']);
		// The batch is known now, with a date that would put it first.
		const known = [...lots, { ...batch('n', '2030-01-01'), code: 'NEU' }];
		const after = rowsToCount(here(), at, undefined, [pile('n')], known);
		expect(after.map((r) => r.lot?.code)).not.toEqual(names(after));
		expect(names(after)).toEqual(['A', 'A', undefined, 'NEU']);
		expect(seenRows(after, seen)).toBe(seen);
		// Refused: the code as it was typed.
		expect(names(list(undefined, [waiting]))).toEqual([
			'A',
			'A',
			undefined,
			'NEU',
		]);
		// A further one comes last.
		const more = rowsToCount(
			here(),
			at,
			undefined,
			[pile('n'), pile('b')],
			known
		);
		expect(names(more).at(-1)).toBe('B');
	});

	it('a waiting count of a batch sent meanwhile is counted again in one row', () => {
		const counted = line('p4', '0', '2', {
			rows: [
				{
					expiresOn: null,
					openedOn: null,
					lot: { ...batch(waitingLotId('p2', 'b'), null), code: 'b' },
					expected: '0',
					counted: '2',
				},
			],
		});
		expect(
			list(counted, [pile('b')]).filter((r) => r.lot?.code === 'B')
		).toMatchObject([{ lotId: 'b', counted: '2' }]);
		expect(list(counted, [pile('b')])).toHaveLength(4);
	});

	it('a batch that only waited here goes out with its own id', async () => {
		const sent: { input: { rows?: { lotId: string }[] } }[] = [];
		vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
			const { query, variables } = JSON.parse(init.body as string) as {
				query: string;
				variables: (typeof sent)[number];
			};
			if (query.includes('AppBook')) {
				return Response.json({
					data: {
						book: {
							stockItems: [
								{
									...of('n1', { lotId: 'n' }),
									lot: {
										kind: 'batch',
										code: 'N|1',
										expiresOn: null,
									},
									product: { ...salmon, tracking: 'batch' },
									location: shelf,
								},
							],
						},
					},
				});
			}
			if (query.includes('AppCountLine')) sent.push(variables);
			return Response.json({
				errors: [
					{
						extensions: { code: 'VALIDATION', reason: 'LOT_ROWS' },
					},
				],
			});
		});
		book(
			{
				movementId: 'm9',
				spaceId: 's1',
				type: 'receive',
				product: { ...salmon, tracking: 'batch' },
				location: shelf,
				quantity: '2',
				lotCode: 'N|1',
			},
			'de'
		);
		const waiting = list().find((r) => r.lot?.code === 'N|1')!;
		save(typedRows(list(), new Map([[rowKey(waiting), 2]])).rows);
		await flush();
		expect(sent[0]!.input.rows![0]!.lotId).toBe('n');
		const [refused] = queueState().failed;
		expect(t(countRefusal(refused!)!)).toContain('Charge');
		expect(canResendCount(refused!)).toBe(false);
	});
});

describe('devices', () => {
	const at = { productId: 'p5', locationId: 'l1' };
	const drill = { id: 'p5', name: 'Bohrer', baseUnit: 'Stück' };
	const number = (id: string) => ({
		id,
		productId: 'p5',
		kind: 'serial' as const,
		code: id.toUpperCase(),
		expiresOn: null,
	});
	const here = () => stockOf('s1').filter((r) => r.product.id === 'p5');
	beforeEach(() =>
		writePages('s1', [
			page({
				products: [product('p5', 'Bohrer', { tracking: 'serial' })],
				lots: [number('d10'), number('d2'), number('d3')],
				stockItems: [
					row('x1', 'p5', '1', { lotId: 'd10' }),
					row('x2', 'p5', '1', {
						lotId: 'd2',
						openedOn: '2031-01-01',
					}),
					row('x3', 'p5', '4'),
				],
			}),
		])
	);
	const before = (rows: CountLine['rows']): CountLine => ({
		id: 'x',
		product: drill,
		location: { id: 'l1', name: 'l1' },
		expected: '0',
		counted: '1',
		rows,
		withheld: false,
		entries: [],
	});
	const counted = (
		id: string,
		openedOn: string | null,
		n: string | null,
		expected = '0'
	) => ({
		expiresOn: null,
		openedOn,
		lot: { ...number(id) },
		expected,
		counted: n,
	});

	it('are ticked one by one, goods without a number are an amount', () => {
		expect(countsDevices({ tracking: 'serial' }, [], at)).toBe(true);
		expect(countsDevices({ tracking: 'none' }, here(), at)).toBe(true);
		expect(countsDevices({ tracking: 'batch' }, [], at)).toBe(false);
		const devices = devicesToCount(here(), at);
		expect(devices.map((d) => d.code)).toEqual(['D2', 'D10']);
		expect(deviceRows(devices, new Set(['d2']))).toEqual([
			expect.objectContaining({
				lotId: 'd2',
				openedOn: '2031-01-01',
				quantity: '1',
			}),
			expect.objectContaining({ lotId: 'd10', quantity: '0' }),
		]);
		expect(goodsToCount(here(), at).map((r) => r.lotId)).toEqual([null]);
	});

	it('one with two rows is counted once, where it lies now', () => {
		const devices = devicesToCount(
			here(),
			at,
			before([counted('d2', null, '1'), counted('d3', null, '1')])
		);
		expect(devices.map((d) => [d.code, d.found])).toEqual([
			['D2', true],
			['D3', true],
			['D10', undefined],
		]);
		const rows = deviceRows(devices, new Set(['d2']));
		expect(rows.map((r) => [r.lotId, r.openedOn, r.quantity])).toEqual([
			['d2', '2031-01-01', '1'],
			['d2', null, '0'],
			// Found before and not now: said, not left out.
			['d3', null, '0'],
			['d10', null, '0'],
		]);
	});

	it('one found here that lay elsewhere gets a row, and is left out when unticked', () => {
		const added = [{ id: 'd3', code: 'D3' }];
		const devices = devicesToCount(here(), at, undefined, added);
		expect(
			deviceRows(devices, new Set(['d3'])).find((r) => r.lotId === 'd3')
		).toMatchObject({ expiresOn: null, openedOn: null, quantity: '1' });
		expect(
			deviceRows(devices, new Set()).some((r) => r.lotId === 'd3')
		).toBe(false);
	});

	it('keep their place and tick when the receipt is sent meanwhile', () => {
		const waiting = [{ id: waitingLotId('p5', 'D3'), code: 'D3' }];
		const before = devicesToCount(here(), at, undefined, waiting);
		const after = devicesToCount(here(), at, undefined, [
			...waiting,
			{ id: 'd3', code: 'D3' },
		]);
		expect(after.map((d) => d.key)).toEqual(before.map((d) => d.key));
		expect(after.find((d) => d.key === 'd3')!.id).toBe('d3');
	});

	it('are counted with the goods without a number, whose amount is whole', () => {
		const devices = devicesToCount(here(), at);
		const all = new Set(['d2', 'd10']);
		const goods = goodsToCount(here(), at);
		const [key] = goods.map(rowKey);
		const count = (n: number | null) =>
			countOfDevices(devices, all, goods, new Map([[key!, n]]));
		expect(count(null)).toBeNull();
		expect(count(1.5)).toBeNull();
		expect(count(0)!.map((r) => r.quantity)).toEqual(['1', '1', '0']);
		expect(count(4)!.at(-1)).toMatchObject({ lotId: null, quantity: '4' });
	});

	it('goods without a number nobody knows of need no amount', () => {
		const bare = rowKey({ lotId: null });
		const devices = devicesToCount(here(), at);
		const goods = goodsToCount([], at, undefined, [bare]);
		const count = (n: number | null) =>
			countOfDevices(devices, new Set(), goods, new Map([[bare, n]]));
		expect(count(null)!.map((r) => r.quantity)).toEqual(['0', '0']);
		expect(count(2)!.at(-1)).toMatchObject({ lotId: null, quantity: '2' });
	});

	it('one counted while its receipt waited is sent once after that', () => {
		// The count before still has the id it waited with.
		const line = before([
			{
				...counted('d2', '2031-01-01', '1'),
				lot: { ...number('d2'), id: waitingLotId('p5', 'D2') },
			},
		]);
		const devices = devicesToCount(here(), at, line);
		expect(
			deviceRows(devices, new Set(['d2', 'd10'])).map((r) => r.lotId)
		).toEqual(['d2', 'd10']);
	});

	it('ticked ones that left the place are named, and those somebody has', () => {
		const ticked = new Map(
			['d2', 'd3', 'd10'].map((id) => [
				id,
				{ id, code: id.toUpperCase() },
			])
		);
		const holder = ({ id }: { id: string }) =>
			id === 'd10' ? 'Kim' : undefined;
		expect(lostTicks(ticked, devicesToCount(here(), at), holder)).toEqual({
			moved: [{ id: 'd3', code: 'D3' }],
			issued: [{ id: 'd10', code: 'D10', name: 'Kim' }],
		});
		expect(
			lostTicks(new Map(), devicesToCount(here(), at), holder)
		).toEqual({ moved: [], issued: [] });
	});

	it('the next one is read by its number, of this article only', () => {
		const read = (code: string) =>
			readDevice('s1', { id: drill.id, devices: [] }, code, 'qr');
		expect(read('d3').device).toEqual({ id: 'd3', code: 'D3' });
		expect(read('D99').problem).toContain('D99');
	});

	it('one on the list is known without a readable copy', () => {
		const devices = [{ id: 'd3', code: 'D3' }];
		dropSpace('s1', true);
		const read = (code: string) =>
			readDevice('s1', { id: drill.id, devices }, code, 'qr');
		expect(read(' d3').device).toEqual({ id: 'd3', code: 'D3' });
		expect(read('D4').problem).toContain('D4');
	});
});
