import { flushPromises, mount } from '@vue/test-utils';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { computed } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { i18n } from '../../i18n';
import { operationName } from '../../lib/testGql';
import BatchesTab from './BatchesTab.vue';
import BatchView from './BatchView.vue';
import { spaceKey } from './context';

type Vars = Record<string, unknown>;
const api = vi.hoisted(() => ({
	stock: [] as unknown[],
	asked: [] as Vars[],
	trace: null as Vars | null,
}));
vi.mock('../../lib/graphql', () => ({
	gql: vi.fn((document: TypedDocumentNode, vars: Vars) => {
		switch (operationName(document)) {
			case 'MySettings':
				return Promise.resolve({ mySettings: { expiryDays: 3 } });
			case 'LotTrace':
				return api.trace
					? Promise.resolve({ lotTrace: api.trace })
					: Promise.reject(
							Object.assign(new Error('x'), { code: 'NOT_FOUND' })
						);
			default:
				api.asked.push(vars);
				return Promise.resolve({ stock: api.stock });
		}
	}),
}));

const lot = (code: string, expiresOn: string | null) => ({
	id: `lot-${code}`,
	code,
	kind: 'batch',
	expiresOn,
});
const row = (
	id: string,
	product: string,
	of: ReturnType<typeof lot>,
	more: Vars = {}
) => ({
	id,
	expiresOn: of.expiresOn,
	openedOn: null,
	lot: of,
	quantity: '4.2',
	needsReview: false,
	updatedAt: '2026-12-17T00:00:00Z',
	product: { id: product, name: product, baseUnit: 'kg', tracking: 'batch' },
	location: { id: 'l1', name: 'Fridge' },
	...more,
});

const book = vi.fn();
let modules: string[];
async function open(component: typeof BatchesTab, role = 'member') {
	const stub = { template: '<i />' };
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [
			{ path: '/s/:id/batches', name: 'space-batches', component: stub },
			{
				path: '/s/:id/batches/:lotId',
				name: 'space-batch',
				component: stub,
			},
			{
				path: '/s/:id/counts/:countId',
				name: 'space-count',
				component: stub,
			},
			{
				path: '/s/:id/projects/:projectId',
				name: 'space-project',
				component: stub,
			},
		],
	});
	await router.push('/s/s1/batches/lot-L1');
	const wrapper = mount(component, {
		attachTo: document.body,
		global: {
			plugins: [
				[
					VueQueryPlugin,
					{
						queryClient: new QueryClient({
							defaultOptions: { queries: { retry: false } },
						}),
					},
				],
				i18n,
				router,
			],
			provide: {
				[spaceKey as symbol]: {
					id: 's1',
					role: computed(() => role),
					modules: computed(() => modules),
					locations: computed(() => [
						{
							id: 'l1',
							name: 'Fridge',
							path: [{ id: 'k', name: 'Kitchen' }],
						},
					]),
					book,
				},
			},
		},
	});
	await flushPromises();
	return wrapper;
}
const tidy = (text: string) => text.replace(/\s+/g, ' ');

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
	vi.setSystemTime(new Date('2026-12-22T10:00:00Z'));
	api.stock = [];
	api.asked = [];
	modules = ['batches'];
	book.mockClear();
});
afterEach(() => {
	vi.useRealTimers();
	document.body.innerHTML = '';
});

const L1 = lot('L1', '2026-12-27');
const rows = [
	row('r1', 'Salmon', L1),
	// An opened pack of the same batch at the same place, and an undated row.
	row('r2', 'Salmon', L1, {
		openedOn: '2026-12-21',
		expiresOn: '2026-12-23',
		quantity: '0.8',
	}),
	row('r3', 'Salmon', L1, {
		expiresOn: null,
		location: { id: 'l2', name: 'Van' },
		quantity: '2',
	}),
	row('r4', 'Milk', lot('M9', null)),
	row('r5', 'Cream', lot('C1', '2026-12-24')),
];

it('lists each batch at each place once, the first to expire on top', async () => {
	api.stock = rows;
	const wrapper = await open(BatchesTab);
	expect(api.asked).toMatchObject([{ spaceId: 's1', lotKind: 'batch' }]);
	const lines = () => wrapper.findAll('tbody tr').map((r) => tidy(r.text()));
	const [first, second, third, last] = lines();
	expect(lines()).toHaveLength(4);
	expect(first).toContain('Salmon');
	expect(first).toContain('L1');
	expect(first).toContain('Kitchen / Fridge');
	expect(first).toContain('12/23/2026');
	expect(first).toContain('5 kg');
	expect(second).toContain('Cream');
	// The date of the batch, where the row has none.
	expect(third).toContain('Van');
	expect(third).toContain('12/27/2026');
	expect(last).toContain('Milk');

	await wrapper.get('[data-testid="batch-sort-product"]').trigger('click');
	expect(wrapper.findAll('tbody tr').map((r) => r.get('td').text())).toEqual([
		'Cream',
		'Milk',
		'Salmon',
		'Salmon',
	]);
	expect(wrapper.get('tbody a').attributes('href')).toBe(
		'/s/s1/batches/lot-C1'
	);
});

