import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { createMemoryHistory, createRouter } from 'vue-router';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { beforeEach, expect, it, vi } from 'vitest';
import { i18n } from '../i18n';
import { operationName } from '../lib/testGql';
import { useContextStore } from '../stores/context';
import SpacesView from './SpacesView.vue';

const gql = vi.fn(
	(document: TypedDocumentNode, variables?: Record<string, unknown>) => {
		if (operationName(document) === 'Spaces')
			return Promise.resolve({
				spaces: [
					{
						id: 's1',
						name: variables?.organizationId ? 'Depot' : 'Kitchen',
						mode: 'household',
						modules: [],
						timezone: 'UTC',
						owner: { kind: 'user', id: 'u1', name: 'Ada' },
						myRole: 'manager',
					},
				],
			});
		return Promise.resolve({});
	}
);
vi.mock('../lib/graphql', () => ({
	gql: (...a: Parameters<typeof gql>) => gql(...a),
}));

async function mountView() {
	const pinia = createPinia();
	setActivePinia(pinia);
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [
			{ path: '/', name: 'home', component: { template: '<i />' } },
			{ path: '/orgs', name: 'orgs', component: { template: '<i />' } },
			{
				path: '/spaces/:id',
				name: 'space',
				component: { template: '<i />' },
			},
			{
				path: '/spaces/:id/settings',
				name: 'space-settings',
				component: { template: '<i />' },
			},
			{
				path: '/spaces/:id/members',
				name: 'space-members',
				component: { template: '<i />' },
			},
		],
	});
	const wrapper = mount(SpacesView, {
		global: { plugins: [pinia, router, VueQueryPlugin, i18n] },
	});
	await flushPromises();
	return { wrapper, pinia };
}

beforeEach(() => {
	gql.mockClear();
});

it('shows the spaces of the current context', async () => {
	const { wrapper } = await mountView();
	expect(wrapper.text()).toContain('Kitchen');
	useContextStore().select({
		kind: 'organization',
		id: 'o1',
		name: 'Acme',
		role: 'admin',
	});
	await flushPromises();
	expect(wrapper.text()).toContain('Depot');
	expect(gql).toHaveBeenLastCalledWith(expect.anything(), {
		organizationId: 'o1',
	});
});

it('create dialog offers household and business', async () => {
	const { wrapper } = await mountView();
	await wrapper.find('[data-testid="new-space"]').trigger('click');
	const options = wrapper
		.findAll('[data-testid="space-form"] option')
		.map((o) => o.text());
	expect(options).toEqual(['Household', 'Business']);
});
