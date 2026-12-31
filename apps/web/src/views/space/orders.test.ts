import { DOMWrapper, flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { createMemoryHistory, createRouter, RouterView } from 'vue-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { confirm, toast } from '@wirecore/wirelayer-vue';
import MergeDialog from '../../components/catalog/MergeDialog.vue';
import ReorderTable from '../../components/shopping/ReorderTable.vue';
import ShoppingList from '../../components/shopping/ShoppingList.vue';
import { i18n } from '../../i18n';
import { lineCents } from '../../lib/orders';
import { operationName } from '../../lib/testGql';
import NewOrderView from './NewOrderView.vue';
import OrdersTab from './OrdersTab.vue';
import OrderView from './OrderView.vue';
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
			? Promise.resolve(structuredClone(answer(vars)))
			: new Promise(() => undefined);
	}),
}));

const t = i18n.global.t;
const body = new DOMWrapper(document.body);
type Within = { findAll: typeof body.findAll };
const all = (id: string, within: Within = body) =>
	within.findAll(`[data-testid="${id}"]`);
const get = (id: string, within?: Within) => {
	const [found] = all(id, within);
	if (!found) throw new Error(`no ${id}`);
	return found;
};
const has = (id: string) => all(id).length > 0;
const tidy = (text: string) => text.replace(/\s+/g, ' ').trim();
const text = (id: string, within?: Within) => tidy(get(id, within).text());
const texts = (id: string, within?: Within) =>
	all(id, within).map((e) => tidy(e.text()));
const values = (id: string, within?: Within) =>
	all(id, within).map((e) => (e.element as HTMLInputElement).value);
const ticks = (within?: Within) =>
	all('line-on', within).map(
		(e) =>
			(e.element.closest('[data-state]') ?? e.element).getAttribute(
				'data-state'
			) === 'checked' || (e.element as HTMLInputElement).checked
	);
const sent = (name: string) =>
	state.calls.filter((c) => c.name === name).map((c) => c.vars);
async function click(id: string, i = 0, within?: Within) {
	await all(id, within).at(i)!.trigger('click');
	await flushPromises();
}

const nord = { id: 'a', name: 'Nord', leadTimeDays: 2 };
const sued = { id: 'b', name: 'South', leadTimeDays: null };
const box = { id: 'u1', name: 'Box', factor: '12' };
const low = (id: string, name: string, more: object = {}) => ({
	product: { id, name, baseUnit: 'pcs', units: [] as object[] },
	onHand: '8',
	minQuantity: '30',
	onOrder: '0',
	suggestedQuantity: '22',
	suggestedUnit: null as object | null,
	preferredSupplier: { supplier: nord } as object | null,
	...more,
});
const offer = (
	product: string,
	orderNumber: string | null,
	price: string | null
) => ({
	supplier: nord,
	product: { id: product, name: product, baseUnit: 'pcs' },
	orderNumber,
	price,
	leadTimeDays: null,
	preferred: true,
});
const line = (id: string, more: object = {}) => ({
	id: `l-${id}`,
	productId: id,
	product: { id, units: [] },
	name: id,
	baseUnit: 'pcs',
	gone: false,
	quantity: '24',
	unitId: null,
	unitName: null,
	unitQuantity: null,
	received: '0',
	closed: false,
	orderNumber: 'EN-1',
	price: '2.4',
	sum: '57.60',
	...more,
});
const makeOrder = (more: object = {}) => ({
	id: 'o1',
	number: null as string | null,
	status: 'draft',
	supplier: { ...nord, customerNumber: 'K-1', gone: false },
	deliveryOn: null as string | null,
	overdue: false,
	location: null as object | null,
	note: null as string | null,
	createdBy: { name: 'Kim' },
	createdAt: '2026-12-21T07:00:00Z',
	orderedBy: null as object | null,
	orderedAt: null as string | null,
	cancelledBy: null as object | null,
	cancelledAt: null as string | null,
	lines: [line('Breaker')],
	total: '57.60' as string | null,
	unpricedLines: 0 as number | null,
	revision: 3,
	...more,
});
const placed = (more: object = {}) =>
	makeOrder({
		number: 'B-2026-031',
		status: 'ordered',
		orderedBy: { name: 'Tarek Kaya' },
		orderedAt: '2026-12-21T07:15:00Z',
		...more,
	});
