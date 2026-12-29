import { flushPromises, mount } from '@vue/test-utils';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { i18n } from '../../i18n';
import { operationName } from '../../lib/testGql';
import ProductEditor from './ProductEditor.vue';

const api = vi.hoisted(() => ({
	ops: [] as { name: string; vars: Record<string, unknown> }[],
	/// Reasons by operation.
	fail: new Map<string, string>(),
}));
const milk = {
	id: 'p1',
	name: 'Milk',
	baseUnit: 'l',
	codes: [] as string[],
	units: [],
	revision: 1,
};
const usage = (id: string, name: string, stock: string, codes: number) => ({
	product: { id, name, baseUnit: 'l' },
	stock,
	codes,
	movements: 3,
});
vi.mock('../../lib/graphql', () => ({
	gql: vi.fn((document: TypedDocumentNode, vars: Record<string, unknown>) => {
		const name = operationName(document);
		api.ops.push({ name, vars });
		const reason = api.fail.get(name);
		if (reason)
			return Promise.reject(Object.assign(new Error('x'), { reason }));
		return Promise.resolve({
			products: [milk, { ...milk, id: 'p2', name: 'Whole milk' }],
			mergePreview: {
				keep: usage('p1', 'Milk', '6', 2),
				drop: usage('p2', 'Whole milk', '1', 0),
				result: usage('p1', 'Milk', '7', 2),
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
		},
	});
	await flushPromises();
	return wrapper;
}

beforeEach(() => {
	api.ops = [];
	api.fail.clear();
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
	await press('merge-keep-p2');
	expect(at('merge-result')!.textContent).toContain('Result: Whole milk');
	await press('merge-confirm');
	expect(last('MergeProducts')).toEqual({
		spaceId: 's',
		keepId: 'p2',
		dropId: 'p1',
	});
	expect(w.emitted('done')).toHaveLength(1);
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
		input: { gtin: '4001', wcpdProductId: 'w1', takeName: true },
	});
	expect(at('link-confirm')).toBeNull();
	expect(w.text()).toContain('4001');
	expect(w.get('h2').text()).toBe('Whole milk 3.5 %');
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
