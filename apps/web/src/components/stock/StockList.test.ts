import { flushPromises, mount } from '@vue/test-utils';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { createMemoryHistory, createRouter } from 'vue-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Badge, toast } from '@wirecore/wirelayer-vue';
import { i18n } from '../../i18n';
import { operationName } from '../../lib/testGql';
import StockList from './StockList.vue';
import type { StockRow } from './types';

const row = (
	id: string,
	name: string,
	expiresOn: string | null,
	quantity = '2'
): StockRow => ({
	id,
	expiresOn,
	quantity,
	needsReview: false,
	updatedAt: '2026-12-17T10:00:00Z',
	product: { id: `p${id}`, name, baseUnit: 'l', shelfLifeDays: 5 },
	location: { id: 'l1', name: 'Fridge' },
});

const api = vi.hoisted(() => ({
	stock: [] as Record<string, unknown>[],
	rows: [] as unknown[],
	expiryDays: 3,
	ops: [] as { name: string; vars: Record<string, unknown> }[],
	/// Product ids with an open shopping line.
	listed: [] as string[],
	fail: '',
	skipped: [] as string[],
	/// Holds back the answer for the timeline.
	timeline: null as Promise<void> | null,
}));
vi.mock('@wirecore/wirelayer-vue', async (importOriginal) => ({
	...(await importOriginal<typeof import('@wirecore/wirelayer-vue')>()),
	toast: vi.fn(),
}));
vi.mock('../../lib/graphql', () => ({
	gql: vi.fn((document: TypedDocumentNode, vars: Record<string, unknown>) => {
		if (operationName(document) === 'MySettings')
			return Promise.resolve({
				mySettings: { expiryDigest: true, expiryDays: api.expiryDays },
			});
		const name = operationName(document);
		if (name !== 'Stock') {
			api.ops.push({ name, vars });
			if (api.fail === name) {
				api.fail = '';
				return Promise.reject(new Error('down'));
			}
			const { items } = (vars.input ?? {}) as { items?: unknown[] };
			return Promise.resolve({
				shoppingList: api.listed.map((id) => ({ product: { id } })),
				moveStock: {
					movements: (items ?? []).slice(api.skipped.length),
					skippedStockItemIds: api.skipped,
				},
			});
		}
		api.stock.push(vars);
		if (vars.expiringWithinDays === 14 && api.timeline)
			return api.timeline.then(() => ({ stock: [] }));
		// The server filters by search; a miss returns nothing.
		return Promise.resolve({ stock: vars.search ? [] : api.rows });
	}),
}));

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(new Date('2026-12-22T10:00:00'));
	api.stock = [];
	api.ops = [];
	api.listed = [];
	api.skipped = [];
	api.timeline = null;
	api.fail = '';
	vi.mocked(toast).mockClear();
	api.expiryDays = 3;
	api.rows = [row('i1', 'Milk', '2026-12-20')];
});
afterEach(() => {
	vi.useRealTimers();
	document.body.innerHTML = '';
});

async function mountList(
	role: string,
	expiry = true,
	queryClient = new QueryClient()
) {
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [
			{ path: '/spaces/:id', name: 'space', component: {} },
			{
				path: '/spaces/:id/locations/:locationId',
				name: 'space-location',
				component: {},
			},
			{
				path: '/spaces/:id/batches/:lotId',
				name: 'space-batch',
				component: {},
			},
		],
	});
	const wrapper = mount(StockList, {
		attachTo: document.body,
		props: {
			spaceId: 's1',
			locationId: null,
			role,
			expiry,
			shopping: true,
			spaceName: 'Home',
			locations: [
				{
					id: 'l1',
					name: 'Fridge',
					type: 'fridge',
					movable: false,
					revision: 1,
				},
			],
		},
		global: {
			plugins: [[VueQueryPlugin, { queryClient }], i18n, router],
		},
	});
	await flushPromises();
	return wrapper;
}

const listCalls = () => api.stock.filter((v) => v.expiringWithinDays !== 14);

it('expiring filter uses the expiryDays setting', async () => {
	api.expiryDays = 5;
	const wrapper = await mountList('member');
	expect(listCalls().at(-1)!.expiringWithinDays).toBeUndefined();
	await wrapper.find('[data-testid="expiring"]').trigger('click');
	await flushPromises();
	expect(listCalls().at(-1)).toMatchObject({ expiringWithinDays: 5 });
});

