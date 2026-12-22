import { flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { createMemoryHistory, createRouter } from 'vue-router';
import { expect, it, vi } from 'vitest';
import { i18n } from '../i18n';
import { operationName } from '../lib/testGql';
import CatalogView from './CatalogView.vue';

let readOnlyReason: string | null = null;
vi.mock('../lib/graphql', () => ({
	gql: vi.fn((document: TypedDocumentNode) =>
		Promise.resolve(
			operationName(document) === 'Space'
				? {
						space: {
							id: 's1',
							name: 'Kitchen',
							myRole: 'manager',
							readOnlyReason,
						},
					}
				: {
						products: [
							{
								id: 'p1',
								name: 'Milk',
								baseUnit: 'l',
								codes: [],
								revision: 1,
							},
						],
					}
		)
	),
}));

async function mountView() {
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [{ path: '/spaces/:id/catalog', component: CatalogView }],
	});
	await router.push('/spaces/s1/catalog');
	const wrapper = mount(CatalogView, {
		global: { plugins: [createPinia(), router, VueQueryPlugin, i18n] },
	});
	await flushPromises();
	await wrapper.get('li button').trigger('click');
	return wrapper;
}

it('a manager edits products, but not in a read-only space', async () => {
	let wrapper = await mountView();
	expect(wrapper.find('input[type="file"]').exists()).toBe(true);
	readOnlyReason = 'SUSPENDED';
	wrapper = await mountView();
	expect(wrapper.find('input[type="file"]').exists()).toBe(false);
	expect(wrapper.find('form input').attributes('disabled')).toBeDefined();
	readOnlyReason = null;
});
