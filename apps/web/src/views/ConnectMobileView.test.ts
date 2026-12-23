import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import { expect, it, vi } from 'vitest';
import { i18n } from '../i18n';
import ConnectMobileView from './ConnectMobileView.vue';

const challenge = 'c'.repeat(43);
const redirectTo = 'wirestock://connect?code=abc&state=s1';

async function mountAt(url: string) {
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [
			{ path: '/connect-mobile', component: ConnectMobileView },
			{ path: '/', name: 'home', component: { template: '<i />' } },
			{
				path: '/settings',
				name: 'settings',
				component: { template: '<i />' },
			},
		],
	});
	await router.push(url);
	const wrapper = mount(ConnectMobileView, {
		global: { plugins: [router, i18n] },
	});
	await flushPromises();
	return wrapper;
}

it('connect page confirms and redirects', async () => {
	const fetch = vi.fn(() => Promise.resolve(Response.json({ redirectTo })));
	vi.stubGlobal('fetch', fetch);
	const open = vi.spyOn(window, 'open').mockReturnValue(null);
	const wrapper = await mountAt(
		`/connect-mobile?challenge=${challenge}&state=s1&redirect=${encodeURIComponent('wirestock://connect')}`
	);
	expect(wrapper.find('h1').text()).toBe('Connect the app');
	expect(fetch).not.toHaveBeenCalled();
	await wrapper.find('[data-testid="connect-confirm"]').trigger('click');
	await flushPromises();
	expect(fetch).toHaveBeenCalledWith(
		'/api/v1/mobile/codes',
		expect.objectContaining({
			method: 'POST',
			body: JSON.stringify({
				challenge,
				state: 's1',
				redirect: 'wirestock://connect',
			}),
		})
	);
	expect(open).toHaveBeenCalledWith(redirectTo, '_self');
	expect(
		wrapper.find('[data-testid="connect-open"]').attributes('href')
	).toBe(redirectTo);
	expect(wrapper.find('h1').text()).toBe('Connected');
	expect(wrapper.text()).toContain('Connected devices');
	const devices = wrapper.get('[data-testid="connect-devices"]');
	expect(devices.text()).toBe('View devices');
	expect(devices.attributes('href')).toBe('/settings');
});

it('connects without a click right after signing in for this link', async () => {
	const fetch = vi.fn(() => Promise.resolve(Response.json({ redirectTo })));
	vi.stubGlobal('fetch', fetch);
	const open = vi.spyOn(window, 'open').mockReturnValue(null);
	const url = `/connect-mobile?challenge=${challenge}&state=s1&redirect=${encodeURIComponent('wirestock://connect')}`;
	sessionStorage.setItem('wirestock.connectSignIn', 'other');
	let wrapper = await mountAt(url);
	expect(fetch).not.toHaveBeenCalled();
	expect(wrapper.find('[data-testid="connect-confirm"]').exists()).toBe(true);
	sessionStorage.setItem('wirestock.connectSignIn', 's1');
	wrapper = await mountAt(url);
	expect(fetch).toHaveBeenCalledTimes(1);
	expect(open).toHaveBeenCalledWith(redirectTo, '_self');
	expect(wrapper.find('[data-testid="connect-open"]').exists()).toBe(true);
	// Used up: a reload asks again.
	expect(sessionStorage.getItem('wirestock.connectSignIn')).toBeNull();
	vi.unstubAllGlobals();
	open.mockRestore();
});

it('connect page without the app parameters shows an error', async () => {
	const wrapper = await mountAt('/connect-mobile');
	expect(wrapper.find('[data-testid="connect-confirm"]').exists()).toBe(
		false
	);
	expect(wrapper.text()).toContain(i18n.global.t('connect.invalid'));
});
