import { flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { createMemoryHistory, createRouter } from 'vue-router';
import { expect, it, vi } from 'vitest';
import { i18n } from '../i18n';
import OrgsView from './OrgsView.vue';

const create = vi.hoisted(() =>
	vi.fn(() => Promise.resolve({ data: { id: 'o2' }, error: null }))
);
vi.mock('../lib/authClient', () => ({
	authClient: { organization: { create } },
}));
vi.mock('../lib/graphql', () => ({
	gql: vi.fn(() =>
		Promise.resolve({
			me: {
				id: 'u1',
				name: 'Ada',
				email: 'ada@example.org',
				isInstanceAdmin: false,
				twoFactorEnabled: true,
				organizations: [
					{
						role: 'owner',
						organization: { id: 'o1', name: 'Acme', slug: 'acme' },
					},
				],
			},
		})
	),
}));

it('lists organisations and creates one', async () => {
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [
			{ path: '/:p(.*)*', name: 'org', component: { template: '<i />' } },
		],
	});
	const wrapper = mount(OrgsView, {
		global: { plugins: [createPinia(), router, VueQueryPlugin, i18n] },
	});
	await flushPromises();
	expect(wrapper.text()).toContain('Acme');
	await wrapper.find('form input').setValue('Globex Inc');
	await wrapper.find('form').trigger('submit');
	await flushPromises();
	expect(create).toHaveBeenCalledWith({
		name: 'Globex Inc',
		slug: expect.stringMatching(/^globex-inc-[a-z0-9]+$/) as string,
	});
});
