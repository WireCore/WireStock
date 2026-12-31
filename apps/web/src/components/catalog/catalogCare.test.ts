import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { choose } from '@wirecore/wirelayer-vue';
import { i18n } from '../../i18n';
import { errorText } from '../../lib/errorText';
import { operationName } from '../../lib/testGql';
import ProductEditor from './ProductEditor.vue';

const api = vi.hoisted(() => ({
	ops: [] as { name: string; vars: Record<string, unknown> }[],
	/// Reasons by operation.
	fail: new Map<string, string>(),
	choice: 'dismiss',
	confirmed: false,
}));
const milk = {
	id: 'p1',
	name: 'Milk',
	baseUnit: 'l',
	codes: [] as string[],
	units: [],
	revision: 1,
};
const field = (id: string, name: string, type: string) => ({
	id,
	name,
	type,
	choices: [
		{ id: 'a', name: 'Top', removed: false },
		{ id: 'b', name: 'Door', removed: true },
	],
	categories: [],
	required: false,
	revision: 1,
});
const usage = (id: string, name: string, stock: string, codes: number) => ({
	product: { id, name, baseUnit: 'l' },
	stock,
	codes,
	movements: 3,
});
vi.mock('@wirecore/wirelayer-vue', async (importOriginal) => ({
	...(await importOriginal<typeof import('@wirecore/wirelayer-vue')>()),
	choose: vi.fn(() => Promise.resolve(api.choice)),
	confirm: vi.fn(() => Promise.resolve(api.confirmed)),
}));
vi.mock('../../lib/graphql', () => ({
	gql: vi.fn((document: TypedDocumentNode, vars: Record<string, unknown>) => {
		const name = operationName(document);
		api.ops.push({ name, vars });
		const reason = api.fail.get(name);
		// The person confirmed that the link is replaced.
		const { replace } = (vars.input ?? {}) as { replace?: boolean };
		if (reason && !replace)
			return Promise.reject(Object.assign(new Error('x'), { reason }));
		return Promise.resolve({
			products: [milk, { ...milk, id: 'p2', name: 'Whole milk' }],
			mergePreview: {
				keep: usage('p1', 'Milk', '6', 2),
				drop: usage('p2', 'Whole milk', '1', 0),
				result: usage('p1', 'Milk', '7', 2),
				sharedSuppliers: ['Dairy Ltd', 'Nord'],
				batchSuppliers: [{ code: 'Z1', keep: 'Nord', drop: 'South' }],
				// The other way round the category hides them.
				customFieldsFilled:
					vars.keepId === 'p1'
						? [{ fieldId: 'f1', value: '1234.5', hidden: false }]
						: [{ fieldId: 'f1', value: '7', hidden: true }],
				customFieldsKept: [
					vars.keepId === 'p1'
						? { fieldId: 'f2', keep: 'a', drop: 'b', hidden: false }
						: { fieldId: 'f2', keep: 'b', drop: 'a', hidden: true },
					...(vars.keepId === 'p1'
						? []
						: [
								{
									fieldId: 'f3',
									keep: 'x',
									drop: 'x',
									hidden: true,
								},
							]),
				],
			},
			customFields: [
				field('f1', 'Fat', 'number'),
				field('f2', 'Shelf', 'choice'),
				field('f3', 'Note', 'text'),
			],
			updateProduct: {
				...milk,
				...(vars.input as object),
				revision: 2,
			},
			mergeProducts: { id: vars.keepId },
			searchProductDatabase: [
				{
					wcpdProductId: 'w1',
					name: 'Whole milk 3.5 %',
					manufacturer: 'Dairy Ltd',
					gtin: '4001',
					imageUrl: null,
				},
			],
			productByCode: { ...milk, id: 'p2', name: 'Whole milk' },
			linkProductToWcpd: {
				...milk,
				name: 'Whole milk 3.5 %',
				manufacturer: 'Dairy Ltd',
				codes: ['4001'],
				wcpdProductId: 'w1',
				revision: 2,
			},
		});
	}),
}));

