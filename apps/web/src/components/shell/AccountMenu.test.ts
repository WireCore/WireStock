import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { createMemoryHistory, createRouter } from 'vue-router';
import { expect, it, vi } from 'vitest';
import { i18n } from '../../i18n';
import { authClient } from '../../lib/authClient';
import { queryClient } from '../../lib/queryClient';
import { useContextStore } from '../../stores/context';
import AccountMenu from './AccountMenu.vue';

vi.mock('../../lib/graphql', () => ({
	gql: vi.fn(async () => ({ me: { id: 'u1', name: 'Ada Lovelace' } })),
}));
vi.mock('../../lib/authClient', () => ({
	authClient: { signOut: vi.fn(async () => ({})) },
}));

it('the avatar menu offers settings and signs out', async () => {
	const pinia = createPinia();
	setActivePinia(pinia);
	const context = useContextStore();
	context.restore('u1', [{ id: 'o1', name: 'Acme', role: 'admin' }]);
	context.select({ kind: 'organization', id: 'o1', name: 'Acme', role: '' });
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [
			{ path: '/', name: 'home', component: {} },
			{ path: '/login', name: 'login', component: {} },
			{ path: '/settings', name: 'settings', component: {} },
		],
	});
	await router.push('/');
	const wrapper = mount(AccountMenu, {
		attachTo: document.body,
		global: { plugins: [pinia, router, VueQueryPlugin, i18n] },
	});
	await flushPromises();

	const trigger = wrapper.get('button');
	expect(trigger.attributes('aria-label')).toBe('Account of Ada Lovelace');
	expect(trigger.text()).toBe('AL');
	await trigger.trigger('click');
	await flushPromises();
	const items = [...document.querySelectorAll('[role="menuitem"]')];
	expect(items.map((i) => i.textContent?.trim())).toEqual([
		'Settings',
		'Sign out',
	]);

	queryClient.setQueryData(['me'], { me: { id: 'u1' } });
	(items[1] as HTMLElement).click();
	await flushPromises();
	expect(authClient.signOut).toHaveBeenCalled();
	// resetUserState: the chosen context is dropped.
	expect(context.current).toEqual({ kind: 'personal' });
	// resetUserState: the next user never sees this user's cached data.
	expect(queryClient.getQueryData(['me'])).toBeUndefined();
	expect(router.currentRoute.value.name).toBe('login');
	wrapper.unmount();
});