it('names the supplier with the module or where a batch has one', async () => {
	const heads = (w: Awaited<ReturnType<typeof open>>) =>
		w.findAll('th').map((h) => h.text());
	api.stock = rows;
	expect(heads(await open(BatchesTab))).not.toContain('Supplier');
	modules = ['batches', 'orders'];
	expect(heads(await open(BatchesTab))).toContain('Supplier');
	modules = ['batches'];
	const of = { ...L1, supplier: { id: 'a', name: 'Nord' } };
	api.stock = [row('r1', 'Salmon', of), row('r9', 'Trout', lot('T1', null))];
	const wrapper = await open(BatchesTab);
	expect(heads(wrapper)).toContain('Supplier');
	const [salmon, trout] = wrapper
		.findAll('tbody tr')
		.map((r) => tidy(r.text()));
	expect(salmon).toContain('Supplier Nord');
	expect(trout).not.toContain('Nord');
});

it('takes the batch at the place, viewers only read', async () => {
	api.stock = rows;
	const wrapper = await open(BatchesTab);
	await wrapper.get('[data-testid="batch-take"]').trigger('click');
	expect(book).toHaveBeenCalledWith(
		'consume',
		expect.objectContaining({ id: 'r1' }),
		'lot'
	);
	wrapper.unmount();
	const viewer = await open(BatchesTab, 'viewer');
	expect(viewer.findAll('tbody tr')).toHaveLength(4);
	expect(viewer.find('[data-testid="batch-take"]').exists()).toBe(false);
});

it('searches on the server after a pause', async () => {
	api.stock = rows;
	const wrapper = await open(BatchesTab);
	const search = wrapper.get('[data-testid="batch-search"]');
	await search.setValue('l');
	await search.setValue('l1');
	vi.advanceTimersByTime(300);
	api.stock = [];
	await flushPromises();
	expect(api.asked.map((a) => a.search)).toEqual([undefined, 'l1']);
	expect(wrapper.text()).toContain('No matches');
	expect(wrapper.text()).not.toContain(i18n.global.t('lots.empty'));
});

it('says what this page is for while there are none', async () => {
	const wrapper = await open(BatchesTab);
	expect(wrapper.text()).toContain(i18n.global.t('lots.empty'));
});

const step = (type: string, quantity: string, more: Vars = {}) => ({
	quantity,
	movement: {
		id: `${type}${quantity}`,
		spaceId: 's1',
		type,
		note: null,
		occurredAt: '2026-12-14T06:20:00Z',
		countSessionId: null,
		user: { id: 'u1', name: 'Mira Holm' },
		fromLocation: null,
		toLocation: null,
		...more,
	},
});
const fridge = { id: 'l1', name: 'Fridge' };
const trace = (more: Vars = {}) => ({
	lot: L1,
	product: { id: 'p1', name: 'Salmon', baseUnit: 'kg' },
	spaces: [{ id: 's1', name: 'Bistro' }],
	elsewhere: false,
	received: '10',
	corrected: '0',
	used: '3.8',
	inStock: '6.2',
	steps: [
		step('receive', '10', { toLocation: fridge }),
		step('consume', '-3.8', { note: 'Buffet', fromLocation: fridge }),
		step('move', '2', {
			fromLocation: fridge,
			toLocation: { id: 'l2', name: 'Van' },
		}),
	],
	places: [
		{
			quantity: '6.2',
			location: {
				id: 'l1',
				spaceId: 's1',
				name: 'Fridge',
				path: [{ id: 'k', name: 'Kitchen' }],
			},
		},
	],
	uses: [
		{ note: 'Buffet', quantity: '2.3' },
		{ note: null, quantity: '1.5' },
	],
	...more,
});

