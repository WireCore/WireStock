import { DOMWrapper, flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { createMemoryHistory, createRouter, RouterView } from 'vue-router';
import { beforeEach, expect, it, vi } from 'vitest';
import {
	Autocomplete,
	confirm,
	DatePicker,
	toast,
} from '@wirecore/wirelayer-vue';
import { i18n } from '../../i18n';
import { operationName } from '../../lib/testGql';
import OrderView from './OrderView.vue';
import ReceiveView from './ReceiveView.vue';
import SpaceLayout from './SpaceLayout.vue';

type Vars = Record<string, unknown>;
type State = {
	calls: { name: string; vars: Vars }[];
	answers: Record<string, (vars: Vars) => unknown>;
	errors: object[];
};
const state = vi.hoisted((): State => ({
	calls: [],
	answers: {},
	/// Refuse the next mutations with these.
	errors: [],
}));
vi.mock('@wirecore/wirelayer-vue', async (importOriginal) => ({
	...(await importOriginal<object>()),
	toast: vi.fn(),
	confirm: vi.fn(),
}));
vi.mock('../../lib/graphql', () => ({
	gql: vi.fn((document: TypedDocumentNode, vars: Vars = {}) => {
		const name = operationName(document);
		state.calls.push({ name, vars });
		const mutation = document.definitions.some(
			(d) => 'operation' in d && String(d.operation) === 'mutation'
		);
		const failure = mutation && state.errors.shift();
		if (failure)
			return Promise.reject(Object.assign(new Error('x'), failure));
		const answer = Object.entries(state.answers).find(
			([key]) => key === name
		)?.[1];
		return answer
			? Promise.resolve().then(() => structuredClone(answer(vars)))
			: new Promise(() => undefined);
	}),
}));

const t = i18n.global.t;
const body = new DOMWrapper(document.body);
type Within = { findAll: typeof body.findAll };
const all = (id: string, within: Within = body) =>
	within.findAll(`[data-testid="${id}"]`);
const get = (id: string, i = 0) => {
	const found = all(id).at(i);
	if (!found) throw new Error(`no ${id}`);
	return found;
};
const has = (id: string) => all(id).length > 0;
const tidy = (text: string) => text.replace(/\s+/g, ' ').trim();
const text = (id: string, i = 0) => tidy(get(id, i).text());
const texts = (id: string) => all(id).map((e) => tidy(e.text()));
const value = (id: string, i = 0) =>
	(get(id, i).element as HTMLInputElement).value;
const sent = (name: string) =>
	state.calls.filter((c) => c.name === name).map((c) => c.vars);
async function click(id: string, i = 0) {
	await get(id, i).trigger('click');
	await flushPromises();
}
async function type(id: string, value: string, i = 0) {
	await get(id, i).setValue(value);
	await flushPromises();
}
const received = () =>
	sent('ReceiveOrder').map(
		(v) =>
			v.input as {
				id: string;
				deliveryNote: string | null;
				receivedOn: string | null;
				closeLineIds: string[];
				lines: Record<string, unknown>[];
			}
	);
async function submit() {
	await body.get('form').trigger('submit');
	await flushPromises();
}

const line = (id: string, more: object = {}) => ({
	id: `l-${id}`,
	productId: id,
	product: { id, units: [] },
	name: id,
	baseUnit: 'pcs',
	gone: false,
	quantity: '30',
	unitId: null as string | null,
	unitName: null as string | null,
	unitQuantity: null as string | null,
	received: '0',
	open: '30',
	closed: false,
	stockUnit: 'pcs',
	tracking: 'none',
	shelfLifeDays: null as number | null,
	suggestedLocationId: 'h1' as string | null,
	orderNumber: null,
	price: null,
	sum: null,
	...more,
});
const cable = (more: object = {}) =>
	line('Cable', {
		baseUnit: 'm',
		stockUnit: 'm',
		quantity: '100',
		open: '100',
		unitId: 'u1',
		unitName: 'Ring',
		unitQuantity: '2',
		...more,
	});
const makeOrder = (more: object = {}) => ({
	id: 'o1',
	number: 'B-2026-031' as string | null,
	status: 'ordered',
	supplier: { id: 'a', name: 'Nord', customerNumber: null, gone: false },
	deliveryOn: null,
	overdue: false,
	location: null,
	note: null,
	createdBy: { name: 'Kim' },
	createdAt: '2026-12-21T07:00:00Z',
	orderedBy: { name: 'Kim' },
	orderedAt: '2026-12-21T07:15:00Z',
	cancelledBy: null,
	cancelledAt: null,
	lines: [line('Breaker'), cable()],
	total: null,
	unpricedLines: null,
	receipts: [] as object[],
	closings: [] as object[],
	revision: 3,
	...more,
});

let modules: string[];
let role: string;
let order: ReturnType<typeof makeOrder>;
async function open(path = '/s/s1/orders/o1/receive') {
	document.body.innerHTML = '';
	setActivePinia(createPinia());
	const queryClient = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	const stub = { template: '<i data-testid="other" />' };
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [
			{
				path: '/s/:id',
				component: SpaceLayout,
				children: [
					...[
						['', 'space'],
						['shopping', 'space-shopping'],
						['orders', 'space-orders'],
						['orders/new', 'space-order-new'],
						['orders/suppliers', 'space-suppliers'],
						['history', 'space-history'],
						['catalog', 'catalog'],
						['members', 'space-members'],
						['settings', 'space-settings'],
						['labels', 'space-labels'],
						['import', 'space-import'],
						['batches', 'space-batches'],
						['batches/:lotId', 'space-batch'],
						['devices/:lotId', 'space-device'],
					].map(([path, name]) => ({
						path: path!,
						name: name!,
						component: stub,
					})),
					{
						path: 'orders/:orderId',
						name: 'space-order',
						component: OrderView,
					},
					{
						path: 'orders/:orderId/receive',
						name: 'space-receive',
						component: ReceiveView,
					},
				],
			},
		],
	});
	await router.push(path);
	const wrapper = mount(RouterView, {
		attachTo: document.body,
		global: {
			plugins: [[VueQueryPlugin, { queryClient }] as never, i18n, router],
		},
	});
	await flushPromises();
	return { router, wrapper, queryClient };
}

