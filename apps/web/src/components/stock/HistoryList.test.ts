import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import { VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { beforeEach, expect, it, vi } from 'vitest';
import { formatQuantity } from '@wirestock/client';
import { i18n } from '../../i18n';
import { operationName } from '../../lib/testGql';
import HistoryList from './HistoryList.vue';

const state = vi.hoisted(() => ({ movements: [] as unknown[] }));
vi.mock('../../lib/graphql', () => ({
	gql: vi.fn((document: TypedDocumentNode) =>
		Promise.resolve(
			operationName(document) === 'MovementUsers'
				? {
						movementUsers: [
							{ id: 'u1', name: 'Ada Lovelace' },
							{ id: 'u2', name: 'Bob' },
						],
					}
				: { movements: state.movements }
		)
	),
}));

const consume = {
	id: 'm1',
	type: 'consume',
	quantity: '-1',
	note: 'for the cake',
	userId: 'u2',
	user: { id: 'u2', name: 'Bob' },
	occurredAt: '2026-12-17T10:00:00Z',
	product: { id: 'p', name: 'Milk', baseUnit: 'l' },
	fromLocation: { id: 'l1', name: 'Fridge' },
	toLocation: null,
};
const move = {
	...consume,
	id: 'm2',
	type: 'move',
	quantity: '2',
	note: null,
	user: { id: 'u1', name: 'Ada Lovelace' },
	toLocation: { id: 'l2', name: 'Cellar' },
};

const mountList = () =>
	mount(HistoryList, {
		props: { spaceId: 's', locations: [], meId: 'u1' },
		global: { plugins: [VueQueryPlugin, i18n] },
	});

beforeEach(() => {
	state.movements = [consume, move];
});

it('history is a table with booking, item, place, quantity, person, time', async () => {
	const wrapper = mountList();
	await flushPromises();
	const t = i18n.global.t;
	expect(wrapper.findAll('thead th').map((th) => th.text())).toEqual([
		t('history.type'),
		t('history.product'),
		t('history.location'),
		t('history.quantity'),
		t('history.person'),
		t('history.time'),
	]);
	const [first, second] = wrapper.findAll('tbody tr');
	expect(first!.text()).toContain(t('history.types.consume'));
	expect(first!.text()).toContain('Milk');
	expect(first!.text()).toContain('Fridge');
	expect(first!.text()).toContain('Bob');
	expect(first!.text()).toContain('for the cake');
	expect(second!.text()).toContain('Fridge → Cellar');
	// Own bookings read "You", with the avatar initials.
	expect(second!.text()).toContain(t('history.you'));
	expect(second!.text()).toContain('AL');
});

it('the quantity is signed with a typographic minus', async () => {
	const wrapper = mountList();
	await flushPromises();
	const [first, second] = wrapper.findAll('tbody tr');
	expect(first!.text()).toContain(formatQuantity(-1, 'l', 'en'));
	expect(first!.text()).toContain('\u22121');
	expect(first!.text()).not.toContain('-1');
	expect(second!.text()).toContain(formatQuantity(2, 'l', 'en'));
});

it('a count reads +n for a gain and ±0 without a change', async () => {
	state.movements = [
		{ ...move, id: 'a1', type: 'adjust', quantity: '3', toLocation: null },
		{ ...move, id: 'a2', type: 'adjust', quantity: '-2', toLocation: null },
		{ ...move, id: 'a3', type: 'adjust', quantity: '0', toLocation: null },
		{ ...consume, id: 'e1', type: 'empty', quantity: '0' },
	];
	const wrapper = mountList();
	await flushPromises();
	const cells = wrapper
		.findAll('tbody tr')
		.map((tr) => tr.findAll('td')[3]!.text());
	expect(cells).toEqual(['+3 l', '\u22122 l', '±0 l', '±0 l']);
});

it('a correction of a stock count is named as such and leads to it', async () => {
	state.movements = [
		{ ...move, type: 'adjust', quantity: '-2', countSessionId: 'c1' },
	];
	const wrapper = mount(HistoryList, {
		props: { spaceId: 's', locations: [], meId: 'u1' },
		global: {
			plugins: [VueQueryPlugin, i18n],
			stubs: {
				RouterLink: {
					props: ['to'],
					template: '<a :data-to="JSON.stringify(to)"><slot /></a>',
				},
			},
		},
	});
	await flushPromises();
	const link = wrapper.get('[data-testid="history-count"]');
	expect(link.text()).toBe('Stock count');
	expect(JSON.parse(link.attributes('data-to')!)).toEqual({
		name: 'space-count',
		params: { id: 's', countId: 'c1' },
	});
});

it('a receipt of an order names supplier and delivery note and leads there', async () => {
	const receipt = {
		deliveryNote: '88213' as string | null,
		orderId: 'o1',
		orderNumber: 'B-2026-031',
		supplierName: 'Nordfisch',
	};
	state.movements = [
		{ ...move, type: 'receive', receipt },
		{
			...move,
			id: 'm3',
			type: 'receive',
			receipt: { ...receipt, deliveryNote: null },
		},
	];
	const wrapper = mount(HistoryList, {
		props: { spaceId: 's', locations: [], meId: 'u1' },
		global: {
			plugins: [VueQueryPlugin, i18n],
			stubs: {
				RouterLink: {
					props: ['to'],
					template: '<a :data-to="JSON.stringify(to)"><slot /></a>',
				},
			},
		},
	});
	await flushPromises();
	const links = wrapper.findAll('[data-testid="history-receipt"]');
	expect(links.map((l) => l.text())).toEqual([
		'Nordfisch, Delivery note 88213',
		'Nordfisch, Order B-2026-031',
	]);
	expect(JSON.parse(links[0]!.attributes('data-to')!)).toEqual({
		name: 'space-order',
		params: { id: 's', orderId: 'o1' },
	});
});

it('offers every booking user as filter', async () => {
	const wrapper = mountList();
	await flushPromises();
	const options = wrapper.find('[data-testid="filter-user"]').text();
	expect(options).toContain(i18n.global.t('history.you'));
	expect(options).toContain('Bob');
});

it('no bookings show the dashed empty state', async () => {
	state.movements = [];
	const wrapper = mountList();
	await flushPromises();
	expect(wrapper.text()).toContain(i18n.global.t('history.empty'));
	expect(wrapper.text()).toContain(i18n.global.t('history.emptyText'));
	expect(wrapper.find('table').exists()).toBe(false);
});

it('a booking in a unit names it, except a count and without the module', async () => {
	const unit = { unitName: 'Karton', unitQuantity: '2' };
	const product = { ...move.product, baseUnit: 'pcs' };
	state.movements = [
		{ ...move, ...unit, product, type: 'receive', quantity: '240' },
		{ ...consume, ...unit, product, quantity: '-240' },
		{ ...move, ...unit, id: 'a', product, type: 'adjust', quantity: '-3' },
	];
	const cells = async (units: boolean) => {
		const wrapper = mount(HistoryList, {
			props: { spaceId: 's', locations: [], meId: 'u1', units },
			global: { plugins: [VueQueryPlugin, i18n] },
		});
		await flushPromises();
		return wrapper
			.findAll('tbody tr')
			.map((tr) => tr.findAll('td')[3]!.text());
	};
	expect(await cells(true)).toEqual([
		'2 Karton (240 pcs)',
		'\u22122 Karton (240 pcs)',
		'\u22123 pcs',
	]);
	expect(await cells(false)).toEqual([
		'240 pcs',
		'\u2212240 pcs',
		'\u22123 pcs',
	]);
});

it('an opening reads "Opened" with the amount', async () => {
	state.movements = [
		{ ...move, id: 'o', type: 'open', quantity: '1', toLocation: null },
	];
	const wrapper = mountList();
	await flushPromises();
	const line = wrapper.find('tbody tr');
	expect(line.text()).toContain('Opened');
	expect(line.text()).toContain('1 l');
	expect(line.find('svg').exists()).toBe(true);
});

it('names the batch of a booking, several with their amounts', async () => {
	const lot = (code: string) => ({ id: code, code, kind: 'batch' });
	state.movements = [
		{ ...consume, parts: [{ lot: lot('L1'), quantity: '1' }] },
		{
			...consume,
			id: 'm3',
			quantity: '-5',
			parts: [
				{ lot: lot('L1'), quantity: '1.2' },
				{ lot: lot('L1'), quantity: '3' },
				{ lot: null, quantity: '0.8' },
			],
		},
		{ ...consume, id: 'm4', parts: [{ lot: null, quantity: '1' }] },
		{
			...consume,
			id: 'm5',
			product: { ...consume.product, tracking: 'serial' },
			parts: [
				{ lot: { ...lot('S1'), kind: 'serial' }, quantity: '1' },
				{ lot: null, quantity: '2' },
			],
		},
	];
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [
			{
				path: '/s/:id/batches/:lotId',
				name: 'space-batch',
				component: {},
			},
			{
				path: '/s/:id/devices/:lotId',
				name: 'space-device',
				component: {},
			},
		],
	});
	const wrapper = mount(HistoryList, {
		props: { spaceId: 's', locations: [], meId: 'u1' },
		global: { plugins: [VueQueryPlugin, i18n, router] },
	});
	await flushPromises();
	const [one, two, none, serial] = wrapper
		.findAll('tbody tr')
		.map((r) => r.text().replace(/\s+/g, ' '));
	expect(one).toContain('Batch L1');
	expect(one).not.toContain('L1: ');
	expect(two).toContain('Batch L1: 4.2 l');
	expect(two).toContain('without a batch: 0.8 l');
	expect(none).not.toContain('batch');
	expect(serial).toContain('without a serial number: 2 l');
	expect(wrapper.get('tbody a').attributes('href')).toBe('/s/s/batches/L1');
});

