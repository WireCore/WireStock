import { onlineManager } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSession, setAccount, setToken } from './auth';
import { confirmServer, setServerUrl } from './config';
import {
	copyFields,
	copyProduct,
	copySetting,
	keepSpace,
	openCopy,
	writePages,
	writeRows,
	type CopyProduct,
	type CustomField,
} from './copy';
import { syncSpace, type Changes } from './copySync';
import {
	fieldLabel,
	isGone,
	joinEdits,
	lastChange,
	readForm,
	settleEdits,
	valueText,
	type Field,
	type FieldEdit,
	type Value,
} from './productEdit';
import { productKey } from './context';
import { canEdit, saveProduct } from './products';
import { queryClient } from './queryClient';
import {
	conflictsOf,
	decide,
	discard,
	flush,
	mayBeBooked,
	ofSpace,
	queueState,
	refusedField,
	retry,
	retryWithout,
	unsentCount,
	withEdits,
} from './queue';
import { stockOf } from './shownStock';
import { changesAnswer, EMPTY_PAGE } from './test-data';

vi.mock('react-native', () => ({ AppState: {} }));

const fe = (
	field: Field,
	before: Value,
	mine: Value,
	sent?: Value[]
): FieldEdit => ({ field, before, mine, ...(sent && { sent }) });

describe('comparing', () => {
	const server = {
		revision: 6,
		name: 'Milch',
		category: 'Frische',
		shelfLifeDays: null,
		minQuantity: '2',
	};

	it('sends what only changed here, drops what is there, asks for the rest', () => {
		expect(
			settleEdits(
				[
					[
						fe('name', 'Milch', 'Vollmilch'),
						fe('category', null, 'Frische'),
						fe('shelfLifeDays', 21, 14),
						fe('minQuantity', '1', '2.000'),
					],
				],
				server
			)
		).toEqual({
			left: [[fe('name', 'Milch', 'Vollmilch')]],
			conflicts: [fe('shelfLifeDays', null, 14)],
		});
	});

	it('goes through later edits as if the ones before were sent', () => {
		// The answer to the first one got lost; the second builds on it.
		expect(
			settleEdits(
				[
					[fe('category', null, 'Frische'), fe('name', 'Milch', 'A')],
					[fe('category', 'Frische', 'Kühl'), fe('name', 'A', 'B')],
				],
				server
			)
		).toEqual({
			left: [
				[fe('name', 'Milch', 'A')],
				[fe('category', 'Frische', 'Kühl'), fe('name', 'A', 'B')],
			],
			conflicts: [],
		});
		// In a conflict the last value counts.
		expect(
			settleEdits(
				[[fe('category', 'X', 'Y')], [fe('category', 'Y', 'Z')]],
				server
			)
		).toEqual({
			left: [[], []],
			conflicts: [fe('category', 'Frische', 'Z')],
		});
		expect(
			settleEdits(
				[[fe('category', 'X', 'Y')], [fe('category', 'Y', 'Frische')]],
				server
			).conflicts
		).toEqual([]);
	});

	it('joins a later edit; back at the start nothing is left', () => {
		const first = [fe('name', 'A', 'B'), fe('category', null, 'X')];
		expect(joinEdits(first, [fe('name', 'B', 'C')], false)).toEqual([
			fe('category', null, 'X'),
			fe('name', 'A', 'C'),
		]);
		expect(
			joinEdits([fe('name', 'A', 'B')], [fe('name', 'B', 'A')], false)
		).toEqual([]);
		// Unless the server may have the value in between.
		const back = joinEdits(
			[fe('name', 'A', 'B')],
			[fe('name', 'B', 'A')],
			true
		);
		expect(back).toEqual([fe('name', 'A', 'A', ['B'])]);
		expect(settleEdits([back], { revision: 2, name: 'B' }).left).toEqual([
			[fe('name', 'B', 'A')],
		]);
	});
});