it('traces a batch: figures, way, places and uses', async () => {
	api.trace = trace();
	const wrapper = await open(BatchView);
	expect(wrapper.get('h2').text()).toBe('Salmon, batch L1');
	expect(tidy(wrapper.get('[data-testid="figures"]').text())).toBe(
		'Received10 kgUsed3.8 kgStill there6.2 kgBest before12/27/2026'
	);
	const way = wrapper
		.get('[data-testid="way"]')
		.findAll('li')
		.map((l) => tidy(l.text()));
	expect(way).toHaveLength(3);
	expect(way[0]).toContain('Received, 10 kg');
	expect(way[0]).toContain('Fridge, Mira Holm');
	expect(way[1]).toContain('Used, 3.8 kg');
	expect(way[1]).toContain('Buffet, Fridge, Mira Holm');
	expect(way[2]).toContain('Fridge to Van');
	expect(tidy(wrapper.get('[data-testid="places"]').text())).toContain(
		'Kitchen / Fridge6.2 kg'
	);
	const uses = tidy(wrapper.get('[data-testid="uses"]').text());
	expect(uses).toContain('Buffet2.3 kg');
	expect(uses).toContain('not stated1.5 kg');
	expect(wrapper.text()).not.toContain('Corrected');
	expect(wrapper.find('[data-testid="elsewhere"]').exists()).toBe(false);
	for (const type of ['csv', 'pdf'])
		expect(
			wrapper.get(`[data-testid="trace-${type}"]`).attributes('href')
		).toBe(`/api/v1/spaces/s1/lots/lot-L1/trace.${type}?locale=en`);
});

it('says on which project a batch went, before the note', async () => {
	const project = { id: 'p1', name: 'Lime Court', number: 'P-118' };
	api.trace = trace({
		steps: [step('consume', '-2.3', { fromLocation: fridge, project })],
		uses: [
			{ note: null, project, quantity: '2.3' },
			{ note: 'Buffet', project: null, quantity: '1' },
		],
	});
	const wrapper = await open(BatchView);
	const link = wrapper.get('[data-testid="use-project"]');
	expect(tidy(link.text())).toBe('Project Lime Court, P-118');
	expect(link.attributes('href')).toBe('/s/s1/projects/p1');
	expect(tidy(wrapper.get('[data-testid="uses"]').text())).toContain(
		'Buffet1 kg'
	);
	expect(tidy(wrapper.get('[data-testid="way"]').text())).toContain(
		'Project Lime Court, P-118'
	);
});

it('shows corrections, other spaces and that some are not shown', async () => {
	api.trace = trace({
		corrected: '-1.5',
		elsewhere: true,
		spaces: [
			{ id: 's1', name: 'Bistro' },
			{ id: 's2', name: 'Catering' },
		],
		steps: [
			step('adjust', '-1.5', {
				countSessionId: 'c1',
				toLocation: fridge,
			}),
			step('receive', '4', { spaceId: 's2', toLocation: fridge }),
			step('empty', '1', { fromLocation: fridge }),
		],
		places: [],
		uses: [],
	});
	const wrapper = await open(BatchView);
	expect(tidy(wrapper.get('[data-testid="figures"]').text())).toContain(
		'Corrected\u22121.5 kg'
	);
	expect(wrapper.get('[data-testid="elsewhere"]').text()).toContain(
		'that you cannot see'
	);
	const [count, receipt, emptied] = wrapper
		.get('[data-testid="way"]')
		.findAll('li')
		.map((l) => tidy(l.text()));
	expect(count).toContain('Stock count, \u22121.5 kg');
	expect(receipt).toContain('Catering / Fridge');
	// Below zero before: a correction, not something used.
	expect(emptied).toContain(', +1 kg');
	expect(wrapper.text()).toContain(i18n.global.t('lots.placesNone'));
	expect(wrapper.text()).toContain(i18n.global.t('lots.usesNone'));
});

it('tells giving numbers from a count by hand that was right', async () => {
	api.trace = trace({
		steps: [
			step('adjust', '0', { quantity: '0' }),
			step('adjust', '-2', { quantity: '0' }),
		],
	});
	const wrapper = await open(BatchView);
	const [right, naming] = wrapper
		.get('[data-testid="way"]')
		.findAll('li')
		.map((l) => l.text());
	expect(right).toContain(i18n.global.t('history.types.adjust'));
	expect(naming).toContain(i18n.global.t('history.types.identify'));
});

it('a long way starts with its first bookings and shows all on demand', async () => {
	api.trace = trace({
		steps: Array.from({ length: 150 }, (_, i) =>
			step('consume', `-${i + 1}`)
		),
	});
	const wrapper = await open(BatchView);
	const way = () => wrapper.get('[data-testid="way"]').findAll('li').length;
	expect(way()).toBe(100);
	await wrapper.get('[data-testid="way-all"]').trigger('click');
	expect(way()).toBe(150);
	expect(wrapper.find('[data-testid="way-all"]').exists()).toBe(false);
});

it('an unknown batch says so', async () => {
	api.trace = null;
	const wrapper = await open(BatchView);
	expect(wrapper.text()).toContain(i18n.global.t('errors.NOT_FOUND'));
});
