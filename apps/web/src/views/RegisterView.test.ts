import { flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';
import { expect, it, vi } from 'vitest';
import { i18n } from '../i18n';
import RegisterView from './RegisterView.vue';

vi.mock('../lib/authClient', () => ({ authClient: {} }));

async function mountAt(path: string) {
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [
			{ path: '/register', name: 'register', component: RegisterView },
			{ path: '/login', name: 'login', component: { template: '<i />' } },
		],
	});
	await router.push(path);
	const wrapper = mount(RegisterView, {
		global: { plugins: [createPinia(), router, i18n] },
	});
	await flushPromises();
	return wrapper;
}

it('register prefills the invited e-mail', async () => {
	const fetch = vi.fn<(url: string) => Promise<Response>>(async () =>
		Response.json({ email: 'carol@example.com', kind: 'organization' })
	);
	vi.stubGlobal('fetch', fetch);
	const wrapper = await mountAt('/register?invite=tok1');

	expect(fetch.mock.calls[0]?.[0]).toBe('/api/v1/invites/tok1');
	const input = wrapper.find<HTMLInputElement>('input[type="email"]');
	expect(input.element.value).toBe('carol@example.com');
	expect(input.element.disabled).toBe(true);
	// An existing account signs in and comes back to accept.
	expect(wrapper.find('a').attributes('href')).toBe(
		'/login?to=/org-invite/tok1'
	);
});

it('register names an invalid invitation', async () => {
	vi.stubGlobal(
		'fetch',
		vi.fn(async () => Response.json({ code: 'NOT_FOUND' }, { status: 404 }))
	);
	const wrapper = await mountAt('/register?invite=gone');
	expect(wrapper.find('form').exists()).toBe(false);
	expect(wrapper.text()).toContain(i18n.global.t('auth.invalidInvite'));
});

it('titles the invalid invitation and offers the way back', async () => {
	vi.stubGlobal(
		'fetch',
		vi.fn(async () => Response.json({ code: 'NOT_FOUND' }, { status: 404 }))
	);
	const wrapper = await mountAt('/register?invite=gone');
	expect(wrapper.text()).toContain(i18n.global.t('auth.invalidInviteTitle'));
	expect(wrapper.find('button').text()).toBe(i18n.global.t('auth.toLogin'));
});