beforeEach(() => {
	state.calls.length = 0;
	state.errors = [];
	modules = ['orders', 'batches', 'serials', 'units'];
	role = 'member';
	order = makeOrder();
	vi.mocked(confirm).mockReset().mockResolvedValue(true);
	vi.mocked(toast).mockReset();
	state.answers = {
		Space: () => ({
			space: {
				id: 's1',
				name: 'Store',
				mode: 'business',
				myRole: role,
				modules,
				readOnlyReason: null,
				canSeePrices: false,
				hasSuppliers: true,
				hasOrders: true,
			},
		}),
		Locations: () => ({
			locations: [
				{ id: 'h1', name: 'Hall', path: [] },
				{ id: 'h2', name: 'Van', path: [] },
			],
		}),
		Order: () => ({ order }),
		Lots: () => ({ lots: [] }),
		ReceiveOrder: () => ({
			receiveOrder: { receipt: { id: 'r1' }, keptSuppliers: [] },
		}),
		CloseOrderLines: () => ({ closeOrderLines: { id: 'o1' } }),
	};
});

it('proposes what is open and books it, with the delivery note', async () => {
	const { router } = await open();
	expect(texts('receive-open')).toEqual([
		'30 pcs open',
		'2 Ring (100 m) open',
	]);
	expect([value('receive-amount'), value('receive-amount', 1)]).toEqual([
		'30',
		'2',
	]);
	expect(value('receive-unit')).toBe('unit');
	expect(value('receive-location')).toBe('h1');
	expect(has('receive-remains')).toBe(false);
	expect(text('receive-submit')).toBe('Receive 2 items');
	await type('receive-note', ' 55214 ');
	await submit();
	expect(received()).toEqual([
		{
			id: expect.any(String) as string,
			deliveryNote: '55214',
			receivedOn: null,
			closeLineIds: [],
			lines: [
				{
					lineId: 'l-Breaker',
					open: '30',
					quantity: '30',
					inUnit: false,
					over: false,
					locationId: 'h1',
					expiresOn: null,
				},
				{
					lineId: 'l-Cable',
					open: '100',
					quantity: '2',
					inUnit: true,
					over: false,
					locationId: 'h1',
					expiresOn: null,
				},
			],
		},
	]);
	expect(confirm).not.toHaveBeenCalled();
	expect(router.currentRoute.value.name).toBe('space-order');
});

