import { describe, expect, it } from 'vitest';
import {
	BATCH,
	changed,
	nextBatch,
	problemText,
	review,
	type ImportRow,
	type Mode,
	type Preview,
	type PreviewRow,
} from './imports';

const line = (n: number, more: Partial<PreviewRow> = {}): PreviewRow => ({
	line: n,
	action: 'update',
	reason: null,
	field: null,
	productName: 'Drill',
	baseUnit: 'pc',
	locationPath: 'Shelf',
	newLocation: false,
	expiresOn: null,
	openedOn: null,
	quantity: '1',
	stockNow: '3',
	stockKey: 'k',
	otherStock: null,
	kept: [],
	unchanged: false,
	batch: null,
	tracking: null,
	devicesHere: null,
	addReason: null,
	addField: null,
	setReason: null,
	setField: null,
	price: null,
	startsPrice: null,
	averagePrice: null,
	...more,
});
const follow = (
	seen: PreviewRow[],
	modes: [number, Mode][],
	...rest: [Preview['leftover']?, Set<number>?]
) =>
	review(
		seen,
		new Map(seen.map((s) => [s.line, { line: s.line }])),
		new Map(modes),
		...rest
	);

describe('review', () => {
	it('counts the devices of several lines of one place together', () => {
		const seen = [
			line(2, { devicesHere: 1 }),
			line(3, { devicesHere: 0, quantity: '2' }),
		];
		const leftover = [{ stockKey: 'k', serials: ['X', 'Y'], total: 2 }];
		const set: [number, Mode][] = [
			[2, 'set'],
			[3, 'set'],
		];
		const all = follow(seen, set, leftover);
		// 3 there, one of them in the file, two go, two come.
		expect(all.map((r) => [r.now, r.after])).toEqual([
			[3, 1],
			[1, 3],
		]);
		expect(all.map((r) => r.leftover?.out)).toEqual([true, undefined]);
		expect(
			follow(seen, set, leftover, new Set([2])).map((r) => r.after)
		).toEqual([3, 5]);
	});
	it('keeps the decision with its place when its first line is left out', () => {
		const seen = [line(2, { devicesHere: 1 }), line(3, { devicesHere: 0 })];
		const leftover = [{ stockKey: 'k', serials: ['X'], total: 1 }];
		const [first, second] = follow(
			seen,
			[
				[2, 'skip'],
				[3, 'set'],
			],
			leftover,
			new Set([2])
		);
		expect(first!.leftover).toBeUndefined();
		expect(second!.leftover).toMatchObject({ group: 2, out: false });
	});
	it('names the reason of the chosen way and leaves the others open', () => {
		const seen = [
			line(2, {
				addReason: 'SERIAL_IN_STOCK',
				addField: 'serials',
				setReason: 'LOT_NEEDED',
				setField: 'batch',
			}),
		];
		const as = (mode: Mode) => follow(seen, [[2, mode]])[0]!;
		expect(as('add')).toMatchObject({
			action: 'error',
			reason: 'SERIAL_IN_STOCK',
			open: true,
		});
		expect(as('set')).toMatchObject({
			action: 'error',
			reason: 'LOT_NEEDED',
			field: 'batch',
		});
		expect(as('skip')).toMatchObject({ action: 'update', reason: null });
	});
	it('refuses a second count of one batch only', () => {
		const seen = [line(2), line(3)];
		expect(
			follow(seen, [
				[2, 'set'],
				[3, 'set'],
			]).map((r) => r.reason)
		).toEqual([null, 'SET_TWICE']);
	});
});

describe('nextBatch', () => {
	const rows = (n: number, more: Partial<ImportRow>) =>
		Array.from({ length: n }, (_, i) => ({ line: i, ...more }));
	const numbers = Array.from({ length: 200 }, (_, i) => `N${i}`);
	it('takes fewer lines when they hold many devices', () => {
		const many = rows(6, { serials: numbers.slice(100).join(',') });
		expect(nextBatch(many, 0)).toHaveLength(2);
		expect(nextBatch(many, 5)).toHaveLength(1);
		expect(
			nextBatch(rows(4, { removes: numbers.slice(100) }), 0)
		).toHaveLength(2);
		// One line always goes, or nothing would.
		expect(
			nextBatch(
				rows(2, {
					serials: numbers.join(','),
					removes: [...numbers, 'Z'],
				}),
				0
			)
		).toHaveLength(1);
	});
	it('takes the usual number of others', () => {
		expect(nextBatch(rows(120, {}), 0)).toHaveLength(BATCH);
		expect(nextBatch(rows(120, {}), 100)).toHaveLength(20);
	});
});

describe('changed', () => {
	const seen = (more: Partial<PreviewRow> = {}, beside = {}): Preview => ({
		productsLeft: null,
		pricesIgnored: null,
		leftover: [],
		rows: [line(2, more)],
		...beside,
	});
	it('is not when all is as before', () => {
		expect(changed(seen(), seen())).toBe(false);
		// Another average alone changes nothing that is booked.
		expect(changed(seen(), seen({ averagePrice: '4' }))).toBe(false);
	});
	it.each<[string, Partial<PreviewRow>, object]>([
		['one way to book is refused now', { addReason: 'SERIAL_ISSUED' }, {}],
		['the other way', { setReason: 'LOT_NEEDED' }, {}],
		['a device of the file came', { devicesHere: 1 }, {}],
		['the product is tracked now', { tracking: 'batch' }, {}],
		['the price starts one', { startsPrice: true }, {}],
		['prices are left out', {}, { pricesIgnored: 'RIGHT' }],
		[
			'another device is there',
			{},
			{ leftover: [{ stockKey: 'k', serials: ['X'], total: 1 }] },
		],
	])('when %s', (_, more, beside) => {
		expect(changed(seen(), seen(more, beside))).toBe(true);
	});
});

it('cuts a long cell in the text of a problem', () => {
	const text = problemText(
		{ reason: 'SERIAL_COUNT', field: 'serials' },
		{ line: 2, serials: 'x'.repeat(300) },
		new Map()
	);
	expect(text.endsWith(`: ${'x'.repeat(100)}…`)).toBe(true);
});