const shoppingItem = (id: string, product: string, source = 'manual') => ({
	id,
	name: product,
	quantity: '5',
	note: null,
	unit: null,
	source,
	onHand: null,
	minQuantity: null,
	onOrder: null as string | null,
	checkedAt: null,
	revision: 1,
	product: {
		id: product,
		name: product,
		baseUnit: 'pcs',
		tracking: 'none',
		shelfLifeDays: null,
		units: [],
	},
});

let modules: string[];
let role: string;
let prices: boolean;
let hasOrders: boolean;
let proposal: ReturnType<typeof low>[];
let order: ReturnType<typeof makeOrder>;
let shopping: ReturnType<typeof shoppingItem>[];
let client: QueryClient;
const plugins = () => {
	client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	return [[VueQueryPlugin, { queryClient: client }] as never, i18n];
};
async function open(path: string) {
	setActivePinia(createPinia());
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
						['orders/suppliers', 'space-suppliers'],
						['history', 'space-history'],
						['catalog', 'catalog'],
						['members', 'space-members'],
						['settings', 'space-settings'],
						['labels', 'space-labels'],
						['import', 'space-import'],
					].map(([path, name]) => ({
						path: path!,
						name: name!,
						component: stub,
					})),
					{
						path: 'orders',
						name: 'space-orders',
						component: OrdersTab,
					},
					{
						path: 'orders/new',
						name: 'space-order-new',
						component: NewOrderView,
					},
					{
						path: 'orders/:orderId',
						name: 'space-order',
						component: OrderView,
					},
				],
			},
		],
	});
	await router.push(path);
	const wrapper = mount(RouterView, {
		attachTo: document.body,
		global: { plugins: [...plugins(), router] },
	});
	await flushPromises();
	return { router, wrapper };
}

beforeEach(() => {
	state.calls.length = 0;
	state.errors = [];
	modules = ['orders', 'shopping', 'minStock', 'units'];
	role = 'manager';
	prices = true;
	hasOrders = true;
	proposal = [low('Breaker', 'Breaker')];
	order = makeOrder();
	shopping = [];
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
				canSeePrices: prices,
				hasSuppliers: true,
				hasOrders,
			},
		}),
		Locations: () => ({
			locations: [{ id: 'h1', name: 'Hall', path: [] }],
		}),
		Suppliers: () => ({
			suppliers: { suppliers: [nord, sued], hasMore: false },
		}),
		SupplierLeadTime: ({ id }) => ({
			supplier: id === 'a' ? nord : sued,
		}),
		SupplierProducts: ({ supplierId }) => ({
			supplierProducts: {
				entries:
					supplierId === 'a'
						? [
								offer('Breaker', 'EN-1', prices ? '2.4' : null),
								offer('Cable', null, prices ? '0.0050' : null),
							]
						: [offer('Breaker', 'S-9', prices ? '2' : null)],
				hasMore: false,
			},
		}),
		OrderProposal: () => ({ lowStock: proposal }),
		Catalog: () => ({
			products: [
				{ id: 'Breaker', name: 'Breaker', baseUnit: 'pcs', units: [] },
				{ id: 'Cable', name: 'Cable', baseUnit: 'pcs', units: [box] },
			],
		}),
		Order: () => ({ order }),
		CreateOrder: ({ input, place }) => ({
			createOrder: {
				id: (input as { id: string }).id,
				number: place ? 'B-2026-001' : null,
				status: place ? 'ordered' : 'draft',
			},
		}),
		UpdateOrder: ({ place }) => ({
			updateOrder: {
				id: 'o1',
				number: place ? 'B-2026-001' : null,
				status: place ? 'ordered' : 'draft',
			},
		}),
		DeleteOrder: () => ({ deleteOrder: true }),
		CancelOrder: () => ({ cancelOrder: { id: 'o1' } }),
		ShoppingList: () => ({ shoppingList: shopping }),
		RemoveShoppingItem: () => ({ removeShoppingItem: true }),
	};
});
afterEach(() => {
	document.body.innerHTML = '';
	i18n.global.locale.value = 'en';
});

