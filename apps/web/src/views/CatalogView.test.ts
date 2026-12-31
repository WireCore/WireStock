import { flushPromises, mount } from '@vue/test-utils';
import { VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { computed } from 'vue';
import { beforeEach, expect, it, vi } from 'vitest';
import { confirm } from '@wirecore/wirelayer-vue';
import { i18n } from '../i18n';
import { operationName } from '../lib/testGql';
import { spaceKey } from './space/context';
import CatalogView from './CatalogView.vue';

vi.mock('@wirecore/wirelayer-vue', async (importOriginal) => ({
	...(await importOriginal<object>()),
	confirm: vi.fn(),
}));
const state = vi.hoisted(() => ({
	products: [] as unknown[],
	spaces: [] as unknown[],
}));
vi.mock('../lib/graphql', () => ({
	gql: vi.fn((document: TypedDocumentNode, vars: { id?: string }) => {
		const name = operationName(document);
		if (name === 'Space')
			return Promise.resolve({
				space: { owner: { kind: 'organization', id: 'o1' } },
			});
		if (name === 'Spaces') return Promise.resolve({ spaces: state.spaces });
		return vars.id
			? state.products.length
				? Promise.resolve({ product: { ...milk, name: 'Asked for' } })
				: Promise.reject(new Error('NOT_FOUND'))
			: Promise.resolve({ products: state.products });
	}),
}));

const milk = {
	id: 'p1',
	name: 'Milk',
	category: 'Dairy',
	baseUnit: 'l',
	codes: [],
	revision: 1,
};
const book = vi.fn();
const printLabels = vi.fn();

async function mountView(role: string, productId?: string) {
	const wrapper = mount(CatalogView, {
		props: { productId },
		global: {
			plugins: [VueQueryPlugin, i18n],
			provide: {
				[spaceKey as symbol]: {
					id: 's1',
					name: computed(() => 'Kitchen'),
					role: computed(() => role),
					manager: computed(() => role === 'manager'),
					modules: computed(() => []),
					prices: computed(() => false),
					locations: computed(() => []),
					book,
					printLabels,
				},
			},
		},
	});
	await flushPromises();
	return wrapper;
}

beforeEach(() => {
	state.products = [milk];
	state.spaces = [];
	book.mockClear();
});

it('a manager edits products', async () => {
	const wrapper = await mountView('manager');
	expect(wrapper.text()).toContain('Dairy');
	await wrapper.get('li button').trigger('click');
	expect(wrapper.find('input[type="file"]').exists()).toBe(true);
	expect(wrapper.find('form input').attributes('disabled')).toBeUndefined();
});

it('choosing another product asks before typed input is lost', async () => {
	state.products = [milk, { ...milk, id: 'p2', name: 'Butter' }];
	const wrapper = await mountView('manager');
	const choose = async (i: number) => {
		await wrapper.findAll('li button').at(i)!.trigger('click');
		await flushPromises();
		return wrapper.get('h2').text();
	};
	expect(await choose(0)).toBe('Milk');
	// Nothing typed: no question.
	expect(await choose(1)).toBe('Butter');
	expect(await choose(0)).toBe('Milk');
	expect(confirm).not.toHaveBeenCalled();
	const name = () =>
		wrapper.get<HTMLInputElement>('form input:not([type="file"])');
	await name().setValue('Mlik');
	vi.mocked(confirm).mockResolvedValueOnce(false);
	expect(await choose(1)).toBe('Milk');
	expect(name().element.value).toBe('Mlik');
	// The same one again loses nothing.
	await choose(0);
	expect(confirm).toHaveBeenCalledTimes(1);
	vi.mocked(confirm).mockResolvedValueOnce(true);
	expect(await choose(1)).toBe('Butter');
});

it('a viewer (or a read-only space) sees the catalog read-only', async () => {
	const wrapper = await mountView('viewer');
	await wrapper.get('li button').trigger('click');
	expect(wrapper.find('input[type="file"]').exists()).toBe(false);
	expect(wrapper.find('[data-testid="delete"]').exists()).toBe(false);
	expect(wrapper.find('[data-testid="scan-code"]').exists()).toBe(false);
	expect(wrapper.find('form input').attributes('disabled')).toBeDefined();
});

it('an empty catalog shows the dashed empty state with "receive"', async () => {
	state.products = [];
	const wrapper = await mountView('member');
	expect(wrapper.text()).toContain(i18n.global.t('catalog.none'));
	expect(wrapper.text()).toContain(i18n.global.t('catalog.emptyText'));
	await wrapper.get('[data-testid="empty-receive"]').trigger('click');
	expect(book).toHaveBeenCalledWith('receive');
});

it('a viewer gets the empty state without the receive action', async () => {
	state.products = [];
	const wrapper = await mountView('viewer');
	expect(wrapper.text()).toContain(i18n.global.t('catalog.none'));
	expect(wrapper.find('[data-testid="empty-receive"]').exists()).toBe(false);
});

it('opens the product of the link, and prints its label', async () => {
	const wrapper = await mountView('viewer', 'p1');
	expect(wrapper.get('h2').text()).toBe('Asked for');
	await wrapper.get('[data-testid="label-product"]').trigger('click');
	await flushPromises();
	expect(printLabels).toHaveBeenCalledWith('product', ['p1']);
	state.products = [];
	const gone = await mountView('viewer', 'p1');
	expect(gone.find('form').exists()).toBe(false);
});

it('offers the tracking of the modules in the spaces the person manages', async () => {
	const space = (module: string, myRole = 'manager', id = 'o1') => ({
		id: module,
		modules: [module],
		myRole,
		owner: { kind: 'organization', id },
	});
	state.spaces = [
		space('batches'),
		space('serials', 'member'),
		space('serials', 'manager', 'other'),
	];
	const wrapper = await mountView('manager');
	await wrapper.get('li button').trigger('click');
	expect(
		wrapper
			.get('[data-testid="tracking"]')
			.findAll('option')
			.map((o) => o.element.value)
	).toEqual(['none', 'batch']);
});
