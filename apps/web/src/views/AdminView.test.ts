import { flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { createMemoryHistory, createRouter } from 'vue-router';
import { expect, it, vi } from 'vitest';
import { Switch } from '@wirecore/wirelayer-vue';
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
const users = [
	{
		id: 'u2',
		name: 'Bob Lee',
		email: 'bob@example.org',
		role: null,
		twoFactorEnabled: false,
	},
];
const fetch = vi.fn((url: string, init?: RequestInit) =>
	Promise.resolve(
		Response.json(
			url === '/api/v1/admin/users'
				? users
				: url === '/api/v1/instance'
					? { require2fa: true, smtp: false }
					: init?.method === 'POST'
						? { link: `https://ws.test${url}` }
						: {}
		)
	)
);
vi.stubGlobal('fetch', fetch);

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

it('shows the users, security and the instance invitation for admins', async () => {
	isInstanceAdmin = true;
	const wrapper = await mountView();
	expect(wrapper.find('h1').text()).toBe('Administration');
	expect(wrapper.findAll('h2').map((h) => h.text())).toEqual([
		'Users',
		'Security',
		'Invite to the instance',
	]);
	const user = wrapper.get('[data-testid="admin-users"] li');
	expect(user.text()).toContain('Bob Lee');
	expect(user.text()).toContain('bob@example.org');
	expect(user.text()).toContain('BL');
	expect(wrapper.findComponent(Switch).props('checked')).toBe(true);
	expect(wrapper.find('input[type="email"]').attributes('placeholder')).toBe(
		'name@example.com'
	);
});

it('reset password shows the link to copy below the user', async () => {
	isInstanceAdmin = true;
	const wrapper = await mountView();
	const reset = wrapper.get('[data-testid="admin-users"] li button');
	expect(reset.text()).toBe('Reset password');
	expect(reset.attributes('aria-label')).toBe(
		'Reset the password of Bob Lee'
	);
	await reset.trigger('click');
	await flushPromises();
	expect(
		wrapper.get<HTMLInputElement>('[data-testid="admin-users"] li input')
			.element.value
	).toBe('https://ws.test/api/v1/admin/users/u2/reset-link');
});