it('counts money exactly, each line to whole cents', () => {
	expect(lineCents(1, '0.0050')).toBe(1n);
	expect(lineCents(1, '0.0049')).toBe(0n);
	// As floats 100.59 and 0.61.
	expect(lineCents(100.1, '1.0050')).toBe(10060n);
	expect(lineCents(0.1, '6.15')).toBe(62n);
	expect(lineCents(24, '2.4')).toBe(5760n);
	expect(lineCents(3, '7')).toBe(2100n);
});

describe('from the proposal', () => {
	it('one order per preferred supplier, the others by themselves', async () => {
		proposal = [
			low('Breaker', 'Breaker'),
			low('Cable', 'Cable', {
				product: {
					id: 'Cable',
					name: 'Cable',
					baseUnit: 'pcs',
					units: [box],
				},
				suggestedQuantity: '2',
				suggestedUnit: box,
				onOrder: '12',
			}),
			low('Lamp', 'Lamp', { preferredSupplier: { supplier: sued } }),
			low('Tape', 'Tape', { preferredSupplier: null }),
		];
		await open('/s/s1/orders/new');
		const [north, south] = all('order-group');
		expect(all('order-group')).toHaveLength(2);
		expect(tidy(north!.text())).toContain('Nord');
		expect(values('line-amount', north)).toEqual(['22', '2']);
		expect(values('line-unit', north)).toEqual(['u1']);
		expect(texts('line-on-order', north)).toEqual(['12 ordered']);
		expect(ticks(north)).toEqual([true, true]);
		// 22 x 2.40; 24 x 0.005 are 12 cents.
		expect(texts('line-sum', north)).toEqual(['€52.80', '€0.12']);
		expect(text('order-total', north)).toBe('€52.92');
		expect(tidy(south!.text())).toContain('Lamp');
		expect(text('order-unpriced', south)).toContain('1 item');
		expect(text('order-loose')).toContain('Tape');

		await get('loose-supplier').setValue('b');
		await flushPromises();
		expect(has('order-loose')).toBe(false);
		expect(values('line-amount', all('order-group')[1])).toEqual([
			'22',
			'22',
		]);
		await click('order-place', 1);
		expect(sent('CreateOrder')).toEqual([
			{
				spaceId: 's1',
				input: {
					id: expect.any(String) as string,
					supplierId: 'b',
					deliveryOn: null,
					locationId: null,
					note: null,
					lines: ['Lamp', 'Tape'].map((productId) => ({
						productId,
						quantity: '22',
						unitId: null,
					})),
				},
				place: true,
			},
		]);
		// The other one is still there to be ordered.
		expect(all('order-editor')).toHaveLength(1);
		expect(text('order-done')).toContain('B-2026-001');
		expect(
			get('order-done').find('a[download]').attributes('href')
		).toMatch(/\/orders\/.+\/order\.pdf\?locale=en$/);
	});

	it('what is ordered already is shown and not proposed again', async () => {
		proposal = [
			low('Breaker', 'Breaker', {
				onOrder: '30',
				suggestedQuantity: '0',
			}),
			low('Tape', 'Tape', {
				onOrder: '30',
				suggestedQuantity: '0',
				preferredSupplier: null,
			}),
		];
		await open('/s/s1/orders/new');
		expect(texts('line-on-order')).toEqual(['30 ordered']);
		expect(ticks()).toEqual([false]);
		expect(values('line-amount')).toEqual(['']);
		expect((get('order-place').element as HTMLButtonElement).disabled).toBe(
			true
		);
		expect(has('order-loose')).toBe(false);
	});

	it('amounts change, articles are left out and added', async () => {
		proposal = [low('Breaker', 'Breaker'), low('Lamp', 'Lamp')];
		await open('/s/s1/orders/new');
		await click('line-on', 1);
		await all('line-amount')[0]!.setValue('x');
		await click('order-save');
		expect(sent('CreateOrder')).toEqual([]);
		expect(text('order-group')).toContain(t('stock.quantityInvalid'));
		await all('line-amount')[0]!.setValue('24,5');

		await click('add-article');
		// The article that is there already is not offered.
		expect(texts('pick-option')).toHaveLength(1);
		await click('pick-option');
		await vi.waitFor(() => expect(all('line-amount')).toHaveLength(3));
		await all('line-amount')[2]!.setValue('3');
		await get('line-unit').setValue('u1');
		await get('order-location').setValue('h1');
		await get('order-note').setValue(' Gate 2 ');
		// An answer that is lost is asked for again with the same id.
		state.errors = [{ code: 'INTERNAL' }];
		await click('order-save');
		await click('order-save');
		const [first, second] = sent('CreateOrder') as {
			input: { id: string };
			place: boolean;
		}[];
		expect(second).toEqual(first);
		expect(first).toMatchObject({
			input: {
				locationId: 'h1',
				note: 'Gate 2',
				lines: [
					{ productId: 'Breaker', quantity: '24.5', unitId: null },
					{ productId: 'Cable', quantity: '3', unitId: 'u1' },
				],
			},
			place: false,
		});
		expect(text('order-done')).toContain(t('orders.draftSaved'));
		// A draft is not ordered: nobody was asked.
		expect(confirm).not.toHaveBeenCalled();
	});

	it('starts an empty order for a supplier', async () => {
		proposal = [];
		await open('/s/s1/orders/new');
		expect(has('nothing-low')).toBe(true);
		expect(has('order-editor')).toBe(false);
		await get('other-supplier').setValue('b');
		await click('other-start');
		expect(all('order-editor')).toHaveLength(1);
		expect(text('order-group')).toContain(t('orders.noLines'));
	});

	it('a person without the right sees no price and still orders', async () => {
		role = 'member';
		prices = false;
		await open('/s/s1/orders/new');
		expect(has('order-total')).toBe(false);
		expect(has('line-sum')).toBe(false);
		expect(document.body.textContent).not.toMatch(/€|Price/);
		await click('order-place');
		expect(sent('CreateOrder')).toHaveLength(1);
	});

	it('asks before typed input is lost', async () => {
		const { router } = await open('/s/s1/orders/new');
		await router.push('/s/s1/orders');
		expect(confirm).not.toHaveBeenCalled();
		await router.push('/s/s1/orders/new');
		await flushPromises();
		await get('line-amount').setValue('5');
		vi.mocked(confirm).mockResolvedValue(false);
		await router.push('/s/s1/orders');
		expect(router.currentRoute.value.name).toBe('space-order-new');
		expect(values('line-amount')).toEqual(['5']);
	});
});

