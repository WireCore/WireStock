import { flushPromises, mount } from '@vue/test-utils';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { beforeEach, expect, it, vi } from 'vitest';
import { i18n } from '../../i18n';
import { Monitor, Smartphone } from '@lucide/vue';
import Sessions from './Sessions.vue';

const state = vi.hoisted(() => ({ confirmed: true }));
vi.mock('@wirecore/wirelayer-vue', async (importOriginal) => ({
	...(await importOriginal<typeof import('@wirecore/wirelayer-vue')>()),
	confirm: vi.fn(() => Promise.resolve(state.confirmed)),
}));

const rows = [
	{
		id: 'web1',
		kind: 'web',
		label: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
		createdAt: '2026-12-01T10:00:00.000Z',
		lastUsedAt: '2026-12-17T10:00:00.000Z',
		current: true,
	},
	{
		id: 'app1',
		kind: 'mobile',
		label: 'Pixel 9',
		createdAt: '2026-12-02T10:00:00.000Z',
		lastUsedAt: '2026-12-16T10:00:00.000Z',
		current: false,
	},
	{
		id: 'web2',
		kind: 'web',
		label: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
		createdAt: '2026-12-03T10:00:00.000Z',
		lastUsedAt: '2026-12-15T10:00:00.000Z',
		current: false,
	},
];
const fetch = vi.fn((_url: string, init?: RequestInit) =>
	Promise.resolve(
		init?.method === 'DELETE'
			? new Response(null, { status: 204 })
			: Response.json(rows)
	)
);

beforeEach(() => {
	fetch.mockClear();
	vi.stubGlobal('fetch', fetch);
});

async function mountList() {
	const wrapper = mount(Sessions, {
		global: { plugins: [VueQueryPlugin, i18n] },
	});
	await flushPromises();
	return wrapper;
}
const deletes = () =>
	fetch.mock.calls.filter(([, init]) => init?.method === 'DELETE');

it('lists the devices with their kind, last use and this device', async () => {
	const wrapper = await mountList();
	const [web, app] = wrapper.findAll('li');
	expect(web!.find('[role="img"]').attributes('aria-label')).toBe('Browser');
	// The user agent reads as browser and system; the raw one is the tooltip.
	expect(web!.text()).toContain('Firefox on Windows');
	expect(web!.find('[title^="Mozilla/5.0"]').exists()).toBe(true);
	expect(web!.text()).toContain('This device');
	// dd.mm.yyyy in every language.
	expect(web!.text()).toContain('Signed in 01.12.2026');
	expect(app!.find('[role="img"]').attributes('aria-label')).toBe('App');
	expect(app!.text()).toContain('Pixel 9');
	expect(app!.text()).toContain('Last used 16.12.2026');
	// The current session is not revocable here (signing out is in the avatar menu).
	expect(wrapper.find('[data-testid="revoke-web1"]').exists()).toBe(false);
	expect(
		wrapper.find('[data-testid="revoke-app1"]').attributes('aria-label')
	).toBe('Sign out Pixel 9');
});

it('browsers on phones get the phone icon', async () => {
	const [desktop, app, phone] = (await mountList()).findAll('li');
	expect(desktop!.findComponent(Monitor).exists()).toBe(true);
	expect(app!.findComponent(Smartphone).exists()).toBe(true);
	expect(phone!.text()).toContain('Chrome on Android');
	expect(phone!.findComponent(Smartphone).exists()).toBe(true);
	expect(phone!.find('[role="img"]').attributes('aria-label')).toBe(
		'Browser'
	);
});

it('signs a device out only after the danger confirmation', async () => {
	const { confirm } = await import('@wirecore/wirelayer-vue');
	const wrapper = await mountList();
	state.confirmed = false;
	await wrapper.find('[data-testid="revoke-app1"]').trigger('click');
	await flushPromises();
	expect(confirm).toHaveBeenCalledWith(
		expect.objectContaining({
			title: 'Sign out Pixel 9?',
			description: 'The device needs to connect again.',
			status: 'danger',
			confirmLabel: 'Sign out',
			cancelLabel: 'Cancel',
		})
	);
	expect(deletes()).toHaveLength(0);

	state.confirmed = true;
	await wrapper.find('[data-testid="revoke-app1"]').trigger('click');
	await flushPromises();
	expect(fetch).toHaveBeenCalledWith(
		'/api/v1/sessions/app1',
		expect.objectContaining({ method: 'DELETE' })
	);
});