it('leaves out what did not come and says what stays open', async () => {
	await open();
	await type('receive-amount', '');
	await type('receive-amount', '1', 1);
	expect(text('receive-submit')).toBe('Receive 1 item');
	expect(text('receive-remains')).toContain(
		'30 pcs Breaker, 50 m Cable stay open'
	);
	await click('receive-close-all');
	expect(has('receive-remains')).toBe(false);
	// Only one of them after all.
	await click('receive-close');
	expect(text('receive-remains')).toContain('30 pcs Breaker stay open');
	await submit();
	expect(received()[0]).toMatchObject({
		lines: [{ lineId: 'l-Cable', quantity: '1', inUnit: true }],
		closeLineIds: ['l-Cable'],
	});
});

it('sends nothing without an amount, a readable one or a location', async () => {
	order.lines = [line('Breaker', { suggestedLocationId: null })];
	await open();
	await submit();
	expect(get('receive-line').text()).toContain(t('receipts.locationMissing'));
	await type('receive-location', 'h2');
	await type('receive-amount', 'x');
	await submit();
	expect(get('receive-line').text()).toContain(t('stock.quantityInvalid'));
	await type('receive-amount', '0');
	await submit();
	expect(text('receive-problem')).toBe(t('receipts.nothing'));
	expect(received()).toEqual([]);
});

it('a location chosen for one line is taken for those without', async () => {
	order.lines = [
		line('A', { suggestedLocationId: null }),
		line('B', { suggestedLocationId: null }),
		line('C'),
	];
	await open();
	await type('receive-location', 'h2');
	expect([0, 1, 2].map((i) => value('receive-location', i))).toEqual([
		'h2',
		'h2',
		'h1',
	]);
});

it('asks with the amounts before more than open is booked', async () => {
	await open();
	await type('receive-amount', '3', 1);
	vi.mocked(confirm).mockResolvedValueOnce(false);
	await submit();
	expect(vi.mocked(confirm).mock.calls[0]![0]).toMatchObject({
		description: expect.stringContaining(
			'Cable: 150 m received, 100 m open'
		) as string,
	});
	expect(received()).toEqual([]);
	await submit();
	expect(received()[0]!.lines.map((l) => l.over)).toEqual([false, true]);
});

it('after somebody else booked it shows what is open now and keeps the input', async () => {
	await open();
	await type('receive-amount', '20');
	state.errors = [{ code: 'VALIDATION', reason: 'RECEIPT_OPEN_CHANGED' }];
	state.answers.Order = () => ({
		order: {
			...order,
			status: 'partial',
			lines: [line('Breaker', { received: '15', open: '15' }), cable()],
		},
	});
	await submit();
	expect(text('receive-changed')).toContain(
		'15 pcs Breaker, 2 Ring (100 m) Cable'
	);
	expect(value('receive-amount')).toBe('20');
	expect(text('receive-open')).toBe('15 pcs open');
	await submit();
	expect(confirm).toHaveBeenCalledTimes(1);
	const [first, second] = received();
	expect(second).toMatchObject({
		id: first!.id,
		lines: [{ open: '15', over: true }, { over: false }],
	});
});