describe('ordering and the shopping list', () => {
	it('entries made by hand go only when the person says so', async () => {
		shopping = [
			shoppingItem('i1', 'Breaker'),
			shoppingItem('i2', 'Breaker', 'almostEmpty'),
			shoppingItem('i3', 'Breaker', 'minStock'),
			shoppingItem('i4', 'Lamp'),
		];
		const asked = () =>
			vi
				.mocked(confirm)
				.mock.calls.map(([q]) => (q as { title: string }).title);
		vi.mocked(confirm).mockImplementation((q) =>
			Promise.resolve(
				(q as { title: string }).title !== t('orders.listTitle')
			)
		);
		const first = await open('/s/s1/orders/new');
		await click('order-place');
		expect(asked()).toEqual([
			t('orders.placeTitle', { name: 'Nord' }),
			t('orders.listTitle'),
		]);
		expect(sent('RemoveShoppingItem')).toEqual([]);
		first.wrapper.unmount();

		vi.mocked(confirm).mockResolvedValue(true);
		await open('/s/s1/orders/new');
		await click('order-place');
		expect(sent('RemoveShoppingItem')).toEqual([
			{ id: 'i1' },
			{ id: 'i2' },
		]);
	});

	it('says what is on its way', async () => {
		const mounted = {
			attachTo: document.body,
			global: { plugins: plugins() },
		};
		const props = {
			spaceId: 's1',
			spaceName: 'Store',
			units: true,
			locations: [],
		};
		shopping = [{ ...shoppingItem('i1', 'Breaker'), onOrder: '30' }];
		mount(ShoppingList, {
			...mounted,
			props: {
				...props,
				role: 'member',
				minStock: false,
				batches: false,
				serials: false,
				orders: true,
			},
		});
		await flushPromises();
		expect(texts('shopping-about')).toEqual(['30 pcs ordered']);

		state.answers.LowStock = () => ({
			lowStock: [
				low('Breaker', 'Breaker', {
					onOrder: '30',
					suggestedQuantity: '0',
					location: null,
				}),
				low('Lamp', 'Lamp', { location: null }),
			],
		});
		mount(ReorderTable, {
			...mounted,
			global: { plugins: plugins() },
			props: { ...props, editable: true, open: [] },
		});
		await flushPromises();
		expect(texts('reorder-on-order')).toEqual(['30 pcs ordered']);
		// Only the one that is not covered goes on the list.
		expect(text('reorder-add')).toBe(t('reorder.add', { n: 1 }));
	});
});

