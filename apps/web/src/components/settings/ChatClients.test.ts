import { flushPromises, mount } from '@vue/test-utils';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { beforeEach, expect, it, vi } from 'vitest';
import { i18n } from '../../i18n';
import ChatClients from './ChatClients.vue';

const state = vi.hoisted(() => ({ confirmed: true }));
vi.mock('@wirecore/wirelayer-vue', async (importOriginal) => ({
	...(await importOriginal<typeof import('@wirecore/wirelayer-vue')>()),
	confirm: vi.fn(() => Promise.resolve(state.confirmed)),
}));

const connected = {
	clients: [
		{
			id: 'c1',
			name: 'Claude',
			host: 'claude.ai',
			createdAt: '2026-12-01T10:00:00.000Z',
			lastUsedAt: '2026-12-18T10:44:00.000Z',
		},
		{
			id: 'c2',
			name: '',
			host: 'chat.example',
			createdAt: '2026-12-01T10:00:00.000Z',
			lastUsedAt: null,
		},
	],
	calls: [
		{
			id: 'q1',
			tool: 'get_stock',
			client: 'Claude',
			at: '2026-12-18T10:44:00.000Z',
		},
	],
};
let answer: object;
const fetch = vi.fn((_url: string, init?: RequestInit) =>
	Promise.resolve(
		init?.method === 'DELETE'
			? new Response(null, { status: 204 })
			: Response.json(answer)
	)
);

beforeEach(() => {
	answer = connected;
	fetch.mockClear();
	vi.stubGlobal('fetch', fetch);
});

async function mountList() {
	const wrapper = mount(ChatClients, {
		props: { url: 'https://stock.example.test/mcp' },
		global: { plugins: [VueQueryPlugin, i18n] },
	});
	await flushPromises();
	return wrapper;
}

it('lists the clients, the address and the last queries', async () => {
	const wrapper = await mountList();
	const [claude, unnamed] = wrapper.findAll('[data-testid="chat-client"]');
	expect(claude!.text()).toContain('Claude');
	expect(claude!.text()).toContain('claude.ai · Last used 12/18/2026, ');
	expect(claude!.text()).toContain('Read');
	expect(unnamed!.text()).toContain('chat.example');
	expect(unnamed!.text()).toContain('Not used yet');
	expect(
		(wrapper.get('[data-testid="mcp-url"]').element as HTMLInputElement)
			.value
	).toBe('https://stock.example.test/mcp');
	expect(wrapper.get('[data-testid="chat-calls"]').text()).toContain(
		'get_stock'
	);
});

it('says so when nothing is connected or asked yet', async () => {
	answer = { clients: [], calls: [] };
	const wrapper = await mountList();
	expect(wrapper.text()).toContain('No chat client connected yet.');
	expect(wrapper.text()).toContain('No queries yet.');
});

it('revokes only after the danger confirmation', async () => {
	const wrapper = await mountList();
	const revoke = wrapper.get('[data-testid="revoke-chat-c1"]');
	expect(revoke.attributes('aria-label')).toBe('Revoke the access of Claude');
	const deletes = () =>
		fetch.mock.calls.filter(([, init]) => init?.method === 'DELETE');
	state.confirmed = false;
	await revoke.trigger('click');
	await flushPromises();
	expect(deletes()).toHaveLength(0);
	state.confirmed = true;
	await revoke.trigger('click');
	await flushPromises();
	expect(deletes().map(([url]) => url)).toEqual(['/api/v1/chat-clients/c1']);
});
