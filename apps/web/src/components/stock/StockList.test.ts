import { flushPromises, mount } from '@vue/test-utils';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { createMemoryHistory, createRouter } from 'vue-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Badge } from '@wirecore/wirelayer-vue';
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
}));
vi.mock('../../lib/graphql', () => ({
	gql: vi.fn((document: TypedDocumentNode, vars: Record<string, unknown>) => {
		if (operationName(document) === 'MySettings')
			return Promise.resolve({
				mySettings: { expiryDigest: true, expiryDays: api.expiryDays },
			});
		api.stock.push(vars);
		// The server filters by search; a miss returns nothing.
		return Promise.resolve({ stock: vars.search ? [] : api.rows });
	}),
}));

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(new Date('2026-12-22T10:00:00'));
	api.stock = [];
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
		],
	});
	const wrapper = mount(StockList, {
		attachTo: document.body,
		props: {
			spaceId: 's1',
			locationId: null,
			role,
			expiry,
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