const at = (id: string) =>
	document.body.querySelector<HTMLInputElement>(`[data-testid="${id}"]`);
async function press(id: string) {
	at(id)!.click();
	await flushPromises();
}
const last = (name: string) =>
	api.ops.filter((o) => o.name === name).at(-1)?.vars;
async function open(canEdit = true) {
	const wrapper = mount(ProductEditor, {
		attachTo: document.body,
		props: {
			spaceId: 's',
			product: milk,
			canEdit,
			spaceName: 'Home',
			modules: [],
			locations: [],
		},
		global: {
			plugins: [
				[VueQueryPlugin, { queryClient: new QueryClient() }],
				i18n,
			],
			stubs: { RouterLink: RouterLinkStub },
		},
	});
	await flushPromises();
	return wrapper;
}

beforeEach(() => {
	api.ops = [];
	api.fail.clear();
	api.choice = 'dismiss';
	api.confirmed = false;
	vi.mocked(choose).mockClear();
});
afterEach(() => (document.body.innerHTML = ''));

it('only who edits the catalog can merge or link', async () => {
	await open(false);
	expect(at('merge')).toBeNull();
	expect(at('link')).toBeNull();
});

it('merges into the chosen item after showing what comes together', async () => {
	const w = await open();
	await press('merge');
	// The item itself is no choice.
	expect(
		[...document.body.querySelectorAll('[data-testid="pick-option"]')].map(
			(e) => e.textContent
		)
	).toEqual([expect.stringContaining('Whole milk')]);
	expect(at('merge-confirm')!.disabled).toBe(true);
	await press('pick-option');
	const text = document.body.textContent;
	expect(text).toContain('6 l, 2 codes, 3 bookings');
	expect(text).toContain('1 l, no code, 3 bookings');
	expect(at('merge-result')!.textContent).toContain('Result: Milk');
	expect(at('merge-result')!.textContent).toContain('7 l in stock');
	const batches = () => at('merge-batches')!.textContent;
	expect(batches()).toContain('Batch Z1: Nord stays, South is dropped.');
	await press('merge-keep-p2');
	expect(batches()).toContain('Batch Z1: South stays, Nord is dropped.');
	expect(at('merge-result')!.textContent).toContain('Result: Whole milk');
	expect(at('merge-suppliers')!.textContent).toMatch(
		/Dairy Ltd, Nord as supplier.*of Whole milk stay/
	);
	await press('merge-confirm');
	expect(last('MergeProducts')).toEqual({
		spaceId: 's',
		keepId: 'p2',
		dropId: 'p1',
	});
	expect(w.emitted('done')).toHaveLength(1);
});

it('says which custom fields are filled and which stay, for the one kept', async () => {
	await open();
	await press('merge');
	await press('pick-option');
	const said = () =>
		[...at('merge-fields')!.querySelectorAll('li')].map((e) =>
			e.textContent.trim()
		);
	expect(said()).toEqual([
		'Taken over: Fat “1,234.5”',
		'Shelf: “Top” stays, “Door” is dropped',
	]);
	await press('merge-keep-p2');
	expect(said()).toEqual([
		'Taken over, but hidden because of the category: Fat “7”',
		'Shelf: “Top” is dropped. “Door” stays, but hidden because of the category',
		'Note: “x” stays, but hidden because of the category',
	]);
});

it('says why two items cannot be merged', async () => {
	api.fail.set('MergePreview', 'BASE_UNIT');
	await open();
	await press('merge');
	await press('pick-option');
	expect(document.body.textContent).toContain(
		'The two items have different units'
	);
	expect(at('merge-confirm')!.disabled).toBe(true);
	await press('merge-back');
	expect(at('merge-search')).not.toBeNull();
});

