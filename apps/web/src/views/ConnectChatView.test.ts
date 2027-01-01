import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { i18n } from '../i18n';
import ConnectChatView from './ConnectChatView.vue';

vi.mock('../lib/graphql', () => ({
	gql: vi.fn(() =>
		Promise.resolve({ me: { id: 'u1', email: 'jana@example.test' } })
	),
}));

const claude = 'https://claude.ai/oauth/mcp-oauth-client-metadata';
const back = 'https://claude.ai/api/mcp/auth_callback';
const question = (over: Record<string, string> = {}) =>
	new URLSearchParams({
		client_id: claude,
		redirect_uri: back,
		scope: 'stock:read stock:write offline_access',
		exp: '1',
		sig: 'a+b/c=',
		...over,
	}).toString();

let consent: () => Response;
let name: () => Response;
const fetch = vi.fn((url: string) =>
	Promise.resolve(url.includes('/name') ? name() : consent())
);
const open = vi.spyOn(window, 'open').mockReturnValue(null);

beforeEach(() => {
	fetch.mockClear();
	open.mockClear();
	vi.stubGlobal('fetch', fetch);
	name = () => Response.json({ name: 'Claude' });
	consent = () => Response.json({ redirect: true, url: `${back}?code=c1` });
});
afterEach(() => window.history.replaceState(null, '', '/'));

async function mountAt(search: string) {
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [
			{ path: '/connect-chat', component: ConnectChatView },
			{ path: '/', name: 'home', component: { template: '<i />' } },
		],
	});
	window.history.replaceState(null, '', `/connect-chat?${search}`);
	await router.push(`/connect-chat?${search}`);
	const wrapper = mount(ConnectChatView, {
		global: { plugins: [router, VueQueryPlugin, i18n] },
	});
	await flushPromises();
	return wrapper;
}
const decisions = () =>
	(fetch.mock.calls as unknown as [string, RequestInit][])
		.filter(([url]) => url === '/api/auth/oauth2/consent')
		.map(
			([, init]) =>
				JSON.parse(init.body as string) as Record<string, unknown>
		);

it('names the client, its hosts and the account, and allows only on a click', async () => {
	const wrapper = await mountAt(question());
	expect(wrapper.get('h1').text()).toBe('Claude wants to access WireStock');
	expect(wrapper.text()).toContain('Signed in as jana@example.test');
	const hosts = wrapper.get('[data-testid="chat-hosts"]').findAll('dd');
	expect(hosts.map((h) => h.text())).toEqual(['claude.ai', 'claude.ai']);
	expect(wrapper.find('[data-testid="chat-local"]').exists()).toBe(false);
	const [read, write] = wrapper.findAll('input[type="checkbox"]');
	expect((read!.element as HTMLInputElement).checked).toBe(true);
	expect((write!.element as HTMLInputElement).checked).toBe(false);
	expect((write!.element as HTMLInputElement).disabled).toBe(false);
	expect(decisions()).toEqual([]);

	await wrapper.get('[data-testid="chat-allow"]').trigger('click');
	await flushPromises();
	expect(decisions()).toEqual([
		{ accept: true, oauth_query: question(), write: false },
	]);
	expect(open).toHaveBeenCalledWith(`${back}?code=c1`, '_self');
});

it('lets it book only when that is ticked too', async () => {
	const wrapper = await mountAt(question());
	// What the client does before a booking is its own doing.
	expect(wrapper.text()).toContain('is told to ask before every booking');
	await wrapper.get('[data-testid="chat-write"]').trigger('click');
	await wrapper.get('[data-testid="chat-allow"]').trigger('click');
	await flushPromises();
	expect(decisions()).toEqual([
		{ accept: true, oauth_query: question(), write: true },
	]);
});

it('does not offer booking to a client that asks for reading only', async () => {
	const wrapper = await mountAt(
		question({ scope: 'stock:read offline_access' })
	);
	const [, write] = wrapper.findAll('input[type="checkbox"]');
	expect((write!.element as HTMLInputElement).disabled).toBe(true);
	expect(wrapper.text()).toContain('Claude did not ask for this');
	expect(wrapper.text()).not.toContain('before every booking');
});