it('a refused line says why, everything typed stays', async () => {
	order.lines = [line('Breaker'), line('Fish', { tracking: 'batch' })];
	const { wrapper } = await open();
	await submit();
	expect(get('receive-line', 1).text()).toContain(t('lots.codeMissing'));
	expect(received()).toEqual([]);
	wrapper.getComponent(Autocomplete).vm.$emit('update:modelValue', 'L1');
	await flushPromises();
	state.errors = [
		{
			code: 'VALIDATION',
			reason: 'LOT_DATE',
			expiresOn: '2027-02-01',
			lineId: 'l-Fish',
		},
	];
	await submit();
	expect(text('receive-problem')).toBe(
		t('receipts.refused', { name: 'Fish' })
	);
	expect(all('receive-refusal')).toHaveLength(1);
	expect(get('receive-line', 1).text()).toContain('02/01/2027');
	await click('take-lot-date');
	expect(has('receive-refusal')).toBe(false);
	await submit();
	const [first, second] = received();
	expect(second!.id).toBe(first!.id);
	expect(second!.lines[1]).toMatchObject({
		lotCode: 'L1',
		expiresOn: '2027-02-01',
	});
});

it('a receipt that is booked already is named, and not sent again', async () => {
	await open();
	state.errors = [
		{
			code: 'VALIDATION',
			reason: 'RECEIPT_STORED',
			receipt: { deliveryNote: '55214', receivedOn: '2026-12-22' },
		},
	];
	await submit();
	expect(text('receive-stored')).toContain(
		'Delivery note 55214, received on 12/22/2026'
	);
	expect(get('receive-submit').attributes('disabled')).toBeDefined();
	await submit();
	expect(received()).toHaveLength(1);
});

it.each([
	['Order', ['orders']],
	['Space', ['space']],
])(
	'a reload of the %s that fails keeps what is typed',
	async (name, queryKey) => {
		order.lines = [line('Fish', { tracking: 'batch' })];
		const { wrapper, queryClient } = await open();
		await type('receive-amount', '7');
		wrapper.getComponent(Autocomplete).vm.$emit('update:modelValue', 'L1');
		await flushPromises();
		const calls = sent(name).length;
		Object.assign(state.answers, {
			[name]: () => {
				throw new Error('offline');
			},
		});
		await queryClient.invalidateQueries({ queryKey });
		await flushPromises();
		expect(sent(name).length).toBeGreaterThan(calls);
		await submit();
		expect(received()[0]!.lines).toMatchObject([
			{ quantity: '7', lotCode: 'L1' },
		]);
	}
);

it('a product deleted meanwhile is not sent and says why', async () => {
	const { queryClient } = await open();
	order.lines[0] = line('Breaker', { gone: true });
	await queryClient.invalidateQueries({ queryKey: ['orders'] });
	await flushPromises();
	expect(get('receive-line').text()).toContain(t('receipts.gone'));
	expect(text('receive-submit')).toBe('Receive 1 item');
	expect(text('receive-remains')).toContain('30 pcs Breaker stay open');
	await submit();
	expect(received()[0]!.lines.map((l) => l.lineId)).toEqual(['l-Cable']);
});

it('after a lost answer the unchanged form sends the same again, without a question', async () => {
	const { router, queryClient } = await open();
	await type('receive-amount', '20');
	await click('receive-close');
	state.errors = [{ message: 'Failed to fetch' }];
	await submit();
	expect(has('receive-problem')).toBe(true);
	// It was booked all the same.
	order = makeOrder({
		status: 'delivered',
		lines: [
			line('Breaker', { received: '20', open: '0', closed: true }),
			cable({ received: '100', open: '0' }),
		],
	});
	await queryClient.invalidateQueries({ queryKey: ['orders'] });
	await flushPromises();
	expect(text('receive-open')).toBe('0 pcs open');
	await submit();
	expect(confirm).not.toHaveBeenCalled();
	const [first, second] = received();
	expect(first!.closeLineIds).toEqual(['l-Breaker']);
	expect(second).toEqual(first);
	expect(router.currentRoute.value.name).toBe('space-order');
});