it('links a free name and takes the name only when ticked', async () => {
	const w = await open();
	await press('link');
	expect(document.body.textContent).toContain('was created as a free name');
	expect(last('ProductDatabase')).toEqual({
		spaceId: 's',
		search: 'Milk',
		includeKnown: true,
	});
	await press('pick-option');
	await press('link-name');
	await press('link-confirm');
	expect(last('LinkProduct')).toEqual({
		spaceId: 's',
		id: 'p1',
		input: {
			gtin: '4001',
			wcpdProductId: 'w1',
			takeName: true,
			replace: false,
		},
	});
	expect(at('link-confirm')).toBeNull();
	expect(w.text()).toContain('4001');
	expect(w.get('h2').text()).toBe('Whole milk 3.5 %');
});

it('names the stock count that is in the way of a merge', () => {
	const count = { id: 'c1', name: 'Hall' };
	expect(errorText({ reason: 'IN_COUNT', count })).toContain('“Hall”');
	expect(errorText({ reason: 'IN_COUNT' })).toContain('in a stock count');
});

it('offers to merge when another item has the code', async () => {
	api.fail.set('LinkProduct', 'CODE_TAKEN');
	await open();
	await press('link');
	await press('pick-option');
	await press('link-confirm');
	expect(at('link-taken')!.textContent).toContain(
		'The code 4001 already belongs to “Whole milk”'
	);
	await press('link-merge');
	expect(at('link-search')).toBeNull();
	expect(last('MergePreview')).toEqual({
		spaceId: 's',
		keepId: 'p1',
		dropId: 'p2',
	});
});

it('asks before unsaved edits get lost', async () => {
	const w = await open();
	const name = w.get('input[required]');
	const typed = () => (name.element as HTMLInputElement).value;
	await press('merge');
	expect(choose).not.toHaveBeenCalled();
	await press('merge-cancel');

	// Closing the question changes nothing.
	await name.setValue('Oat milk');
	api.choice = 'dismiss';
	await press('merge');
	await press('link');
	expect(choose).toHaveBeenCalledTimes(2);
	expect(at('merge-search')).toBeNull();
	expect(at('link-search')).toBeNull();
	expect(typed()).toBe('Oat milk');

	api.choice = 'cancel';
	await press('merge');
	expect(at('merge-search')).not.toBeNull();
	expect(typed()).toBe('Milk');
	expect(last('UpdateProduct')).toBeUndefined();
	await press('merge-cancel');

	await name.setValue('Oat milk');
	api.choice = 'confirm';
	await press('link');
	expect(last('UpdateProduct')).toMatchObject({
		input: { name: 'Oat milk', revision: 1 },
	});
	expect(at('link-search')!.value).toBe('Oat milk');
	expect(w.emitted('done')).toBeUndefined();
});

it('goes no further when the edits cannot be saved', async () => {
	const w = await open();
	await w.get('input[required]').setValue('Oat milk');
	api.choice = 'confirm';
	api.fail.set('UpdateProduct', 'DECIMALS');
	await press('merge');
	expect(last('UpdateProduct')).toBeDefined();
	expect(at('merge-search')).toBeNull();
	expect(w.find('[role="alert"], [data-status]').exists()).toBe(true);
});

it('replaces an existing link only when confirmed', async () => {
	api.fail.set('LinkProduct', 'ALREADY_LINKED');
	await open();
	await press('link');
	await press('pick-option');
	await press('link-confirm');
	expect(api.ops.filter((o) => o.name === 'LinkProduct')).toHaveLength(1);
	expect(at('link-confirm')).not.toBeNull();
	api.confirmed = true;
	await press('link-confirm');
	expect(last('LinkProduct')).toMatchObject({ input: { replace: true } });
	expect(at('link-confirm')).toBeNull();
});

it('keeps the focus in the dialog when an item was picked', async () => {
	await open();
	await press('merge');
	at('pick-option')!.focus();
	await press('pick-option');
	const radio = document.activeElement as HTMLInputElement;
	expect(radio.type).toBe('radio');
	expect(radio.checked).toBe(true);
	await press('merge-back');
	expect(document.activeElement).toBe(at('merge-search'));
});
