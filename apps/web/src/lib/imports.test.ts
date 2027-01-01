import { describe, expect, it } from 'vitest';
import {
	BATCH,
	changed,
	inOrder,
	withoutRefused,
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
	needs: null,
	...more,
});
const follow = (
	seen: PreviewRow[],
	modes: [number, Mode][],
	...rest: [Preview['leftover']?, Set<number>?, Preview['needs']?]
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
		const seen = [
			line(5),
			line(2),
			line(3, { stockKey: 'other' }),
			line(4, { action: 'error', reason: 'EXPIRES_ON' }),
		];
		const as = (mode: Mode) =>
			follow(seen, [
				[5, 'set'],
				[2, mode],
				[3, 'set'],
				[4, 'set'],
			]);
		// Both, or the first one would book without a word.
		expect(as('set')).toMatchObject([
			{ reason: 'SET_TWICE', twins: [2, 5], open: true, after: null },
			{ reason: 'SET_TWICE', twins: [2, 5], open: true, after: null },
			{ reason: null, after: 1 },
			{ reason: 'EXPIRES_ON', open: false },
		]);
		expect(as('skip').map((r) => r.reason)).toEqual([
			null,
			null,
			null,
			'EXPIRES_ON',
		]);
	});
	describe('goods without a number beside batches', () => {
		const need = {
			key: 'n',
			reason: 'LOT_NEEDED',
			field: 'batch',
			named: [[2, 3], [4]],
			leftover: null,
		};
		const seen = [
			line(2, { stockKey: 'a' }),
			line(3, { stockKey: 'a' }),
			line(4, { stockKey: 'b' }),
			line(5, { needs: 'n' }),
		];
		const last = (modes: string, more = {}, stays = new Set<number>()) =>
			follow(
				seen,
				modes
					.split(' ')
					.map((mode, i) => [i + 2, mode as Mode] as [number, Mode]),
				[{ stockKey: 'b', serials: ['X'], total: 1 }],
				stays,
				[{ ...need, ...more }]
			).at(-1)!.reason;
		it('can be set when imported lines name all of them', () => {
			expect(last('set skip set set')).toBe(null);
			expect(last('skip add add set')).toBe(null);
			expect(last('set skip skip set')).toBe('LOT_NEEDED');
			expect(last('skip skip set set')).toBe('LOT_NEEDED');
			// These two collide: neither is imported.
			expect(last('set set set set')).toBe('LOT_NEEDED');
			expect(last('set skip skip add')).toBe(null);
			expect(last('set skip set set', { named: [[2], []] })).toBe(
				'LOT_NEEDED'
			);
		});
		it('can be set when the devices no line has are booked out', () => {
			const more = { leftover: 'b', named: [[2]] };
			expect(last('set skip set set', more)).toBe(null);
			expect(last('set skip set set', more, new Set([4]))).toBe(
				'LOT_NEEDED'
			);
			// Without a count of them there is nothing to decide.
			expect(last('set skip add set', more)).toBe('LOT_NEEDED');
		});
	});
});

it('leaves refused lines out of the check, but not a device in two lines', () => {
	const shown = follow(
		[
			line(2, { addReason: 'LOT_DATE' }),
			line(3),
			line(4, { setReason: 'SERIAL_TWICE', stockKey: 'd' }),
			line(5, { action: 'error', reason: 'QUANTITY', stockKey: null }),
		],
		[
			[3, 'set'],
			[4, 'set'],
		]
	);
	expect([...withoutRefused(new Map([[3, 'set']]), shown)]).toEqual([
		[3, 'set'],
		[2, 'skip'],
	]);
});

it('sends what names more first, else in the order of the file', () => {
	const rows: ImportRow[] = [
		{ line: 2, batch: '', serials: '' },
		{ line: 3, batch: 'L1', expiresOn: '' },
		{ line: 4, batch: 'L1', expiresOn: '01.02.2027' },
		{ line: 5, serials: 'A1', expiresOn: '01.02.2027' },
		{ line: 6, batch: '', expiresOn: '01.02.2027' },
		{ line: 7, batch: 'L1', expiresOn: '01.02.2027', openedOn: '' },
	];
	rows.splice(
		2,
		0,
		// May have the date the batch gets by line 4.
		{
			line: 8,
			batch: 'L1',
			expiresOn: '01.02.2027',
			openedOn: '01.01.2026',
		}
	);
	expect(inOrder(rows).map((r) => r.line)).toEqual([4, 5, 7, 8, 3, 2, 6]);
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
		needs: [],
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
		[
			'another batch lies there',
			{},
			{
				needs: [
					{
						key: 'n',
						reason: 'LOT_NEEDED',
						field: 'batch',
						named: [[]],
						leftover: null,
					},
				],
			},
		],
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

it('names the lines that set the same stock, and says when they are cut', () => {
	const text = (n: number) =>
		problemText(
			{
				reason: 'SET_TWICE',
				field: 'quantity',
				twins: Array.from({ length: n }, (_, i) => i + 2),
			},
			{ line: 2, quantity: '7' },
			new Map()
		);
	expect(text(2)).toContain('Lines 2 and 3 set the same stock');
	expect(text(13)).toContain('10, 11, and 3 more set');
});

it('cuts a long cell in the text of a problem', () => {
	const text = problemText(
		{ reason: 'SERIAL_COUNT', field: 'serials' },
		{ line: 2, serials: 'x'.repeat(300) },
		new Map()
	);
	expect(text.endsWith(`: ${'x'.repeat(100)}…`)).toBe(true);
});