it('giving numbers to goods in stock is no correction', async () => {
	const lot = { id: 'A', code: 'A', kind: 'serial' };
	state.movements = [
		// Counted by hand, and it was there.
		{
			...move,
			id: 'right',
			type: 'adjust',
			quantity: '0',
			parts: [{ lot, quantity: '0' }],
		},
		{
			...move,
			type: 'adjust',
			quantity: '0',
			parts: [
				{ lot: null, quantity: '-1' },
				{ lot, quantity: '1' },
			],
		},
	];
	const wrapper = mount(HistoryList, {
		props: { spaceId: 's', locations: [], meId: 'u1' },
		global: {
			plugins: [VueQueryPlugin, i18n],
			stubs: { RouterLink: true },
		},
	});
	await flushPromises();
	const [right, naming] = wrapper.findAll('tbody tr').map((r) => r.text());
	expect(right).toContain(i18n.global.t('history.types.adjust'));
	expect(naming).toContain(i18n.global.t('history.types.identify'));
});

it('a booking of many devices shows a few, the others on request', async () => {
	state.movements = [
		{
			...consume,
			quantity: '-7',
			parts: [1, 2, 3, 4, 5, 6, 7].map((n) => ({
				lot: { id: `S${n}`, code: `S${n}`, kind: 'serial' },
				quantity: '1',
			})),
		},
	];
	const wrapper = mount(HistoryList, {
		props: { spaceId: 's', locations: [], meId: 'u1' },
		global: {
			plugins: [VueQueryPlugin, i18n],
			stubs: { RouterLink: { template: '<a><slot /></a>' } },
		},
	});
	await flushPromises();
	const shown = () => wrapper.findAll('[data-testid="history-lot"]');
	expect(shown().map((l) => l.text())).toEqual(
		[1, 2, 3, 4, 5].map((n) => `Serial number S${n}`)
	);
	const more = wrapper.get('[data-testid="history-more-lots"]');
	expect(more.text()).toBe('Show 2 more');
	await more.trigger('click');
	expect(shown()).toHaveLength(7);
	expect(wrapper.find('[data-testid="history-more-lots"]').exists()).toBe(
		false
	);
});
