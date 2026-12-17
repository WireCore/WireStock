import { flushPromises, mount } from '@vue/test-utils';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { expect, it, vi } from 'vitest';
import { i18n } from '../../i18n';
import Sessions from './Sessions.vue';

const rows = [
	{
		id: 'web1',
		kind: 'web',
		label: 'Firefox',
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
];

it('connected devices lists the sessions and revokes one after confirming', async () => {
	const fetch = vi.fn((_url: string, init?: RequestInit) =>
		Promise.resolve(
			init?.method === 'DELETE'
				? new Response(null, { status: 204 })
				: Response.json(rows)
		)
	);
	vi.stubGlobal('fetch', fetch);
	vi.stubGlobal(
		'confirm',
		vi.fn(() => true)
	);
	const wrapper = mount(Sessions, {
		global: { plugins: [VueQueryPlugin, i18n] },
	});
	await flushPromises();
	expect(wrapper.text()).toContain('Pixel 9');
	expect(wrapper.text()).toContain(i18n.global.t('sessions.current'));
	// The current session is not revocable here (signing out is elsewhere).
	expect(wrapper.find('[data-testid="revoke-web1"]').exists()).toBe(false);
	await wrapper.find('[data-testid="revoke-app1"]').trigger('click');
	await flushPromises();
	expect(confirm).toHaveBeenCalled();
	expect(fetch).toHaveBeenCalledWith(
		'/api/v1/sessions/app1',
		expect.objectContaining({ method: 'DELETE' })
	);
});