it('reads the form like the web app does', () => {
	const form = {
		name: ' Milch ',
		category: ' ',
		shelfLifeDays: null,
		openedLifeDays: 36_500,
		minQuantity: 0,
	};
	expect(readForm(form)).toEqual({
		values: {
			name: 'Milch',
			category: null,
			shelfLifeDays: null,
			openedLifeDays: 36_500,
			minQuantity: null,
		},
		invalid: [],
	});
	expect(readForm({ ...form, minQuantity: 1.5 }).values.minQuantity).toBe(
		'1.5'
	);
	expect(
		readForm({
			name: ' ',
			category: '',
			shelfLifeDays: 1.5,
			openedLifeDays: 36_501,
			minQuantity: 0.0004,
		}).invalid
	).toEqual(['name', 'shelfLifeDays', 'openedLifeDays', 'minQuantity']);
});

it('words values and names who changed the value that is shown', () => {
	expect(valueText('shelfLifeDays', 1, 'l', 'de')).toBe('1 Tag');
	expect(valueText('openedLifeDays', 21, 'l', 'de')).toBe('21 Tage');
	expect(valueText('minQuantity', '2.500', 'Becher', 'de')).toBe(
		'2,5 Becher'
	);
	expect(valueText('category', null, 'l', 'de')).toBe('Keine Angabe');
	const changes = {
		productChanges: {
			product: {
				id: 'p1',
				name: 'Milch',
				category: 'Frische',
				shelfLifeDays: null,
				openedLifeDays: null,
				customFields: [{ fieldId: 'f1', value: 'rot' }],
			},
			fields: [
				{ field: 'category', person: 'Paul', at: '2026-12-30' },
				{ field: 'minQuantity', person: 'Eva', at: '2026-12-30' },
				{ field: 'custom:f1', person: 'Ada', at: '2026-12-30' },
			],
		},
		productSetting: { minQuantity: '2' },
	};
	const who = (field: Field, before: Value) =>
		lastChange({ field, before }, changes)?.person;
	expect(who('category', 'Frische')).toBe('Paul');
	expect(who('custom:f1', 'rot')).toBe('Ada');
	expect(who('custom:f1', 'blau')).toBeUndefined();
	expect(who('minQuantity', '2.000')).toBe('Eva');
	// Changed again since, not recorded, not loaded.
	expect(who('category', 'Kühl')).toBeUndefined();
	expect(who('name', 'Milch')).toBeUndefined();
	expect(
		lastChange({ field: 'name', before: 'Milch' }, undefined)
	).toBeUndefined();
});

it('only managers of a writable space edit', () => {
	expect(canEdit({ myRole: 'manager' })).toBe(true);
	expect(canEdit({ myRole: 'member' })).toBe(false);
	expect(canEdit({ myRole: 'manager', readOnlyReason: 'x' })).toBe(false);
	expect(canEdit(undefined)).toBe(false);
});

