import { flushPromises, mount } from '@vue/test-utils';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { computed } from 'vue';
import { beforeEach, expect, it, vi } from 'vitest';
import { i18n } from '../i18n';
import { spaceKey } from './space/context';
import CatalogView from './CatalogView.vue';

const state = vi.hoisted(() => ({ products: [] as unknown[] }));
vi.mock('../lib/graphql', () => ({
	gql: vi.fn((_: unknown, vars: { id?: string }) =>
		vars.id
			? state.products.length
				? Promise.resolve({ product: { ...milk, name: 'Asked for' } })
				: Promise.reject(new Error('NOT_FOUND'))
			: Promise.resolve({ products: state.products })
	),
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
	book.mockClear();
});

it('a manager edits products', async () => {
	const wrapper = await mountView('manager');
	expect(wrapper.text()).toContain('Dairy');
	await wrapper.get('li button').trigger('click');
	expect(wrapper.find('input[type="file"]').exists()).toBe(true);
	expect(wrapper.find('form input').attributes('disabled')).toBeUndefined();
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
