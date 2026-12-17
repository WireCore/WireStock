import { flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { createMemoryHistory, createRouter } from 'vue-router';
import { expect, it, vi } from 'vitest';
import { i18n } from '../i18n';
import AdminView from './AdminView.vue';

let isInstanceAdmin = false;
vi.mock('../lib/graphql', () => ({
	gql: vi.fn(() =>
		Promise.resolve({
			me: {
				id: 'u1',
				name: 'Ada',
				email: 'ada@example.org',
				isInstanceAdmin,
				twoFactorEnabled: true,
				organizations: [],
			},
		})
	),
}));
vi.stubGlobal(
	'fetch',
	vi.fn(() =>
		Promise.resolve(
			new Response(JSON.stringify([]), {
				status: 200,
				headers: { 'content-type': 'application/json' },
			})
		)
	)
);

async function mountView() {
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [{ path: '/:p(.*)*', component: { template: '<i />' } }],
	});
	const wrapper = mount(AdminView, {
		global: { plugins: [createPinia(), router, VueQueryPlugin, i18n] },
	});
	await flushPromises();
	return wrapper;
}

it('not reachable for non-admins', async () => {
	isInstanceAdmin = false;
	const wrapper = await mountView();
	expect(wrapper.find('[data-testid="admin-users"]').exists()).toBe(false);
	expect(wrapper.text()).toContain('administrators');
});

it('shows the user list for admins', async () => {
	isInstanceAdmin = true;
	const wrapper = await mountView();
	expect(wrapper.find('[data-testid="admin-users"]').exists()).toBe(true);
});