it('expiry badges follow expiryDays, including the boundary day', async () => {
	api.rows = [
		row('a', 'Salmon', '2026-12-20'),
		row('b', 'Yoghurt', '2026-12-25'), // 3 days: soon
		row('c', 'Butter', '2026-12-26'), // 4 days: plain
		row('d', 'Rice', null),
	];
	const wrapper = await mountList('member');
	const badges = wrapper
		.findAllComponents(Badge)
		.map((b) => [b.props('variant'), b.text()]);
	expect(badges).toEqual([
		['danger', expect.stringMatching(/^12\/20\/2026\s*\(expired\)$/)],
		['warn', expect.stringMatching(/^12\/25\/2026\s*\(expiring soon\)$/)],
	]);
	expect(wrapper.find('tbody').text()).toContain('12/26/2026');
	expect(wrapper.find('tbody').text()).not.toContain('2026-12-26');
});

it('a negative quantity shows the check badge and a typographic minus', async () => {
	api.rows = [row('a', 'Eggs', null, '-2')];
	const wrapper = await mountList('member');
	const cell = wrapper.find('tbody').text();
	expect(cell).toContain('\u22122 l');
	expect(cell).toContain('Check count');
});

it('the timeline shows expired and soon items, default sort is best-before', async () => {
	api.rows = [row('a', 'Salmon', '2026-12-20')];
	const wrapper = await mountList('member');
	expect(api.stock.some((v) => v.expiringWithinDays === 14)).toBe(true);
	expect(listCalls()[0]).toMatchObject({ sort: 'EXPIRES_ON' });
	const item = wrapper.find('[data-testid="timeline-item"]');
	expect(item.text()).toContain('Salmon');
	expect(item.text()).toContain('expired 2 days ago');
});

it('viewer sees no booking controls, a member the button and the menu', async () => {
	const viewer = await mountList('viewer');
	expect(viewer.text()).toContain('Milk');
	expect(viewer.find('[data-testid="consume"]').exists()).toBe(false);
	expect(viewer.find('[data-testid="more"]').exists()).toBe(false);
	expect(viewer.find('thead').text()).not.toContain('Book');
	viewer.unmount();

	const member = await mountList('member');
	expect(member.find('thead').text()).toContain('Book');
	const consume = member.find('[data-testid="consume"]');
	expect(consume.attributes('aria-label')).toBe('Use Milk');
	await consume.trigger('click');
	expect(member.emitted('book')![0]![0]).toBe('consume');
	const more = member.find('[data-testid="more"]');
	expect(more.attributes('aria-label')).toBe('More bookings for Milk');
	await more.trigger('click');
	await flushPromises();
	const items = [...document.querySelectorAll('[role="menuitem"]')];
	expect(items.map((i) => i.textContent?.trim())).toEqual([
		'Mark as opened',
		'Move',
		'Count',
		'Mark empty',
	]);
	(items[3] as HTMLElement).click();
	await flushPromises();
	expect(member.emitted('book')![1]![0]).toBe('empty');
	expect((member.emitted('book')![1]![1] as StockRow).id).toBe('i1');
});

it('a space without the expiry module has no expiry column, timeline or filter', async () => {
	api.rows = [row('a', 'Cable ties', '2026-12-20', '-20')];
	const wrapper = await mountList('member', false);
	expect(wrapper.find('thead').text()).not.toContain('Best before');
	expect(wrapper.find('[data-testid="timeline-item"]').exists()).toBe(false);
	expect(wrapper.find('[data-testid="expiring"]').exists()).toBe(false);
	expect(api.stock.some((v) => v.expiringWithinDays === 14)).toBe(false);
	expect(api.stock[0]).toMatchObject({ sort: 'NAME' });
	const sorts = wrapper.findAll('select').at(-1)!.findAll('option');
	expect(sorts.map((o) => o.text())).toEqual(['Name', 'Changed']);
	expect(wrapper.find('tbody').text()).toContain('Check count');
});

it('an empty space shows the empty state with its actions', async () => {
	api.rows = [];
	const member = await mountList('member');
	expect(member.text()).toContain('Nothing in stock here');
	// There are locations already: no "add locations first".
	expect(member.text()).toContain('Put something in stock here right away.');
	expect(member.text()).not.toContain('Add locations first');
	expect(member.find('[data-testid="empty-new-location"]').exists()).toBe(
		false
	);
	await member.find('[data-testid="empty-receive"]').trigger('click');
	expect(member.emitted('book')![0]).toEqual(['receive']);
	member.unmount();

	const manager = await mountList('manager');
	await manager.find('[data-testid="empty-new-location"]').trigger('click');
	await flushPromises();
	expect(
		document.body.querySelector('[role="dialog"]')?.textContent
	).toContain('New location in Home');
	manager.unmount();

	const viewer = await mountList('viewer');
	expect(viewer.text()).toContain('Nothing in stock here');
	expect(viewer.find('button').exists()).toBe(false);
});