it('after a lost answer a changed form is a new request', async () => {
	await open();
	state.errors = [{ message: 'Failed to fetch' }];
	await submit();
	await type('receive-amount', '31');
	await submit();
	expect(confirm).toHaveBeenCalledTimes(1);
	expect(received()[1]!.lines[0]).toMatchObject({
		quantity: '31',
		over: true,
	});
});

it('after a lost answer a batch moved to another line is a new request', async () => {
	modules = ['orders'];
	order.lines = [
		line('Fish', { tracking: 'batch' }),
		line('Milk', { tracking: 'batch' }),
	];
	state.answers.Lots = () => ({
		lots: [
			{
				id: 'b1',
				code: 'L1',
				kind: 'batch',
				expiresOn: null,
				supplier: null,
			},
		],
	});
	await open();
	await type('known-lot', 'L1');
	state.errors = [{ message: 'Failed to fetch' }];
	await submit();
	await type('known-lot', '');
	await type('known-lot', 'L1', 1);
	await submit();
	expect(
		received().map((r) => r.lines.map((l) => l.lotCode ?? null))
	).toEqual([
		['L1', null],
		[null, 'L1'],
	]);
});

it('a code goes to its line and changes no amount', async () => {
	order.lines.push(line('Done', { received: '30', open: '0' }));
	state.answers.LookupCode = ({ code }) => ({
		lookupCode: {
			product: code === 'x' ? null : { id: code },
			device: null,
		},
	});
	await open();
	const find = async (code: string) => {
		await get('receive-find').setValue(code);
		await get('receive-find').trigger('keydown', { key: 'Enter' });
		await flushPromises();
	};
	await find('Cable');
	expect(document.activeElement).toBe(get('receive-amount', 1).element);
	expect(value('receive-find')).toBe('');
	await find('x');
	expect(text('receive-heard')).toBe(t('receipts.notHere', { code: 'x' }));
	expect(all('receive-line')).toHaveLength(2);
	expect([value('receive-amount'), value('receive-amount', 1)]).toEqual([
		'30',
		'2',
	]);
	// One that is complete joins them, without an amount.
	await find('Done');
	expect(value('receive-amount', 2)).toBe('');
	expect(document.activeElement).toBe(get('receive-amount', 2).element);
	expect(received()).toEqual([]);
});

it('says when the stock counts in another unit than was ordered', async () => {
	order.lines = [cable({ stockUnit: 'Meter' }), line('Breaker')];
	await open();
	expect(texts('receive-unit-changed')).toEqual([
		t('receipts.unitChanged', { ordered: 'm', stock: 'Meter' }),
	]);
});

it('asks before what is typed gets lost', async () => {
	const { router } = await open();
	vi.mocked(confirm).mockResolvedValue(false);
	await type('receive-amount', '7');
	await router.push('/s/s1/orders/o1');
	expect(router.currentRoute.value.name).toBe('space-receive');
	await type('receive-amount', '30');
	await router.push('/s/s1/orders/o1');
	expect(router.currentRoute.value.name).toBe('space-order');
	expect(confirm).toHaveBeenCalledTimes(1);
});

it('refuses a day that is still to come', async () => {
	const { wrapper } = await open();
	wrapper
		.getComponent(DatePicker)
		.vm.$emit('update:modelValue', '2999-01-01');
	await flushPromises();
	await submit();
	expect(body.text()).toContain(t('receipts.future'));
	expect(received()).toEqual([]);
});

it.each([
	['viewer', 'ordered', 'B-2026-031'],
	['member', 'cancelled', 'B-2026-031'],
	['member', 'draft', null],
])('%s, %s: nothing to book', async (as, status, number) => {
	role = as;
	order = makeOrder({ status, number });
	await open();
	expect(has('receive-not')).toBe(true);
	expect(has('receive-submit')).toBe(false);
	await open('/s/s1/orders/o1');
	expect(has('order-receive')).toBe(false);
});

