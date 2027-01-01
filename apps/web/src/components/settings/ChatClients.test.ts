import { flushPromises, mount } from '@vue/test-utils';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { beforeEach, expect, it, vi } from 'vitest';
import { confirm } from '@wirecore/wirelayer-vue';
import { i18n } from '../../i18n';
import ChatClients from './ChatClients.vue';

const state = vi.hoisted(() => ({ confirmed: true }));
vi.mock('@wirecore/wirelayer-vue', async (importOriginal) => ({
	...(await importOriginal<typeof import('@wirecore/wirelayer-vue')>()),
	confirm: vi.fn(() => Promise.resolve(state.confirmed)),
}));

const connected = {
	canWrite: true,
	clients: [
		{
			id: 'c1',
			name: 'Claude',
			host: 'claude.ai',
			write: true,
			createdAt: '2026-12-01T10:00:00.000Z',
			lastUsedAt: '2026-12-18T10:44:00.000Z',
		},
		{
			id: 'c2',
			name: '',
			host: 'chat.example',
			write: false,
			createdAt: '2026-12-01T10:00:00.000Z',
			lastUsedAt: null,
		},
	],
	calls: [
		{
			id: 'q1',
			tool: 'get_stock',
			client: 'Claude',
			details: null,
			at: '2026-12-18T10:44:00.000Z',
		},
	],
};
let answer: object;
const fetch = vi.fn((_url: string, init?: RequestInit) =>
	Promise.resolve(
		init?.method === 'DELETE' || init?.method === 'PATCH'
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
	answer = { canWrite: true, clients: [], calls: [] };
	const wrapper = await mountList();
	expect(wrapper.text()).toContain('No chat client connected yet.');
	expect(wrapper.text()).toContain('No calls yet.');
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

const rightOf = (wrapper: Awaited<ReturnType<typeof mountList>>, id: string) =>
	wrapper.get<HTMLSelectElement>(`select[data-testid="chat-right-${id}"]`);
const switched = () =>
	fetch.mock.calls
		.filter(([, init]) => init?.method === 'PATCH')
		.map(([url, init]) => [
			url,
			JSON.parse(init!.body as string) as object,
		]);

it('lets a client book only after a question, and ends it without one', async () => {
	const wrapper = await mountList();
	const claude = rightOf(wrapper, 'c1');
	const other = rightOf(wrapper, 'c2');
	expect(other.attributes('aria-label')).toBe('Rights of chat.example');
	expect([claude.element.value, other.element.value]).toEqual([
		'write',
		'read',
	]);

	state.confirmed = false;
	await other.setValue('write');
	await flushPromises();
	expect(switched()).toEqual([]);
	// It shows what is stored, not what was not confirmed.
	expect(rightOf(wrapper, 'c2').element.value).toBe('read');

	state.confirmed = true;
	await rightOf(wrapper, 'c2').setValue('write');
	await flushPromises();
	expect(switched()).toEqual([['/api/v1/chat-clients/c2', { write: true }]]);

	state.confirmed = false;
	await rightOf(wrapper, 'c1').setValue('read');
	await flushPromises();
	expect(switched()[1]).toEqual([
		'/api/v1/chat-clients/c1',
		{ write: false },
	]);
});

it('names the checked host before a client may book', async () => {
	// Any client can call itself Claude.
	answer = {
		...connected,
		clients: [
			{ ...connected.clients[0], host: 'evil.example', write: false },
		],
	};
	const wrapper = await mountList();
	await rightOf(wrapper, 'c1').setValue('write');
	await flushPromises();
	expect(vi.mocked(confirm).mock.lastCall![0].description).toContain(
		'evil.example'
	);
});

it('offers no booking where the instance does not allow it', async () => {
	answer = { ...connected, canWrite: false };
	const wrapper = await mountList();
	expect(wrapper.find('select').exists()).toBe(false);
	expect(
		wrapper.findAll('[data-testid="chat-client"]').map((c) => c.text())
	).toEqual([
		expect.stringContaining('Read only'),
		expect.stringContaining('Read only'),
	]);
});

it('says what was booked, what was refused, and nothing about reading', async () => {
	const details = {
		product: '<b>Milk</b>',
		quantity: 2,
		unit: 'liters',
		location: 'Fridge',
	};
	const call = (id: number, tool: string, details: object | null) => ({
		...connected.calls[0],
		id: String(id),
		tool,
		details,
	});
	answer = {
		...connected,
		calls: [
			call(1, 'book_movement', { ...details, type: 'consume' }),
			call(2, 'book_movement', { ...details, type: 'receive' }),
			call(3, 'book_movement', {
				...details,
				type: 'move',
				toLocation: 'Cellar',
			}),
			call(4, 'book_movement', {
				...details,
				type: 'consume',
				repeated: true,
			}),
			call(5, 'book_movement', {
				type: 'consume',
				product: 'Milk',
				quantity: 99,
				refused: 'REFUSED',
			}),
			call(6, 'book_movement', { refused: 'READ_ONLY' }),
			call(7, 'book_movement', { refused: 'FAILED' }),
			call(8, 'add_to_shopping_list', {
				product: 'Milk',
				quantity: 4,
				unit: 'liters',
			}),
			call(9, 'add_to_shopping_list', { product: 'Salt', exists: true }),
			call(10, 'get_stock', null),
		],
	};
	const wrapper = await mountList();
	expect(
		wrapper.findAll('[data-testid="chat-what"]').map((w) => w.text())
	).toEqual([
		'2 liters <b>Milk</b> used, Fridge',
		'2 liters <b>Milk</b> received, Fridge',
		'2 liters <b>Milk</b> moved, Fridge → Cellar',
		'Repeated, booked only once: 2 liters <b>Milk</b> used, Fridge',
		'Refused: use, 99 Milk',
		'Refused, may only read',
		'Error, possibly done all the same',
		'4 liters Milk on the shopping list',
		'Was on the shopping list already: Salt',
		'–',
	]);
});