describe('the queue', () => {
	/// The server: one product and its setting, with the rules of the real one.
	let product: CopyProduct;
	let setting: ReturnType<typeof copySetting>;
	/// The inputs that arrived.
	let sent: Record<string, unknown>[];
	let mode: 'ok' | 'down' | 'lost' | 'forbidden' | 'gone' | 'broken';
	let kept: { id: string; name: string } | null | 'unknown';
	/// The custom fields the server refuses, and why.
	const refused = new Map<string, string>();
	/// Runs before the next request is answered.
	let before: (() => void) | undefined;

	const reply = (body: object) =>
		new Response(JSON.stringify(body), {
			headers: { 'content-type': 'application/json' },
		});
	const refuse = (code: string, current?: object) =>
		reply({ errors: [{ message: code, extensions: { code, current } }] });

	const page = (): Changes => ({
		...EMPTY_PAGE,
		products: [product],
		locations: [
			{
				id: 'l1',
				name: 'Küche',
				type: 'room',
				movable: false,
				imageUrl: null,
				labelCode: null,
				revision: 1,
				parent: null,
			},
		],
		stockItems: [
			{
				id: 'r1',
				expiresOn: null,
				openedOn: null,
				quantity: '2',
				needsReview: false,
				updatedAt: '2026-12-30T10:00:00.000Z',
				lotId: null,
				product: { id: 'p1' },
				location: { id: 'l1' },
			},
		],
		settings: setting.revision ? [setting] : [],
	});

	beforeEach(async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		setServerUrl('https://stock.example.com');
		confirmServer('https://stock.example.com');
		onlineManager.setOnline(true);
		await setToken('t');
		setAccount('a');
		openCopy(null);
		openCopy('a');
		product = {
			id: 'p1',
			name: 'Joghurt',
			category: 'Kühl',
			tags: [],
			baseUnit: 'Becher',
			manufacturer: null,
			manufacturerNumber: null,
			shelfLifeDays: 14,
			openedLifeDays: null,
			codes: [],
			units: [],
			imageUrl: null,
			labelCode: null,
			wcpdProductId: null,
			tracking: 'none',
			customFields: [],
			revision: 5,
		};
		setting = {
			productId: 'p1',
			minQuantity: null,
			reorderQuantity: null,
			reorderUnitId: null,
			defaultLocationId: null,
			revision: 0,
		};
		sent = [];
		mode = 'ok';
		kept = 'unknown';
		before = undefined;
		refused.clear();
		keepSpace('s1');
		writePages('s1', [page()]);
		vi.stubGlobal(
			'fetch',
			vi.fn<typeof globalThis.fetch>(async (_url, init) => {
				const { query, variables } = JSON.parse(
					init!.body as string
				) as {
					query: string;
					variables: {
						input: Record<string, unknown> & { revision: number };
					};
				};
				// Never an answer in the same tick.
				await Promise.resolve();
				if (mode === 'down') throw new TypeError('Network failed');
				if (query.includes('AppChanges'))
					return reply(changesAnswer(page()));
				if (/query AppProduct\(/.test(query))
					return mode === 'gone'
						? refuse('NOT_FOUND')
						: reply({ data: { product } });
				if (query.includes('AppKeptProduct'))
					return kept === 'unknown'
						? refuse('NOT_FOUND')
						: reply({
								data: { productChanges: { product: kept } },
							});
				const { input } = variables;
				const isProduct = query.includes('AppUpdateProduct');
				sent.push(input);
				const hook = before;
				before = undefined;
				hook?.();
				if (mode === 'broken') return new Response('', { status: 502 });
				if (mode === 'forbidden') return refuse('A-FORBIDDEN');
				if (mode === 'gone') return refuse('NOT_FOUND');
				const row = isProduct ? product : setting;
				if (input.revision !== row.revision)
					return refuse('CONFLICT', { ...row });
				const { customFields, ...own } = input as {
					customFields?: { fieldId: string; value: string | null }[];
				};
				const bad = customFields?.find((v) => refused.has(v.fieldId));
				if (bad)
					return reply({
						errors: [
							{
								message: 'x',
								extensions: {
									code: 'VALIDATION',
									reason: refused.get(bad.fieldId),
									fieldId: bad.fieldId,
								},
							},
						],
					});
				Object.assign(row, own, { revision: row.revision + 1 });
				// As the server: what is not named stays.
				for (const { fieldId, value } of customFields ?? [])
					product.customFields = [
						...product.customFields.filter(
							(v) => v.fieldId !== fieldId
						),
						...(value === null ? [] : [{ fieldId, value }]),
					];
				if (mode === 'lost') throw new TypeError('Network failed');
				return reply({
					data: isProduct
						? { updateProduct: row }
						: { setProductSetting: row },
				});
			})
		);
	});
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
		queryClient.clear();
	});

	const shown = () => {
		const queue = queueState();
		return {
			product: withEdits(
				copyProduct('s1', 'p1')!,
				'updateProduct',
				's1',
				'p1',
				queue
			),
			setting: withEdits(
				copySetting('s1', 'p1'),
				'setSetting',
				's1',
				'p1',
				queue
			),
		};
	};
	/// As the form does it: with what is shown now.
	const edit = (next: Partial<Record<Field, Value>>) =>
		saveProduct('s1', shown(), next);
	/// Someone else changes the product on the server.
	const other = (change: Partial<CopyProduct>) =>
		Object.assign(product, change, { revision: product.revision + 1 });
	const fields = () =>
		conflictsOf('s1', 'p1', queueState()).flatMap((e) => e.edit.fields);
	const done = { pending: [], failed: [] };

	describe('custom fields', () => {
		const text = (id: string): CustomField => ({
			id,
			name: `Feld ${id}`,
			type: 'text',
			choices: [],
			categories: [],
			required: false,
			position: 1,
		});
		const fields = [text('a'), text('b'), text('c')];
		const give = (next: Partial<Record<Field, Value>>) =>
			saveProduct('s1', { ...shown(), fields }, next);
		const values = (row: CopyProduct) =>
			Object.fromEntries(
				row.customFields.map((v) => [v.fieldId, v.value])
			);

		beforeEach(() => {
			product.customFields = [
				{ fieldId: 'a', value: '1' },
				{ fieldId: 'b', value: '2' },
				{ fieldId: 'hidden', value: 'x' },
			];
			product.revision = 6;
			writePages('s1', [page()]);
		});

		it('only what was changed goes out, and shows at once', async () => {
			mode = 'down';
			give({ 'custom:a': '9', 'custom:b': '2', 'custom:c': 'neu' });
			await flush();
			expect(values(shown().product)).toEqual({
				a: '9',
				b: '2',
				c: 'neu',
				hidden: 'x',
			});
			give({ 'custom:c': null, name: 'Quark' });
			mode = 'ok';
			await flush();
			expect(sent.at(-1)).toEqual({
				name: 'Quark',
				customFields: [
					{ fieldId: 'a', value: '9' },
					// The server may have it from the attempt before.
					{ fieldId: 'c', value: null },
				],
				revision: 6,
			});
			expect(values(product)).toEqual({ a: '9', b: '2', hidden: 'x' });
			expect(values(copyProduct('s1', 'p1')!)).toEqual(values(product));
			expect(unsentCount()).toBe(0);
		});

		it('another field changed there stays, the same one is asked about', async () => {
			mode = 'down';
			give({ 'custom:a': 'mein', 'custom:b': 'meins' });
			await flush();
			other({
				customFields: [
					{ fieldId: 'a', value: '1' },
					{ fieldId: 'b', value: 'ihrs' },
					{ fieldId: 'c', value: 'ihres' },
				],
			});
			mode = 'ok';
			await flush();
			expect(sent.at(-1)).toEqual({
				customFields: [{ fieldId: 'a', value: 'mein' }],
				revision: 7,
			});
			expect(values(product)).toEqual({
				a: 'mein',
				b: 'ihrs',
				c: 'ihres',
			});
			const [conflict] = conflictsOf('s1', 'p1', queueState());
			expect(conflict!.edit.fields).toEqual([
				{
					field: 'custom:b',
					before: 'ihrs',
					mine: 'meins',
					custom: text('b'),
				},
			]);
			decide(conflict!.id, ['custom:b']);
			await flush();
			expect(values(product)).toMatchObject({ b: 'meins', c: 'ihres' });
			expect(unsentCount()).toBe(0);
		});

		it.each(['FIELD_GONE', 'FIELD_VALUE'])(
			'%s keeps the edit and the rest can go without the field',
			async (reason) => {
				refused.set('b', reason);
				give({ name: 'Quark', 'custom:b': 'neu' });
				await flush();
				const [entry] = queueState().failed;
				expect(refusedField(entry!)).toMatchObject({
					field: 'custom:b',
					mine: 'neu',
					custom: text('b'),
				});
				retryWithout(entry!.id, 'custom:b');
				await flush();
				expect(product.name).toBe('Quark');
				expect(values(product).b).toBe('2');
				expect(unsentCount()).toBe(0);
				// Nothing else in it: it just goes.
				give({ 'custom:b': 'neu' });
				await flush();
				const sentBefore = sent.length;
				retryWithout(queueState().failed[0]!.id, 'custom:b');
				await flush();
				expect(unsentCount()).toBe(0);
				expect(sent).toHaveLength(sentBefore);
			}
		);

		it('a conflict about a deleted field is no question, the rest goes without it', async () => {
			mode = 'down';
			writePages('s1', [
				{ ...page(), customFields: [text('a'), text('b')] },
			]);
			give({ 'custom:a': 'mein', 'custom:b': 'meins' });
			await flush();
			// Somebody edits the product, and the field goes.
			other({ customFields: [{ fieldId: 'a', value: 'ihrs' }] });
			mode = 'ok';
			await flush();
			writePages('s1', [
				{
					...page(),
					customFields: [text('a')],
					deletedCustomFieldIds: ['b'],
				},
			]);
			const [conflict] = conflictsOf('s1', 'p1', queueState());
			const known = copyFields('s1');
			expect(
				conflict!.edit.fields.map((f) => [f.field, isGone(f, known)])
			).toEqual([
				['custom:a', false],
				['custom:b', true],
			]);
			// Not known is not gone.
			expect(isGone(conflict!.edit.fields[1]!, undefined)).toBe(false);
			expect(isGone(fe('name', 'a', 'b'), [])).toBe(false);
			decide(conflict!.id, ['custom:a']);
			await flush();
			expect(sent.at(-1)).toMatchObject({
				customFields: [{ fieldId: 'a', value: 'mein' }],
			});
			expect(unsentCount()).toBe(0);
		});

		it('names the field also when its definition is gone', () => {
			const edit: FieldEdit = {
				...fe('custom:b', null, 'neu'),
				custom: text('b'),
			};
			expect(fieldLabel(edit, [])).toBe('Feld b');
			expect(
				fieldLabel(edit, [{ ...text('b'), name: 'Umbenannt' }])
			).toBe('Umbenannt');
			expect(fieldLabel(fe('name', 'a', 'b'), [])).toBe('Name');
		});
	});

	it('sends only what changed, null to clear', async () => {
		edit({ name: 'Joghurt', category: null, shelfLifeDays: 21 });
		expect(shown().product).toMatchObject({
			category: null,
			shelfLifeDays: 21,
		});
		await flush();
		expect(sent).toEqual([
			{ category: null, shelfLifeDays: 21, revision: 5 },
		]);
		expect(queueState()).toEqual(done);
		expect(copyProduct('s1', 'p1')).toMatchObject({
			category: null,
			shelfLifeDays: 21,
			revision: 6,
		});
		// Nothing changed, nothing queued.
		edit({ name: 'Joghurt', category: null });
		expect(queueState()).toEqual(done);
	});

	it('the name shows everywhere at once', async () => {
		mode = 'down';
		edit({ name: 'Naturjoghurt' });
		await flush();
		expect(stockOf('s1').map((r) => r.product.name)).toEqual([
			'Naturjoghurt',
		]);
		expect(copyProduct('s1', 'p1')!.name).toBe('Joghurt');
	});

	it('the setting starts at revision 0 and goes on its own', async () => {
		edit({ category: 'Frische', minQuantity: '2' });
		await flush();
		expect(sent).toEqual([
			{ category: 'Frische', revision: 5 },
			{ minQuantity: '2', revision: 0 },
		]);
		expect(copySetting('s1', 'p1')).toMatchObject({
			minQuantity: '2',
			revision: 1,
		});
		// An older page does not bring the old one back.
		writeRows('s1', { settings: [{ ...setting, revision: 0 }] });
		expect(copySetting('s1', 'p1').revision).toBe(1);

		// One of the two may succeed alone.
		Object.assign(setting, { minQuantity: '9', revision: 2 });
		edit({ category: 'Molkerei', minQuantity: '3' });
		await flush();
		expect(product.category).toBe('Molkerei');
		expect(fields()).toEqual([fe('minQuantity', '9', '3')]);
	});

	it('edits of a waiting product join, also after a lost attempt', async () => {
		mode = 'down';
		edit({ category: 'A' });
		await flush();
		edit({ category: 'B', name: 'Naturjoghurt' });
		await flush();
		edit({ shelfLifeDays: 21 });
		await flush();
		expect(queueState().pending).toHaveLength(1);
		expect(shown().product).toMatchObject({
			category: 'B',
			name: 'Naturjoghurt',
			shelfLifeDays: 21,
		});
		mode = 'ok';
		await flush();
		expect(product).toMatchObject({ category: 'B', revision: 6 });
		expect(queueState()).toEqual(done);
	});

	it('a lost answer is seen as done', async () => {
		mode = 'lost';
		edit({ category: 'Frische', minQuantity: '2' });
		await flush();
		expect(product.revision).toBe(6);
		mode = 'ok';
		await flush();
		expect(queueState()).toEqual(done);
		expect([product.revision, setting.revision]).toEqual([6, 1]);
		expect(copyProduct('s1', 'p1')).toMatchObject({
			category: 'Frische',
			revision: 6,
		});
	});

	it('after a lost answer the next value is no conflict', async () => {
		mode = 'lost';
		edit({ category: 'A' });
		await flush();
		mode = 'ok';
		edit({ category: 'B' });
		await flush();
		expect(product.category).toBe('B');
		expect(queueState()).toEqual(done);
	});

	it('an edit made while the first is on its way uses its revision', async () => {
		before = () => edit({ category: 'B' });
		edit({ category: 'A' });
		await flush();
		expect(sent).toEqual([
			{ category: 'A', revision: 5 },
			{ category: 'B', revision: 6 },
		]);
		expect(product.category).toBe('B');
		expect(queueState()).toEqual(done);
	});

	it('merges fields that changed on one side only', async () => {
		other({ name: 'Bio-Joghurt', shelfLifeDays: 21 });
		edit({ category: 'Frische', shelfLifeDays: 21 });
		await flush();
		// Seen as done: 21 days on both sides.
		expect(sent.at(-1)).toEqual({ category: 'Frische', revision: 6 });
		expect(product).toMatchObject({
			name: 'Bio-Joghurt',
			category: 'Frische',
			shelfLifeDays: 21,
			revision: 7,
		});
		expect(queueState()).toEqual(done);
		expect(shown().product.name).toBe('Bio-Joghurt');
	});

	it('asks for fields changed on both sides, the others are sent', async () => {
		other({ category: 'Frische', shelfLifeDays: 28 });
		edit({
			name: 'Naturjoghurt',
			category: 'Milchprodukte',
			shelfLifeDays: 21,
		});
		await flush();
		expect(product).toMatchObject({
			name: 'Naturjoghurt',
			category: 'Frische',
			revision: 7,
		});
		expect(queueState().pending).toEqual([]);
		expect(unsentCount('s1')).toBe(1);
		// Until the decision the server's values show.
		expect(shown().product.category).toBe('Frische');
		expect(fields()).toEqual([
			fe('category', 'Frische', 'Milchprodukte'),
			fe('shelfLifeDays', 28, 21),
		]);

		const { id } = conflictsOf('s1', 'p1', queueState())[0]!;
		decide(id, ['category']);
		expect(shown().product.category).toBe('Milchprodukte');
		await flush();
		expect(product).toMatchObject({
			category: 'Milchprodukte',
			shelfLifeDays: 28,
		});
		expect(queueState()).toEqual(done);
	});

	it('a conflict on top of a conflict starts from the newest state', async () => {
		other({ category: 'Frische' });
		edit({ category: 'Milchprodukte' });
		await flush();
		other({ category: 'Molkerei' });
		const [first] = conflictsOf('s1', 'p1', queueState());
		decide(first!.id, ['category']);
		await flush();
		expect(product.category).toBe('Molkerei');
		expect(fields()).toEqual([fe('category', 'Molkerei', 'Milchprodukte')]);
		// The server's value everywhere: nothing is sent.
		const count = sent.length;
		decide(conflictsOf('s1', 'p1', queueState())[0]!.id, []);
		await flush();
		expect(sent).toHaveLength(count);
		expect(queueState()).toEqual(done);
	});

	it('a second conflict of the product joins the open one', async () => {
		other({ category: 'Frische' });
		edit({ category: 'Milchprodukte' });
		await flush();
		const stale = shown();
		other({ category: 'Molkerei', shelfLifeDays: 28 });
		saveProduct('s1', stale, { shelfLifeDays: 21 });
		await flush();
		expect(queueState().failed).toHaveLength(1);
		expect(fields()).toEqual([
			fe('category', 'Molkerei', 'Milchprodukte'),
			fe('shelfLifeDays', 28, 21),
		]);
	});

	it('says that the product was deleted or merged', async () => {
		mode = 'gone';
		kept = { id: 'p2', name: 'Hafer' };
		edit({ category: 'Frische' });
		await flush();
		const [entry] = queueState().failed;
		expect(entry).toMatchObject({
			lastError: { code: 'NOT_FOUND' },
			kept: { name: 'Hafer' },
			edit: { fields: [{ mine: 'Frische' }] },
		});
		kept = null;
		retry(entry!.id);
		await flush();
		expect(queueState().failed[0]!.kept).toBeNull();
		// Access lost, or no answer: nobody knows.
		kept = 'unknown';
		retry(entry!.id);
		await flush();
		expect(queueState().failed[0]!.kept).toBeUndefined();
		discard(entry!.id);
		expect(queueState()).toEqual(done);
	});

	it('lost rights and server errors keep the edit in „Prüfen“', async () => {
		mode = 'forbidden';
		edit({ category: 'Frische' });
		await flush();
		expect(queueState().failed).toMatchObject([
			{ lastError: { code: 'A-FORBIDDEN' } },
		]);
		mode = 'broken';
		retry(queueState().failed[0]!.id);
		for (let i = 0; i < 5; i++) await flush();
		expect(queueState().failed).toMatchObject([
			{ lastError: { code: 'INTERNAL' } },
		]);
		expect(fields()).toEqual([]);
		mode = 'ok';
		retry(queueState().failed[0]!.id);
		await flush();
		expect(product.category).toBe('Frische');
	});

	it('an edit without an answer does not hold up the sync', async () => {
		mode = 'lost';
		edit({ category: 'Frische' });
		await flush();
		expect(mayBeBooked('s1')).toBe(false);
		await syncSpace('s1');
		expect(copyProduct('s1', 'p1')!.revision).toBe(6);
		expect(shown().product.category).toBe('Frische');
	});

	it('a sign-out keeps it for that account and hides it', async () => {
		mode = 'down';
		edit({ category: 'Frische' });
		await flush();
		await clearSession();
		await setToken('t2');
		setAccount('b');
		openCopy('b');
		mode = 'ok';
		await flush();
		expect(sent).toEqual([]);
		expect(unsentCount()).toBe(0);
		expect(
			withEdits(product, 'updateProduct', 's1', 'p1', queueState())
				.category
		).toBe('Kühl');

		await setToken('t');
		setAccount('a');
		await flush();
		expect(product.category).toBe('Frische');
	});

	it('an answer after the sign-out stores nothing for the next account', async () => {
		before = () => {
			setAccount('b');
			openCopy('b');
			keepSpace('s1');
		};
		edit({ category: 'Frische' });
		await flush();
		expect(copyProduct('s1', 'p1')).toBeNull();
		expect(queueState()).toEqual(done);
	});

	it('the same product in another space follows', async () => {
		keepSpace('s2');
		writePages('s2', [page()]);
		mode = 'down';
		edit({ category: 'Frische' });
		await flush();
		const inOther = () =>
			withEdits(
				copyProduct('s2', 'p1')!,
				'updateProduct',
				's2',
				'p1',
				queueState()
			);
		expect(inOther().category).toBe('Frische');
		saveProduct('s2', { product: inOther() }, { shelfLifeDays: 21 });
		await flush();
		expect(queueState().pending).toMatchObject([{ spaceId: 's2' }]);
		mode = 'ok';
		await flush();
		expect(product).toMatchObject({ category: 'Frische', revision: 6 });
		expect(copyProduct('s1', 'p1')!.revision).toBe(6);
		expect(copyProduct('s2', 'p1')!.revision).toBe(6);
	});

	it('without a copy the answer goes to the loaded product', async () => {
		mode = 'down';
		saveProduct('s3', { product }, { category: 'Frische' });
		await flush();
		mode = 'ok';
		await flush();
		expect(queryClient.getQueryData(productKey('s3', 'p1'))).toMatchObject({
			category: 'Frische',
		});
	});

	describe('a form that stayed open', () => {
		it('across the rebase of a waiting edit overwrites nobody', async () => {
			mode = 'down';
			edit({ category: 'Frische' });
			await flush();
			const form = shown();
			other({ name: 'Theirs' });
			mode = 'ok';
			// CONFLICT first, then the rebased edit does not get through.
			before = () => (before = () => (mode = 'broken'));
			await flush();
			expect(queueState().pending[0]!.edit!.revision).toBe(6);
			mode = 'ok';
			saveProduct('s1', form, { name: 'Mine' });
			await flush();
			expect(product).toMatchObject({
				name: 'Theirs',
				category: 'Frische',
			});
			expect(fields()).toEqual([fe('name', 'Theirs', 'Mine')]);
		});

		it('across a sync and a send overwrites nobody', async () => {
			mode = 'broken';
			edit({ category: 'Mine' });
			await flush();
			other({ category: 'Theirs' });
			await syncSpace('s1');
			const form = shown();
			expect(form.product).toMatchObject({
				category: 'Mine',
				revision: 5,
			});
			mode = 'ok';
			await flush();
			expect(fields()).toEqual([fe('category', 'Theirs', 'Mine')]);
			saveProduct('s1', form, { category: 'Mine2' });
			await flush();
			expect(product.category).toBe('Theirs');
			expect(fields()).toEqual([fe('category', 'Theirs', 'Mine2')]);
		});

		it('both at once, for the setting too', async () => {
			mode = 'broken';
			edit({ minQuantity: '2' });
			await flush();
			Object.assign(setting, { minQuantity: '9', revision: 1 });
			await syncSpace('s1');
			const form = shown();
			mode = 'ok';
			await flush();
			saveProduct('s1', form, { minQuantity: '3' });
			await flush();
			expect(setting.minQuantity).toBe('9');
			expect(fields()).toEqual([fe('minQuantity', '9', '3')]);
		});
	});

	it('one field merges, one conflicts, one only changed on the server', async () => {
		mode = 'down';
		edit({ category: 'Frische', shelfLifeDays: 21 });
		await flush();
		expect(ofSpace('s1', queueState())).toMatchObject({
			pending: [{}],
			failed: [],
		});
		other({ category: 'Milchprodukte', openedLifeDays: 4 });
		mode = 'ok';
		await syncSpace('s1');
		expect(product).toMatchObject({
			category: 'Milchprodukte',
			shelfLifeDays: 21,
			openedLifeDays: 4,
			revision: 7,
		});
		const { pending, failed } = ofSpace('s1', queueState());
		expect(pending).toEqual([]);
		expect(failed).toHaveLength(1);
		expect(unsentCount('s1')).toBe(1);
		expect(fields()).toEqual([fe('category', 'Milchprodukte', 'Frische')]);
		expect(shown().product).toMatchObject({
			category: 'Milchprodukte',
			shelfLifeDays: 21,
			openedLifeDays: 4,
		});
		// Later syncs leave it alone.
		await syncSpace('s1');
		expect(fields()).toHaveLength(1);
	});

	it('an open conflict follows what is sent and what others do', async () => {
		other({ category: 'Theirs', shelfLifeDays: 28 });
		edit({ category: 'Mine', shelfLifeDays: 21 });
		await flush();
		expect(fields()).toHaveLength(2);
		// The person sets one of the fields anew.
		edit({ category: 'Mine2' });
		await flush();
		expect(product.category).toBe('Mine2');
		expect(fields()).toEqual([fe('shelfLifeDays', 28, 21)]);
		// Someone else changes the other one; an answer or a sync tells.
		other({ shelfLifeDays: 30 });
		edit({ name: 'Neu' });
		await flush();
		expect(fields()).toEqual([fe('shelfLifeDays', 30, 21)]);
		other({ shelfLifeDays: 31 });
		await syncSpace('s1');
		expect(fields()).toEqual([fe('shelfLifeDays', 31, 21)]);
		// The same on both sides: nothing left to ask.
		other({ shelfLifeDays: 21 });
		await syncSpace('s1');
		expect(queueState()).toEqual(done);
	});

	it('a minimum entered in another base unit is not sent', async () => {
		mode = 'down';
		edit({ minQuantity: '500' });
		await flush();
		other({ baseUnit: 'kg' });
		mode = 'ok';
		await flush();
		expect(sent).toEqual([]);
		expect(queueState()).toMatchObject({
			pending: [],
			failed: [{ lastError: { code: 'UNIT', message: 'kg' } }],
		});
	});

	it('a lost answer, then an edit by someone else', async () => {
		mode = 'lost';
		edit({ category: 'Mine' });
		await flush();
		other({ name: 'Theirs' });
		mode = 'ok';
		await flush();
		expect(product).toMatchObject({ name: 'Theirs', category: 'Mine' });
		expect(queueState()).toEqual(done);

		mode = 'lost';
		edit({ category: 'Mine2' });
		await flush();
		other({ category: 'Theirs' });
		mode = 'ok';
		await flush();
		expect(fields()).toEqual([fe('category', 'Theirs', 'Mine2')]);
	});

	it('the first is refused while a second was queued', async () => {
		mode = 'forbidden';
		before = () => {
			edit({ category: 'B' });
			before = () => (mode = 'ok');
		};
		edit({ category: 'A' });
		// Someone else was faster than both.
		other({ category: 'Theirs' });
		await flush();
		expect(product.category).toBe('Theirs');
		expect(fields()).toEqual([fe('category', 'Theirs', 'B')]);
		expect(queueState()).toMatchObject({
			pending: [],
			failed: [{ lastError: { code: 'A-FORBIDDEN' } }, {}],
		});
	});
});