it('refuses, and goes back to the client', async () => {
	consent = () =>
		Response.json({ redirect: true, url: `${back}?error=access_denied` });
	const wrapper = await mountAt(question());
	await wrapper.get('[data-testid="chat-deny"]').trigger('click');
	await flushPromises();
	expect(decisions()).toEqual([
		{ accept: false, oauth_query: question(), write: false },
	]);
	expect(open).toHaveBeenCalledWith(`${back}?error=access_denied`, '_self');
});

it('without the right to read there is nothing to allow', async () => {
	const wrapper = await mountAt(question());
	await wrapper.get('[data-testid="chat-read"]').trigger('click');
	await flushPromises();
	expect(
		wrapper.get('[data-testid="chat-allow"]').attributes('disabled')
	).toBeDefined();
});

it.each([
	['http://localhost:4100/callback', 'http://localhost:4100'],
	['http://127.0.0.1/callback', 'http://127.0.0.1'],
	['http://[::1]:4100/callback', 'http://[::1]:4100'],
	['https://localhost:4100/callback', 'localhost:4100'],
	['https://app.localhost/callback', 'app.localhost'],
	['https://127.0.0.2/callback', '127.0.0.2'],
	['https://[::1]/callback', '[::1]'],
	['chatapp://callback', 'chatapp://callback'],
	// Not Anthropic's host, but a program that took the scheme.
	['chatapp://claude.ai/callback', 'chatapp://claude.ai'],
])(
	'warns when the access goes to a program on the computer: %s',
	async (redirect_uri, shown) => {
		const wrapper = await mountAt(question({ redirect_uri }));
		expect(wrapper.find('[data-testid="chat-local"]').exists()).toBe(true);
		const [, back] = wrapper
			.get('[data-testid="chat-hosts"]')
			.findAll('dd');
		expect(back!.text()).toBe(shown);
	}
);

it('starts the request over after the sign-in', async () => {
	const request = Buffer.from('client_id=a&state=ü?').toString('base64url');
	await mountAt(`request=${request}`);
	expect(open).toHaveBeenCalledTimes(1);
	expect(open.mock.calls[0]![0]).toMatch(
		/^\/api\/auth\/oauth2\/authorize\?client_id=a&state=/
	);
	expect(fetch).not.toHaveBeenCalled();
});

it.each([
	['error=invalid_client', 'could not load'],
	['error=invalid_redirect', 'has not registered'],
	['error=invalid_scope', 'does not offer'],
	['error=temporarily_unavailable', 'Too many requests'],
	['error=%3Cb%3Eanything', 'has expired or is incomplete'],
	['', 'has expired or is incomplete'],
	['request=%25', 'has expired or is incomplete'],
	[
		new URLSearchParams({ client_id: claude, sig: 'x' }).toString(),
		'has expired or is incomplete',
	],
])('says why it cannot connect: %s', async (search, text) => {
	const wrapper = await mountAt(search);
	expect(wrapper.get('h1').text()).toBe('Cannot connect');
	expect(wrapper.get('[data-testid="chat-failed"]').text()).toContain(text);
	expect(wrapper.find('[data-testid="chat-allow"]').exists()).toBe(false);
	expect(open).not.toHaveBeenCalled();
});

it('shows a failure for an unknown client and an expired question', async () => {
	name = () => Response.json({ code: 'NOT_FOUND' }, { status: 404 });
	const unknown = await mountAt(question());
	expect(unknown.find('[data-testid="chat-failed"]').exists()).toBe(true);
	unknown.unmount();

	name = () => Response.json({ name: '' });
	consent = () => Response.json({ error: 'x' }, { status: 400 });
	const wrapper = await mountAt(question({ client_id: `${claude}2` }));
	expect(wrapper.get('h1').text()).toContain('A chat client');
	await wrapper.get('[data-testid="chat-allow"]').trigger('click');
	await flushPromises();
	expect(wrapper.get('[data-testid="chat-failed"]').text()).toContain(
		'has expired'
	);
	expect(open).not.toHaveBeenCalled();
});