describe('a draft', () => {
	it('is changed, saved and ordered', async () => {
		await open('/s/s1/orders/o1');
		expect(values('line-amount')).toEqual(['24']);
		expect(text('order-total')).toBe('€57.60');
		// Another supplier has other prices.
		await get('order-supplier').setValue('b');
		await flushPromises();
		expect(text('order-total')).toBe('€48.00');
		await get('line-amount').setValue('10');
		order = makeOrder({
			revision: 4,
			supplier: { ...sued, customerNumber: null, gone: false },
			lines: [line('Breaker', { quantity: '10' })],
		});
		await click('order-save');
		expect(sent('UpdateOrder')).toEqual([
			{
				spaceId: 's1',
				id: 'o1',
				input: {
					revision: 3,
					supplierId: 'b',
					deliveryOn: null,
					locationId: null,
					note: null,
					lines: [
						{ productId: 'Breaker', quantity: '10', unitId: null },
					],
				},
				place: false,
			},
		]);
		order = placed();
		await click('order-place');
		expect(sent('UpdateOrder')[1]).toMatchObject({
			input: { revision: 4 },
			place: true,
		});
		await vi.waitFor(() =>
			expect(text('order-state')).toBe(t('orders.statuses.ordered'))
		);
		expect(has('order-editor')).toBe(false);
	});

	it('somebody else saved: says what, keeps the input, then goes over it', async () => {
		await open('/s/s1/orders/o1');
		await get('line-amount').setValue('10');
		await get('order-note').setValue('Mine');
		// Seen by a refetch meanwhile: what is typed stays.
		order = makeOrder({
			revision: 5,
			note: 'Theirs',
			lines: [line('Breaker', { quantity: '99' })],
		});
		await client.invalidateQueries({ queryKey: ['orders'] });
		await flushPromises();
		expect(values('line-amount')).toEqual(['10']);

		state.errors = [
			{
				code: 'CONFLICT',
				current: {
					revision: 5,
					supplier: { id: 'a', name: 'Nord' },
					deliveryOn: '2027-01-05',
					locationId: 'h1',
					note: 'Theirs',
					lines: [
						{
							name: 'Breaker',
							baseUnit: 'pcs',
							quantity: '99',
							unitName: null,
							unitQuantity: null,
						},
					],
				},
			},
		];
		await click('order-save');
		const said = text('order-conflict');
		for (const part of [
			t('orders.conflictTitle'),
			'Nord',
			'Breaker 99 pcs',
			'01/05/2027',
			'Hall',
			'Theirs',
		])
			expect(said).toContain(part);
		expect(values('line-amount')).toEqual(['10']);
		expect(values('order-note')).toEqual(['Mine']);
		await click('order-save');
		expect(sent('UpdateOrder').map((v) => v.input)).toMatchObject([
			{ revision: 3 },
			{ revision: 5, note: 'Mine' },
		]);
	});

	it('ordered by somebody else: says so and shows the order', async () => {
		await open('/s/s1/orders/o1');
		await get('line-amount').setValue('10');
		order = placed();
		state.errors = [{ code: 'VALIDATION', reason: 'ORDER_NOT_DRAFT' }];
		await click('order-save');
		await vi.waitFor(() => expect(has('order-editor')).toBe(false));
		expect(toast).toHaveBeenCalledWith({
			type: 'warn',
			title: t('errors.reasons.ORDER_NOT_DRAFT'),
		});
	});

	it('a deleted article is left out, a deleted supplier replaced', async () => {
		order = makeOrder({
			supplier: {
				id: 'z',
				name: 'Gone Ltd',
				customerNumber: null,
				gone: true,
			},
			lines: [
				line('Breaker'),
				line('Old', { product: null, gone: true }),
			],
		});
		await open('/s/s1/orders/o1');
		expect(ticks()).toEqual([true, false]);
		const place = () => get('order-place').element as HTMLButtonElement;
		expect(place().disabled).toBe(true);
		expect(text('order-editor')).toContain('Gone Ltd');
		await get('order-supplier').setValue('a');
		await flushPromises();
		expect(place().disabled).toBe(false);
		await click('order-place');
		expect(sent('UpdateOrder')[0]).toMatchObject({
			input: { supplierId: 'a', lines: [{ productId: 'Breaker' }] },
		});
	});

	it('keeps the unit of an article the person does not see', async () => {
		order = makeOrder({
			lines: [
				line('Hidden', {
					product: null,
					unitId: 'u9',
					unitName: 'Roll',
					unitQuantity: '2',
					quantity: '100',
				}),
			],
		});
		await open('/s/s1/orders/o1');
		expect(values('line-amount')).toEqual(['2']);
		await get('order-note').setValue('x');
		await click('order-save');
		expect(sent('UpdateOrder')[0]).toMatchObject({
			input: {
				lines: [{ productId: 'Hidden', quantity: '2', unitId: 'u9' }],
			},
		});
	});

	it('is deleted after a question', async () => {
		const { router } = await open('/s/s1/orders/o1');
		await get('line-amount').setValue('10');
		vi.mocked(confirm).mockResolvedValue(false);
		await click('order-delete');
		expect(sent('DeleteOrder')).toEqual([]);
		vi.mocked(confirm).mockReset().mockResolvedValue(true);
		await click('order-delete');
		expect(sent('DeleteOrder')).toEqual([
			{ spaceId: 's1', id: 'o1', revision: 3 },
		]);
		await vi.waitFor(() =>
			expect(router.currentRoute.value.name).toBe('space-orders')
		);
		// Once, about deleting: the typed input goes with the draft.
		expect(confirm).toHaveBeenCalledTimes(1);
	});

	it('a viewer reads it, and with the module off everybody', async () => {
		role = 'viewer';
		const first = await open('/s/s1/orders/o1');
		expect(has('order-editor')).toBe(false);
		expect(has('order-delete')).toBe(false);
		expect(has('order-pdf')).toBe(true);
		first.wrapper.unmount();
		role = 'member';
		modules = [];
		await open('/s/s1/orders/o1');
		expect(has('order-editor')).toBe(false);
		expect(has('order-delete')).toBe(true);
	});
});

