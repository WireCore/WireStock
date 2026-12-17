import { flushPromises, mount } from '@vue/test-utils';
import { VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { expect, it, vi } from 'vitest';
import { i18n } from '../../i18n';
import { operationName } from '../../lib/testGql';
import ShoppingList from './ShoppingList.vue';

const checks = vi.hoisted(() => [] as Record<string, unknown>[]);
vi.mock('../../lib/graphql', () => ({
	gql: vi.fn(
		(document: TypedDocumentNode, vars?: Record<string, unknown>) => {
			const name = operationName(document);
			if (name === 'CheckShoppingItem') {
				checks.push(vars!.input as Record<string, unknown>);
				return Promise.resolve({ checkShoppingItem: { id: 'i1' } });
			}
			if (name === 'ShoppingList')
				return Promise.resolve({
					shoppingList: [
						{
							id: 'i1',
							name: 'Milk',
							quantity: '2',
							note: null,
							checkedAt: null,
							revision: 1,
							product: null,
						},
					],
				});
			return Promise.resolve({ products: [] });
		}
	),
}));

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

it('checking off with a quantity sends receive', async () => {
	checks.length = 0;
	const wrapper = mountList('member');
	await flushPromises();
	await wrapper.find('[data-testid="check-off"]').trigger('click');
	await wrapper.find('[data-testid="check-location"]').setValue('l1');
	await wrapper.find('[data-testid="check-quantity"]').setValue('1,5');
	await wrapper.find('[data-testid="check-form"]').trigger('submit');
	await flushPromises();
	expect(checks).toHaveLength(1);
	expect(checks[0]).toMatchObject({
		id: 'i1',
		receive: { locationId: 'l1', quantity: '1.5' },
	});
	expect(
		String((checks[0]!.receive as { movementId: string }).movementId)
	).toMatch(/^[0-9a-f-]{36}$/);
});

it('checking off without receiving only marks the item', async () => {
	checks.length = 0;
	const wrapper = mountList('member');
	await flushPromises();
	await wrapper.find('[data-testid="check-off"]').trigger('click');
	await wrapper.find('[data-testid="check-receive"]').setValue(false);
	await wrapper.find('[data-testid="check-form"]').trigger('submit');
	await flushPromises();
	expect(checks).toEqual([{ id: 'i1' }]);
});

it('viewer cannot change the list', async () => {
	const wrapper = mountList('viewer');
	await flushPromises();
	expect(wrapper.text()).toContain('Milk');
	expect(wrapper.find('[data-testid="check-off"]').exists()).toBe(false);
	expect(wrapper.find('[data-testid="shopping-name"]').exists()).toBe(false);
});
