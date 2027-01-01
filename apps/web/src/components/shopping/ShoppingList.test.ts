import { flushPromises, mount } from '@vue/test-utils';
import { VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { defineComponent, h } from 'vue';
import { beforeEach, expect, it, vi } from 'vitest';
import { formatQuantity } from '@wirestock/client';
import { toast } from '@wirecore/wirelayer-vue';
import { i18n } from '../../i18n';
import { operationName } from '../../lib/testGql';
import { SHOPPING_UNITS } from '../../lib/shopping';
import ShoppingList from './ShoppingList.vue';

const state = vi.hoisted(() => ({
	checks: [] as Record<string, unknown>[],
	adds: [] as Record<string, unknown>[],
	rows: [] as Record<string, unknown>[],
	products: [] as Record<string, unknown>[],
	kept: [] as { name: string }[],
}));
vi.mock('@wirecore/wirelayer-vue', async (importOriginal) => ({
	...(await importOriginal<object>()),
	toast: vi.fn(),
}));
vi.mock('../../lib/graphql', () => ({
	gql: vi.fn(
		(document: TypedDocumentNode, vars?: Record<string, unknown>) => {
			const name = operationName(document);
			if (name === 'CheckShoppingItem') {
				state.checks.push(vars!.input as Record<string, unknown>);
				return Promise.resolve({
					checkShoppingItem: { id: 'i1', keptSuppliers: state.kept },
				});
			}
			if (name === 'AddShoppingItem') {
				state.adds.push(vars!.input as Record<string, unknown>);
				return Promise.resolve({ addShoppingItem: { id: 'n' } });
			}
			if (name === 'ShoppingList')
				return Promise.resolve({ shoppingList: state.rows });
			return Promise.resolve({ products: state.products });
		}
	),
}));

const milk = {
	id: 'i1',
	name: 'Milk',
	quantity: '2',
	note: null,
	unit: null,
	checkedAt: null,
	revision: 1,
	product: { id: 'p1', name: 'Milk', baseUnit: 'l', shelfLifeDays: null },
};

const locations = [
	{
		id: 'l1',
		name: 'Fridge',
		parent: null,
		path: [],
		movable: false,
		type: 'fridge',
		revision: 1,
	},
];

const mountList = (role: string) =>
	mount(ShoppingList, {
		props: { spaceId: 's1', role, locations },
		global: { plugins: [VueQueryPlugin, i18n] },
	});

beforeEach(() => {
	state.checks.length = 0;
	state.adds.length = 0;
	state.rows = [milk];
	state.products = [];
	state.kept = [];
	vi.mocked(toast).mockClear();
});

it('checking off with a quantity sends receive', async () => {
	const wrapper = mountList('member');
	await flushPromises();
	await wrapper.find('[data-testid="check-off"]').trigger('click');
	await wrapper.find('[data-testid="check-location"]').setValue('l1');
	await wrapper.find('[data-testid="check-quantity"]').setValue('1,5');
	await wrapper.find('[data-testid="check-form"]').trigger('submit');
	await flushPromises();
	expect(state.checks).toHaveLength(1);
	expect(state.checks[0]).toMatchObject({
		id: 'i1',
		receive: { locationId: 'l1', quantity: '1.5' },
	});
	expect(toast).not.toHaveBeenCalled();
	expect(
		String((state.checks[0]!.receive as { movementId: string }).movementId)
	).toMatch(/^[0-9a-f-]{36}$/);
});

it('says when the batch kept another supplier', async () => {
	state.kept = [{ name: 'Nord' }];
	const wrapper = mountList('member');
	await flushPromises();
	await wrapper.find('[data-testid="check-off"]').trigger('click');
	await wrapper.find('[data-testid="check-location"]').setValue('l1');
	await wrapper.find('[data-testid="check-form"]').trigger('submit');
	await flushPromises();
	expect(vi.mocked(toast).mock.calls.at(-1)![0].description).toContain(
		'Nord'
	);
});

it('the check-off card names the item and shows its unit', async () => {
	const wrapper = mountList('member');
	await flushPromises();
	await wrapper.find('[data-testid="check-off"]').trigger('click');
	const card = wrapper.find('[data-testid="check-form"]');
	expect(card.find('h2').text()).toBe(
		i18n.global.t('shopping.checkTitle', { name: 'Milk' })
	);
	expect(card.find('[role="switch"]').exists()).toBe(true);
	expect(card.text()).toContain(i18n.global.t('shopping.receiveHint'));
	expect(card.text()).toContain('l');
});

it('checking off without receiving only marks the item', async () => {
	const wrapper = mountList('member');
	await flushPromises();
	await wrapper.find('[data-testid="check-off"]').trigger('click');
	await wrapper.find('[data-testid="check-receive"]').trigger('click');
	expect(wrapper.find('[data-testid="check-location"]').exists()).toBe(false);
	await wrapper.find('[data-testid="check-form"]').trigger('submit');
	await flushPromises();
	expect(state.checks).toEqual([{ id: 'i1' }]);
});

it('a free-text line is added with the chosen unit', async () => {
	const wrapper = mountList('member');
	await flushPromises();
	const units = wrapper
		.findAll<HTMLOptionElement>('[data-testid="shopping-unit"] option')
		.map((o) => o.element.value);
	expect(units).toEqual(['', ...SHOPPING_UNITS]);
	expect(wrapper.find('[data-testid="shopping-unit"]').text()).toContain(
		i18n.global.t('shopping.noUnit')
	);
	await wrapper.find('[data-testid="shopping-name"]').setValue('Mandarinen');
	await wrapper.find('[data-testid="shopping-quantity"]').setValue('1,5');
	await wrapper.find('[data-testid="shopping-unit"]').setValue('kg');
	await wrapper.find('form').trigger('submit');
	await flushPromises();
	expect(state.adds[0]).toMatchObject({
		name: 'Mandarinen',
		quantity: '1.5',
		unit: 'kg',
	});
});

it('a catalog product is added without a unit of its own', async () => {
	state.products = [{ id: 'p1', name: 'Milk', baseUnit: 'l' }];
	const wrapper = mountList('member');
	await flushPromises();
	await wrapper.find('[data-testid="shopping-name"]').setValue('Mil');
	await flushPromises();
	await wrapper.find('[data-testid="shopping-product"]').setValue('p1');
	expect(wrapper.find('[data-testid="shopping-unit"]').exists()).toBe(false);
	await wrapper.find('form').trigger('submit');
	await flushPromises();
	expect(state.adds[0]).toMatchObject({ productId: 'p1' });
	expect(state.adds[0]).not.toHaveProperty('unit');
});

it('lines show the quantity with the line or product unit', async () => {
	state.rows = [
		milk,
		{
			...milk,
			id: 'i2',
			name: 'Mandarinen',
			quantity: '1.5',
			unit: 'kg',
			product: null,
		},
		{ ...milk, id: 'i3', name: 'Kerzen', quantity: null, product: null },
	];
	const wrapper = mountList('member');
	await flushPromises();
	// Name and quantity are separate spans; read them as one line.
	const items = wrapper
		.findAll('[data-testid="shopping-item"]')
		.map((i) => i.text().replace(/\s+/g, ' '));
	expect(items[0]!).toContain(`Milk ${formatQuantity(2, 'l', 'en')}`);
	expect(items[1]!).toContain(
		`Mandarinen ${formatQuantity(1.5, 'kg', 'en')}`
	);
	expect(items[1]!).not.toContain('(');
	expect(items[2]!).toContain('Kerzen');
});

it('a line from a chat names the client', async () => {
	state.rows = [
		{ ...milk, clientName: 'Claude' },
		{ ...milk, id: 'i2' },
	];
	const wrapper = mountList('viewer');
	await flushPromises();
	expect(
		wrapper.findAll('[data-testid="shopping-about"]').map((a) => a.text())
	).toEqual(['via Claude']);
});

it('checked items fold away and can be cleared', async () => {
	state.rows = [
		{
			...milk,
			id: 'i9',
			name: 'Coffee',
			checkedAt: '2026-12-20T10:00:00Z',
		},
	];
	const wrapper = mountList('member');
	await flushPromises();
	expect(wrapper.text()).toContain('Coffee');
	expect(wrapper.find('[data-testid="clear-checked"]').exists()).toBe(true);
	const toggle = wrapper.find('[data-testid="toggle-checked"]');
	expect(toggle.attributes('aria-expanded')).toBe('true');
	await toggle.trigger('click');
	expect(toggle.attributes('aria-expanded')).toBe('false');
});

it('an empty list shows the dashed empty state', async () => {
	state.rows = [];
	const wrapper = mountList('member');
	await flushPromises();
	expect(wrapper.text()).toContain(i18n.global.t('shopping.none'));
	expect(wrapper.text()).toContain(i18n.global.t('shopping.emptyText'));
});

it('viewer cannot change the list', async () => {
	const wrapper = mountList('viewer');
	await flushPromises();
	expect(wrapper.text()).toContain('Milk');
	expect(wrapper.find('[data-testid="check-off"]').exists()).toBe(false);
	expect(wrapper.find('[data-testid="shopping-name"]').exists()).toBe(false);
});

it('the check-off card closes when its row disappears', async () => {
	const { useQueryClient } = await import('@tanstack/vue-query');
	let client!: ReturnType<typeof useQueryClient>;
	const wrapper = mount(
		defineComponent(() => {
			client = useQueryClient();
			return () =>
				h(ShoppingList, { spaceId: 's1', role: 'member', locations });
		}),
		{ global: { plugins: [VueQueryPlugin, i18n] } }
	);
	await flushPromises();
	await wrapper.find('[data-testid="check-off"]').trigger('click');
	expect(wrapper.find('[data-testid="check-form"]').exists()).toBe(true);
	// Checked off on another device; the list reloads without it.
	state.rows = [{ ...milk, checkedAt: '2026-12-22T10:00:00Z' }];
	await client.invalidateQueries({ queryKey: ['shopping'] });
	await flushPromises();
	expect(wrapper.find('[data-testid="check-form"]').exists()).toBe(false);
});