it('a search without hits shows a short message, not the empty state', async () => {
	const wrapper = await mountList('member');
	await wrapper.find('[data-testid="search"]').setValue('xyz');
	await flushPromises();
	expect(wrapper.text()).toContain('No matches.');
	expect(wrapper.text()).not.toContain('Nothing in stock here');
	expect(wrapper.find('[data-testid="search"]').exists()).toBe(true);
});

it('"today" moves on with a refetch, e.g. past midnight', async () => {
	api.rows = [row('a', 'Yoghurt', '2026-12-26')]; // 4 days: plain
	const queryClient = new QueryClient();
	const wrapper = await mountList('member', true, queryClient);
	expect(wrapper.findAllComponents(Badge)).toHaveLength(0);
	vi.setSystemTime(new Date('2026-12-23T00:05:00'));
	await queryClient.refetchQueries({ queryKey: ['stock'] });
	await flushPromises();
	// 3 days now: soon.
	expect(
		wrapper.findAllComponents(Badge).map((b) => b.props('variant'))
	).toEqual(['warn']);
});

const menuOf = async (wrapper: Awaited<ReturnType<typeof mountList>>) => {
	await wrapper.find('[data-testid="more"]').trigger('click');
	await flushPromises();
	return [...document.querySelectorAll('[role="menuitem"]')].map((i) =>
		i.textContent?.trim()
	);
};

it('an opened row says when, in the list and on the timeline by its new date', async () => {
	api.rows = [
		{ ...row('a', 'Yoghurt', '2026-12-24'), openedOn: '2026-12-21' },
	];
	const wrapper = await mountList('member');
	const badges = wrapper
		.findAllComponents(Badge)
		.map((b) => [b.props('variant'), b.text()]);
	expect(badges).toEqual([
		['warn', expect.stringContaining('12/24/2026')],
		['info', 'opened 12/21'],
	]);
	expect(wrapper.find('[data-testid="timeline-item"]').text()).toContain(
		'in 2 days'
	);
	// Opened already.
	expect(await menuOf(wrapper)).not.toContain('Mark as opened');
});

it('stays a table for screen readers when the rows stack', async () => {
	const queryClient = new QueryClient();
	const wrapper = await mountList('member', true, queryClient);
	api.rows = [row('i1', 'Milk', null), row('i2', 'Rice', null)];
	await queryClient.refetchQueries({ queryKey: ['stock'] });
	await flushPromises();
	expect(wrapper.find('table').attributes('role')).toBe('table');
	const rows = wrapper.findAll('tbody tr');
	expect(rows).toHaveLength(2);
	for (const r of rows) {
		expect(r.attributes('role')).toBe('row');
		expect(r.find('td').attributes('role')).toBe('cell');
	}
	expect(wrapper.find('th').attributes('role')).toBe('columnheader');
});

it('nothing to open in a negative row', async () => {
	api.rows = [row('a', 'Eggs', null, '-2')];
	expect(await menuOf(await mountList('member'))).not.toContain(
		'Mark as opened'
	);
});

it('without the expiry module only what is opened already says so', async () => {
	api.rows = [
		{ ...row('a', 'Yoghurt', '2026-12-24'), openedOn: '2026-12-21' },
		row('b', 'Milk', '2026-12-24'),
	];
	const wrapper = await mountList('member', false);
	const rows = wrapper.findAll('tbody tr').map((r) => r.text());
	expect(rows[0]).toContain('opened 12/21');
	expect(rows[1]).not.toContain('opened');
	expect(wrapper.text()).not.toContain('12/24');
	await wrapper.findAll('[data-testid="more"]')[1]!.trigger('click');
	await flushPromises();
	expect(document.body.textContent).toContain('Mark empty');
	expect(document.body.textContent).not.toContain('Mark as opened');
});

type List = Awaited<ReturnType<typeof mountList>>;
const ticks = (w: List) => w.findAll('tbody input[type="checkbox"]');
const bodyButton = (id: string) =>
	document.body.querySelector<HTMLElement>(`[data-testid="${id}"]`);
