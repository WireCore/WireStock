import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { formatQuantity } from '@wirestock/client';
import { i18n } from '../../i18n';
import { operationName } from '../../lib/testGql';
import HistoryList from './HistoryList.vue';

type Vars = Record<string, unknown>;
const state = vi.hoisted(() => ({
	movements: [] as unknown[],
	asked: [] as Record<string, unknown>[],
	fails: false,
}));
const named = (
	items: { id: string; name: string }[],
	{ ids, search }: Vars
) => ({
	items: items.filter(
		(i) =>
			(!ids || (ids as string[]).includes(i.id)) &&
			(!search || i.name.includes(search as string))
	),
	hasMore: false,
});
vi.mock('../../lib/graphql', () => ({
	gql: vi.fn((document: TypedDocumentNode, vars: Vars) => {
		const name = operationName(document);
		if (name === 'MovementUsers')
			return Promise.resolve({
				movementUsers: [
					{ id: 'u1', name: 'Ada Lovelace' },
					{ id: 'u2', name: 'Bob' },
				],
			});
		if (name === 'MovementProducts')
			return Promise.resolve({
				movementProducts: named([{ id: 'p', name: 'Milk' }], vars),
			});
		if (name === 'MovementProjects')
			return Promise.resolve({
				movementProjects: named(
					[{ id: 'pr', name: 'Neubau, P-1' }],
					vars
				),
			});
		state.asked.push(vars);
		if (state.fails) return Promise.reject(new Error('offline'));
		const from = vars.before
			? state.movements.findIndex(
					(m) => (m as { id: string }).id === vars.before
				) + 1
			: 0;
		return Promise.resolve({
			movements: state.movements.slice(
				from,
				from + (vars.take as number)
			),
		});
	}),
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

const page = { template: '<i />' };
async function mountList(props: object = {}, query = '') {
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [
			{ path: '/s/:id/history', component: page },
			{
				path: '/s/:id/batches/:lotId',
				name: 'space-batch',
				component: page,
			},
			{
				path: '/s/:id/devices/:lotId',
				name: 'space-device',
				component: page,
			},
			{
				path: '/s/:id/orders/:orderId',
				name: 'space-order',
				component: page,
			},
			{
				path: '/s/:id/counts/:countId',
				name: 'space-count',
				component: page,
			},
			{
				path: '/s/:id/projects/:projectId',
				name: 'space-project',
				component: page,
			},
		],
	});
	await router.push(`/s/s/history${query}`);
	const queryClient = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	const wrapper = mount(HistoryList, {
		attachTo: document.body,
		props: { spaceId: 's', locations: [], meId: 'u1', ...props },
		global: { plugins: [[VueQueryPlugin, { queryClient }], i18n, router] },
	});
	await flushPromises();
	return Object.assign(wrapper, { router });
}
const id = (name: string) => `[data-testid="${name}"]`;

beforeEach(() => {
	state.movements = [consume, move];
	state.asked = [];
	state.fails = false;
	document.body.innerHTML = '';
});

it('history is a table with booking, item, place, quantity, person, time', async () => {
	const wrapper = await mountList();
	const t = i18n.global.t;
	expect(wrapper.findAll('thead th').map((th) => th.text())).toEqual([
		t('history.type'),
		t('history.product'),
		t('history.location'),
		t('history.quantity'),
		t('history.reference'),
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
	const wrapper = await mountList();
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
	const wrapper = await mountList();
	const cells = wrapper
		.findAll('tbody tr')
		.map((tr) => tr.findAll('td')[3]!.text());
	expect(cells).toEqual(['+3 l', '\u22122 l', '±0 l', '±0 l']);
});

it('a correction of a stock count is named as such and leads to it', async () => {
	state.movements = [
		{ ...move, type: 'adjust', quantity: '-2', countSessionId: 'c1' },
	];
	const wrapper = await mountList();
	const link = wrapper.get('[data-testid="history-count"]');
	expect(link.text()).toBe('Stock count');
	expect(link.attributes('href')).toBe('/s/s/counts/c1');
});

it('a booking from a chat names the client, as text', async () => {
	state.movements = [
		{ ...consume, clientName: '<b>Claude</b>' },
		{ ...consume, id: 'm9', clientName: null },
	];
	const wrapper = await mountList();
	expect(
		wrapper.findAll('[data-testid="history-client"]').map((c) => c.text())
	).toEqual(['via <b>Claude</b>']);
	// The person booked it.
	expect(wrapper.get('tbody tr').text()).toContain('Bob');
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
	const wrapper = await mountList();
	const links = wrapper.findAll('[data-testid="history-receipt"]');
	expect(links.map((l) => l.text())).toEqual([
		'Nordfisch, Order B-2026-031, Delivery note 88213',
		'Nordfisch, Order B-2026-031',
	]);
	expect(links[0]!.attributes('href')).toBe('/s/s/orders/o1');
});

it('offers every booking user as filter', async () => {
	const wrapper = await mountList();
	const options = wrapper.find('[data-testid="filter-user"]').text();
	expect(options).toContain(i18n.global.t('history.you'));
	expect(options).toContain('Bob');
});

it('no bookings show the dashed empty state', async () => {
	state.movements = [];
	const wrapper = await mountList();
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
		const wrapper = await mountList({ units });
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
	const wrapper = await mountList();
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
	const wrapper = await mountList();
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
	const wrapper = await mountList();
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
	const wrapper = await mountList();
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

it('a kind this version does not know gets a name, not its key', async () => {
	state.movements = [{ ...consume, type: 'teleport' }];
	const wrapper = await mountList();
	const cell = wrapper.get('tbody td').text();
	expect(cell).toBe('Other booking');
	expect(wrapper.text()).not.toContain('teleport');
});

it('says who got a device, who gave it back, and for which project', async () => {
	const project = { id: 'pr', name: 'Neubau', number: 'P-1' };
	const assignment = { person: { name: 'Karl Weber' } };
	state.movements = [
		{ ...consume, id: 'i', type: 'issue', assignment, project },
		{ ...consume, id: 'r', type: 'return', assignment },
	];
	const wrapper = await mountList();
	expect(wrapper.findAll(id('history-holder')).map((h) => h.text())).toEqual([
		'to Karl Weber',
		'from Karl Weber',
	]);
	expect(wrapper.get(id('history-project')).attributes('href')).toBe(
		'/s/s/projects/pr'
	);
	expect(wrapper.get('tbody').text()).toContain('Neubau, P-1');
});

describe('the filters', () => {
	it('come from the address, with their names, and go into request and file', async () => {
		const wrapper = await mountList(
			{ projects: true },
			'?kind=issue,return,nonsense&product=p&person=u2&project=pr&reference=P-1&from=2026-02-01&to=2026-02-30'
		);
		// What is no kind and no day is no filter.
		const filter = {
			kinds: ['issue', 'return'],
			productId: 'p',
			userId: 'u2',
			projectId: 'pr',
			reference: 'P-1',
			from: '2026-02-01',
		};
		expect(state.asked).toEqual([
			{ spaceId: 's', take: 51, before: null, ...filter },
		]);
		const url = new URL(
			wrapper.get(id('history-csv')).attributes('href')!,
			'http://x'
		);
		expect(url.pathname).toBe('/api/v1/spaces/s/export/movements.csv');
		expect(Object.fromEntries(url.searchParams)).toEqual({
			...filter,
			kinds: 'issue,return',
			locale: 'en',
		});
		const value = (name: string) => {
			const at = wrapper.get(id(name)).element;
			return (
				at instanceof HTMLInputElement ? at : at.querySelector('input')!
			).value;
		};
		expect(value('filter-product')).toBe('Milk');
		expect(value('filter-project')).toBe('Neubau, P-1');
		expect(value('filter-reference')).toBe('P-1');
	});

	it('go into the address, keep what else is there, and are taken back', async () => {
		vi.useFakeTimers();
		try {
			const wrapper = await mountList({}, '?view=bookings');
			await wrapper.get(id('filter-user')).setValue('u2');
			await vi.runAllTimersAsync();
			await wrapper.get(id('filter-reference')).setValue(' HX-1 ');
			await vi.runAllTimersAsync();
			expect(wrapper.router.currentRoute.value.query).toEqual({
				view: 'bookings',
				person: 'u2',
				reference: 'HX-1',
			});
			expect(state.asked.at(-1)).toMatchObject({
				userId: 'u2',
				reference: 'HX-1',
			});
			await wrapper.get(id('filter-clear')).trigger('click');
			await vi.runAllTimersAsync();
			expect(wrapper.router.currentRoute.value.query).toEqual({
				view: 'bookings',
			});
			expect(
				(
					wrapper.get(id('filter-reference'))
						.element as HTMLInputElement
				).value
			).toBe('');
			expect(wrapper.find(id('filter-clear')).exists()).toBe(false);
		} finally {
			vi.useRealTimers();
		}
	});

	it('that are not set are empty, also after they are cleared', async () => {
		const wrapper = await mountList(
			{ projects: true },
			'?product=p&project=pr'
		);
		const values = () =>
			['filter-product', 'filter-project'].map((name) => {
				const at = wrapper.get(id(name)).element;
				return (
					at instanceof HTMLInputElement
						? at
						: at.querySelector('input')!
				).value;
			});
		expect(values()).toEqual(['Milk', 'Neubau, P-1']);
		await wrapper.get(id('filter-clear')).trigger('click');
		await flushPromises();
		expect(values()).toEqual(['', '']);
		const fresh = await mountList({ projects: true });
		await flushPromises();
		expect(fresh.get(id('filter-product')).element.outerHTML).not.toContain(
			'Unknown'
		);
		expect(values()).toEqual(['', '']);
	});

	it('of something that is gone stay, and say so', async () => {
		const wrapper = await mountList({}, '?location=gone&project=gone');
		const select = wrapper.get(id('filter-location'));
		const box = select.element as HTMLSelectElement;
		expect(box.value).toBe('gone');
		expect(box.selectedOptions[0]!.text).toBe('Unknown');
		// Also without the module: it filters.
		expect(wrapper.find(id('filter-project')).exists()).toBe(true);
	});

	it('that find nothing stay on the page', async () => {
		state.movements = [];
		const wrapper = await mountList({}, '?reference=nothing');
		expect(wrapper.get(id('history-none')).text()).toBe(
			'No bookings in this selection.'
		);
		expect(wrapper.find(id('filter-clear')).exists()).toBe(true);
	});

	it('stay when the answer fails', async () => {
		state.fails = true;
		const wrapper = await mountList({}, '?reference=HX-1');
		expect(wrapper.find('[role="alert"]').exists()).toBe(true);
		expect(wrapper.find(id('history-none')).exists()).toBe(false);
		expect(wrapper.find(id('filter-reference')).exists()).toBe(true);
	});

	it('show a looked for number before the others of its booking', async () => {
		state.movements = [
			{
				...consume,
				parts: [1, 2, 3, 4, 5, 6, 7].map((n) => ({
					lot: { id: `S${n}`, code: `S${n}`, kind: 'serial' },
					quantity: '1',
				})),
			},
		];
		const wrapper = await mountList({}, '?reference=s7');
		expect(wrapper.get(id('history-lot')).text()).toBe('Serial number S7');
	});
});

it('shows 50 and the others on request, none twice', async () => {
	state.movements = Array.from({ length: 101 }, (_, i) => ({
		...consume,
		id: `m${i}`,
		note: `note ${i}.`,
	}));
	const wrapper = await mountList();
	const rows = () => wrapper.findAll('tbody tr').length;
	expect(rows()).toBe(50);
	await wrapper.get(id('history-more')).trigger('click');
	await flushPromises();
	expect(rows()).toBe(100);
	await wrapper.get(id('history-more')).trigger('click');
	await flushPromises();
	expect(rows()).toBe(101);
	expect(wrapper.text().match(/note \d+\./g)).toHaveLength(101);
	expect(wrapper.find(id('history-more')).exists()).toBe(false);
});