it('the order shows what came and what is not expected any more', async () => {
	modules = [];
	order = makeOrder({
		status: 'partial',
		lines: [
			line('Breaker', { received: '20', open: '10' }),
			cable({ received: '50', open: '0', closed: true }),
		],
		receipts: [
			{
				id: 'r1',
				user: { name: 'Sophie Lange' },
				createdAt: '2026-12-22T08:00:00Z',
				receivedOn: '2026-12-22',
				deliveryNote: '55201',
				positions: [
					{
						name: 'Cable',
						baseUnit: 'm',
						over: '2',
						movement: {
							id: 'm1',
							quantity: '50',
							unitName: 'Ring',
							unitQuantity: '1',
							toLocation: { name: 'Hall' },
							parts: [
								{
									lot: { id: 'x', code: 'L1', kind: 'batch' },
									quantity: '50',
								},
							],
						},
					},
				],
			},
		],
	});
	await open('/s/s1/orders/o1');
	expect(tidy(body.text())).toContain('20 of 30 pcs');
	const receipt = text('order-receipt');
	for (const part of [
		'Received on 12/22/2026',
		'Delivery note 55201',
		'Sophie Lange',
		'Cable: 1 Ring (50 m), Hall, L1, 2 m more than ordered',
	])
		expect(receipt).toContain(part);
	expect(body.text()).toContain(t('receipts.corrected'));
	expect(has('order-receive')).toBe(true);
	expect(texts('line-close')).toEqual([
		t('receipts.closeLine'),
		t('receipts.reopen'),
	]);
	await click('line-close', 1);
	await click('order-close');
	expect(sent('CloseOrderLines')).toMatchObject([
		{ lineIds: ['l-Cable'], closed: false, revision: 3 },
		{ lineIds: null, closed: true },
	]);
});

it.each(['member', 'manager'])(
	'an order of which nothing came is cancelled instead (%s)',
	async (as) => {
		role = as;
		await open('/s/s1/orders/o1');
		state.errors = [{ code: 'VALIDATION', reason: 'ORDER_NOTHING_CAME' }];
		await click('line-close');
		expect(body.text()).toContain(t('errors.reasons.ORDER_NOTHING_CAME'));
		expect(has('order-cancel-instead')).toBe(as === 'manager');
		if (as === 'member') return;
		await click('order-cancel-instead');
		expect(sent('CancelOrder')).toEqual([
			{ spaceId: 's1', id: 'o1', revision: 3 },
		]);
		expect(body.text()).not.toContain(
			t('errors.reasons.ORDER_NOTHING_CAME')
		);
	}
);

it('the course shows receipts and what was closed, the newest first', async () => {
	order = makeOrder({
		status: 'partial',
		receipts: [
			{
				id: 'r1',
				user: { name: 'Sophie' },
				createdAt: '2026-12-22T08:00:00Z',
				receivedOn: '2026-12-22',
				deliveryNote: '55201',
				positions: [],
			},
		],
		closings: [true, false].map((closed, i) => ({
			closed,
			at: `2026-12-2${3 + i}T08:00:00Z`,
			user: { name: 'Ben' },
			lines: ['Cable'],
		})),
	});
	await open('/s/s1/orders/o1');
	const course = text('order-course');
	expect(course).toContain('Ben, Cable');
	expect(course).toContain('Sophie, Delivery note 55201');
	const places = ['reopened', 'closed', 'received', 'ordered', 'created'].map(
		(key) => course.indexOf(t(`orders.course.${key}`))
	);
	expect(places).not.toContain(-1);
	expect(places).toEqual([...places].sort((a, b) => a - b));
});

it('a line without a price has no lone dashes on phones', async () => {
	const answer = state.answers.Space!;
	state.answers.Space = (vars) => {
		const { space } = answer(vars) as { space: object };
		return { space: { ...space, canSeePrices: true } };
	};
	order.lines = [line('Breaker', { price: '2', sum: '60' }), cable()];
	await open('/s/s1/orders/o1');
	const hidden = body.findAll('tbody tr').map((row) =>
		row
			.findAll('td')
			.filter((cell) => cell.classes('max-sm:hidden!'))
			.map((cell) => cell.text())
	);
	expect(hidden).toEqual([[], ['–', '–']]);
});