async function press(id: string) {
	bodyButton(id)!.click();
	await flushPromises();
}
const three = () => [
	row('a', 'Milk', null),
	{
		...row('b', 'Milk', '2026-12-30'),
		product: row('a', 'Milk', null).product,
	},
	row('c', 'Rice', null),
];

it('ticks rows, all of them in the header, and ends with search or filter', async () => {
	api.rows = three();
	const w = await mountList('member');
	expect(bodyButton('action-bar')).toBeNull();
	await ticks(w)[0]!.trigger('click');
	expect(bodyButton('action-bar')!.textContent).toContain('1 selected');
	await w.get('thead input[type="checkbox"]').trigger('click');
	expect(bodyButton('action-bar')!.textContent).toContain('3 selected');
	await w.get('[data-testid="expiring"]').trigger('click');
	await flushPromises();
	expect(bodyButton('action-bar')).toBeNull();
	await w.get('[data-testid="select-all"]').trigger('click');
	expect(bodyButton('action-bar')!.textContent).toContain('3 selected');
	await w.get('[data-testid="search"]').setValue('x');
	await flushPromises();
	expect(bodyButton('action-bar')).toBeNull();
});

it('offers each role its actions only', async () => {
	expect(ticks(await mountList('viewer'))).toHaveLength(0);
	document.body.innerHTML = '';
	const member = await mountList('member');
	await ticks(member)[0]!.trigger('click');
	expect(bodyButton('bulk-open-move')).not.toBeNull();
	expect(bodyButton('bulk-shopping')).not.toBeNull();
	expect(bodyButton('bulk-open-edit')).toBeNull();
	await member.setProps({ role: 'manager', shopping: false });
	expect(bodyButton('bulk-open-edit')).not.toBeNull();
	expect(bodyButton('bulk-shopping')).toBeNull();
});

it('prints one label per ticked product', async () => {
	api.rows = three();
	const w = await mountList('member');
	await w.get('thead input[type="checkbox"]').trigger('click');
	await press('bulk-labels');
	const [milk, , rice] = three().map((r) => r.product.id);
	expect(w.emitted('labels')).toEqual([[[milk, rice]]]);
});

it('moves the ticked rows, a retry with the same movement ids', async () => {
	api.rows = three();
	api.skipped = ['c'];
	api.fail = 'MoveStock';
	const w = await mountList('member');
	await w.get('thead input[type="checkbox"]').trigger('click');
	await press('bulk-open-move');
	expect(document.body.textContent).toContain('Move 3 entries');
	const target = bodyButton('bulk-target') as HTMLSelectElement;
	target.value = 'l1';
	target.dispatchEvent(new Event('change', { bubbles: true }));
	await flushPromises();
	await press('bulk-move');
	expect(document.body.textContent).toContain('Moving failed');
	await press('bulk-move');
	const [first, second] = api.ops.map((o) => o.vars.input) as {
		toLocationId: string;
		items: { stockItemId: string }[];
	}[];
	expect(first!.toLocationId).toBe('l1');
	expect(first!.items.map((i) => i.stockItemId)).toEqual(['a', 'b', 'c']);
	expect(second).toEqual(first);
	expect(toast).toHaveBeenCalledWith({
		type: 'success',
		title: '2 entries moved.',
		description: '1 skipped: no stock, negative or already there.',
	});
	expect(bodyButton('action-bar')).toBeNull();
});

it('the move dialog is gone for good when the last row moved away', async () => {
	api.rows = [row('a', 'Milk', null)];
	const queryClient = new QueryClient();
	const w = await mountList('member', true, queryClient);
	await ticks(w)[0]!.trigger('click');
	await press('bulk-open-move');
	const target = bodyButton('bulk-target') as HTMLSelectElement;
	target.value = 'l1';
	target.dispatchEvent(new Event('change', { bubbles: true }));
	await flushPromises();
	api.rows = [];
	let answer = () => {};
	api.timeline = new Promise((resolve) => (answer = resolve));
	await press('bulk-move');
	expect(w.text()).toContain('Nothing in stock here');
	answer();
	await flushPromises();
	api.timeline = null;
	api.rows = [row('b', 'Rice', null)];
	await queryClient.invalidateQueries();
	await flushPromises();
	expect(ticks(w)).toHaveLength(1);
	expect(bodyButton('bulk-target')).toBeNull();
});