describe('an order', () => {
	it('shows lines, sum, course and delivery', async () => {
		order = placed({
			overdue: true,
			deliveryOn: '2026-12-23',
			location: { id: 'h1', name: 'Hall', path: [] },
			lines: [
				line('Breaker', { received: '20' }),
				line('Cable', {
					quantity: '100',
					unitName: 'Roll',
					unitQuantity: '2',
					price: null,
					sum: null,
				}),
			],
			unpricedLines: 1,
		});
		await open('/s/s1/orders/o1');
		const page = tidy(document.body.textContent ?? '');
		for (const part of [
			'Order B-2026-031',
			'20 of 24 pcs',
			'2 Roll (100 pcs)',
			'€2.40 / pcs',
			'€57.60',
			t('orders.unpriced', 1),
			'Tarek Kaya',
			'12/23/2026',
			t('orders.overdue'),
			'Hall',
			'K-1',
		])
			expect(page).toContain(part);
		expect(get('order-pdf').attributes('href')).toBe(
			'/api/v1/spaces/s1/orders/o1/order.pdf?locale=en'
		);
		// Something arrived.
		expect(has('order-cancel')).toBe(false);
	});

	it('is cancelled by a manager after a question', async () => {
		order = placed();
		role = 'member';
		const first = await open('/s/s1/orders/o1');
		expect(has('order-cancel')).toBe(false);
		first.wrapper.unmount();
		role = 'manager';
		await open('/s/s1/orders/o1');
		await click('order-cancel');
		expect(sent('CancelOrder')).toEqual([
			{ spaceId: 's1', id: 'o1', revision: 3 },
		]);
	});

	it('shows no price to a person without the right', async () => {
		order = placed({
			lines: [line('Breaker', { price: null, sum: null })],
			total: null,
			unpricedLines: null,
		});
		prices = false;
		role = 'member';
		await open('/s/s1/orders/o1');
		expect(has('order-total')).toBe(false);
		expect(document.body.textContent).not.toMatch(/€|Price|Sum/);
	});
});