it('edits each product once and sends only what was typed', async () => {
	api.rows = three();
	const w = await mountList('manager');
	await w.get('thead input[type="checkbox"]').trigger('click');
	await press('bulk-open-edit');
	expect(document.body.textContent).toContain('Edit 2 items');
	const save = bodyButton('bulk-save') as HTMLButtonElement;
	expect(save.disabled).toBe(true);
	const tags = bodyButton('bulk-tags') as HTMLInputElement;
	tags.value = ' cold, , fresh';
	tags.dispatchEvent(new Event('input', { bubbles: true }));
	await flushPromises();
	await press('bulk-save');
	expect(api.ops).toEqual([
		{
			name: 'UpdateProducts',
			vars: {
				spaceId: 's1',
				ids: ['pa', 'pc'],
				input: {
					category: '',
					addTags: ['cold', 'fresh'],
					manufacturer: '',
				},
			},
		},
	]);
	expect(bodyButton('action-bar')).toBeNull();
});

it('puts ticked products on the shopping list unless they are on it', async () => {
	api.rows = three();
	api.listed = ['pa'];
	const w = await mountList('member');
	await w.get('thead input[type="checkbox"]').trigger('click');
	await press('bulk-shopping');
	expect(
		api.ops
			.filter((o) => o.name === 'AddShoppingItem')
			.map((o) => (o.vars.input as { productId: string }).productId)
	).toEqual(['pc']);
	expect(toast).toHaveBeenCalledWith({
		type: 'success',
		title: '1 item put on the shopping list.',
		description: '1 item was already on it.',
	});
});

it('sends no more than 200 rows at once', async () => {
	api.rows = Array.from({ length: 201 }, (_, i) => row(`r${i}`, 'X', null));
	const w = await mountList('member');
	await w.get('thead input[type="checkbox"]').trigger('click');
	await press('bulk-open-move');
	expect(bodyButton('bulk-target')).toBeNull();
	expect(toast).toHaveBeenCalledWith(
		expect.objectContaining({ type: 'error' })
	);
});

const batch = (code: string, expiresOn: string | null = null) => ({
	id: `lot-${code}`,
	code,
	kind: 'batch' as const,
	expiresOn,
});
const tracked = (id: string, more: Partial<StockRow> = {}): StockRow => {
	const plain = row(id, 'Salmon', null);
	return {
		...plain,
		product: { ...plain.product, tracking: 'batch' },
		...more,
	};
};

it('shows the batch of a row, with its date where the row has none', async () => {
	api.rows = [
		tracked('a', { lot: batch('L1', '2026-12-20') }),
		tracked('b', { needsReview: true }),
		row('c', 'Rice', null),
	];
	const wrapper = await mountList('member');
	const [first, second, third] = wrapper.findAll('tbody tr');
	const link = first!.get('a');
	expect(link.text()).toBe('Batch L1');
	expect(link.attributes('href')).toBe('/spaces/s1/batches/lot-L1');
	expect(first!.text()).toContain('12/20/2026');
	expect(first!.text()).toContain('(expired)');
	// Two batches of a product are told apart.
	expect(first!.html()).toContain('Salmon, Batch L1, Fridge');
	expect(second!.text()).toContain('without a batch');
	expect(third!.text()).not.toContain('batch');
	// Says what the mark means and what to do.
	expect(wrapper.get('[data-testid="review-text"]').text()).toContain(
		'Count these items'
	);
});

it('without tracked products nothing new shows', async () => {
	api.rows = [row('a', 'Eggs', null, '-2')];
	const wrapper = await mountList('member');
	expect(wrapper.find('[data-testid="review-text"]').exists()).toBe(false);
	await wrapper.get('[data-testid="more"]').trigger('click');
	await flushPromises();
	expect(document.body.textContent).not.toContain('Oldest first');
});

it('a tracked product can be taken out oldest first', async () => {
	api.rows = [tracked('a', { lot: batch('L1') })];
	const wrapper = await mountList('member');
	await wrapper.get('[data-testid="more"]').trigger('click');
	await flushPromises();
	const item = [...document.querySelectorAll('[role="menuitem"]')].find((i) =>
		i.textContent?.includes('Oldest first')
	) as HTMLElement;
	item.click();
	await flushPromises();
	expect(wrapper.emitted('book')).toMatchObject([
		['consume', { id: 'a' }, 'oldest'],
	]);
});