describe('the list', () => {
	const row = (more: object = {}) => ({
		id: 'o1',
		number: 'B-2026-031',
		status: 'partial',
		supplier: { name: 'Nord' },
		deliveryOn: '2026-12-23',
		overdue: true,
		lineCount: 4,
		receivedCount: 2,
		total: '246.60',
		...more,
	});
	beforeEach(() => {
		state.answers.Orders = ({ skip }) => ({
			orders: skip
				? {
						orders: [
							row({
								id: 'o9',
								number: 'B-9',
								lineCount: 1,
								receivedCount: 0,
							}),
						],
						hasMore: false,
					}
				: {
						orders: [
							row({
								id: 'o2',
								number: null,
								status: 'draft',
								deliveryOn: null,
								overdue: false,
								total: null,
							}),
							row(),
						],
						hasMore: true,
					},
		});
	});

	it('shows, filters and pages', async () => {
		await open('/s/s1/orders');
		expect(body.get('[aria-current="page"]').text()).toBe(t('orders.tab'));
		expect(texts('order-link')).toEqual([
			t('orders.draftFor', { name: 'Nord' }),
			'B-2026-031',
		]);
		const page = tidy(document.body.textContent ?? '');
		expect(page).toContain('2 of 4 items');
		expect(page).toContain('€246.60');
		expect(all('order-overdue')).toHaveLength(1);
		await click('orders-more');
		expect(texts('order-link')).toContain('B-9');
		expect(tidy(document.body.textContent ?? '')).toContain('0 of 1 item');
		await get('order-status').setValue('partial');
		await flushPromises();
		expect(sent('Orders').at(-1)).toMatchObject({
			status: ['partial'],
			skip: 0,
		});
		await get('order-search').setValue('nord');
		await vi.waitFor(() =>
			expect(sent('Orders').at(-1)).toMatchObject({ search: 'nord' })
		);
	});

	it('without the right there is no value', async () => {
		prices = false;
		await open('/s/s1/orders');
		expect(has('order-link')).toBe(true);
		expect(document.body.textContent).not.toContain(t('orders.value'));
	});

	it('with the module off it stays while there are orders', async () => {
		modules = [];
		const first = await open('/s/s1/orders');
		expect(has('order-link')).toBe(true);
		expect(has('order-new')).toBe(false);
		expect(document.body.textContent).toContain(t('orders.moduleOff'));
		await first.router.push('/s/s1');
		await flushPromises();
		await click('export');
		expect(
			body.find('a[href="/api/v1/spaces/s1/export/orders.csv"]').exists()
		).toBe(true);
		first.wrapper.unmount();
		hasOrders = false;
		await open('/s/s1');
		expect(document.body.textContent).not.toContain(t('orders.tab'));
	});

	it('a viewer starts no order', async () => {
		role = 'viewer';
		const first = await open('/s/s1/orders');
		expect(has('order-new')).toBe(false);
		first.wrapper.unmount();
		await open('/s/s1/orders/new');
		expect(has('order-editor')).toBe(false);
	});
});

it('merging says what becomes of the orders with both products', async () => {
	const usage = (id: string) => ({
		product: { id, name: id, baseUnit: 'pcs' },
		stock: '1',
		codes: 0,
		movements: 0,
	});
	state.answers.MergePreview = () => ({
		mergePreview: {
			keep: usage('Breaker'),
			drop: usage('Lamp'),
			result: usage('Breaker'),
			sharedSuppliers: [],
			batchSuppliers: [],
			sharedDrafts: 1,
			sharedOrders: 2,
		},
	});
	mount(MergeDialog, {
		attachTo: document.body,
		global: { plugins: plugins() },
		props: {
			spaceId: 's1',
			product: { id: 'Breaker', name: 'Breaker' },
			otherId: 'Lamp',
		},
	});
	await flushPromises();
	expect(text('merge-orders')).toBe(
		t('merge.drafts', 1) + t('merge.orders', 2)
	);
});
