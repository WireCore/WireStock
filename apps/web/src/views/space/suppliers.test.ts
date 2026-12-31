import { DOMWrapper, flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import type { Component } from 'vue';
import { createMemoryHistory, createRouter, RouterView } from 'vue-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	Autocomplete,
	confirm,
	NumberInput,
	toast,
} from '@wirecore/wirelayer-vue';
import ProductEditor from '../../components/catalog/ProductEditor.vue';
import ProductPurchase from '../../components/catalog/ProductPurchase.vue';
import ReceiveDialog from '../../components/stock/ReceiveDialog.vue';
import PriceField from '../../components/suppliers/PriceField.vue';
import { i18n } from '../../i18n';
import { parsePrice, priceText, typedPrice } from '../../lib/prices';
import { operationName } from '../../lib/testGql';
import BatchView from './BatchView.vue';
import SpaceLayout from './SpaceLayout.vue';
import SuppliersTab from './SuppliersTab.vue';

type Vars = Record<string, unknown>;
type State = {
	calls: { name: string; vars: Vars }[];
	answers: Record<string, (vars: Vars) => unknown>;
	error: object | null;
};
const state = vi.hoisted((): State => ({
	calls: [],
	answers: {},
	/// Refuses the next mutation with this.
	error: null,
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
		if (mutation && state.error) {
			const failure = Object.assign(new Error('x'), state.error);
			state.error = null;
			return Promise.reject(failure);
		}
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
const all = (id: string) => body.findAll(`[data-testid="${id}"]`);
const get = (id: string) => body.get(`[data-testid="${id}"]`);
const has = (id: string) => all(id).length > 0;
const tidy = (text: string) => text.replace(/\s+/g, ' ').trim();
const text = (id: string) => tidy(get(id).text());
const value = (id: string) =>
	(get(id).element as HTMLInputElement | HTMLSelectElement).value;
const sent = (name: string) =>
	state.calls.filter((c) => c.name === name).map((c) => c.vars);
const input = (name: string) => sent(name).map((v) => v.input);
async function click(id: string, i = 0) {
	await all(id).at(i)!.trigger('click');
	await flushPromises();
}
async function submit(id: string) {
	await get(id).trigger('submit');
	await flushPromises();
}

const nord = {
	id: 'a',
	name: 'Nord',
	customerNumber: 'K-1',
	email: null,
	leadTimeDays: 2,
	productCount: 1,
	revision: 3,
};
const cable = { ...nord, id: 'b', name: 'Cable & Co', productCount: 0 };
const screws = { id: 'p1', name: 'Screws', baseUnit: 'pcs' };
const entry = (more: object = {}) => ({
	supplier: nord,
	product: screws,
	orderNumber: 'EN-1',
	price: '2.4',
	leadTimeDays: null,
	preferred: true,
	...more,
});

let modules: string[];
let role: string;
let prices: boolean;
let hasSuppliers: boolean;
let entries: ReturnType<typeof entry>[];
const plugins = () => [
	[
		VueQueryPlugin,
		{
			queryClient: new QueryClient({
				defaultOptions: { queries: { retry: false } },
			}),
		},
	] as never,
	i18n,
];
async function open(path = '/s/s1/orders/suppliers') {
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
						['orders', 'space-orders'],
						['batches', 'space-batches'],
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
						path: 'orders/suppliers',
						name: 'space-suppliers',
						component: SuppliersTab,
					},
					{
						path: 'batches/:lotId',
						name: 'space-batch',
						component: BatchView,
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
const only = (component: Component, props: object) =>
	mount(component, {
		props,
		attachTo: document.body,
		global: { plugins: plugins(), stubs: { BarcodeScanner: true } },
	});

beforeEach(() => {
	state.calls.length = 0;
	state.error = null;
	modules = ['orders'];
	role = 'manager';
	prices = true;
	hasSuppliers = true;
	entries = [entry()];
	vi.mocked(confirm).mockReset().mockResolvedValue(false);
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
				hasSuppliers,
			},
		}),
		Locations: () => ({
			locations: [{ id: 'l1', name: 'Shelf', path: [] }],
		}),
		Suppliers: ({ search }) => ({
			suppliers: {
				suppliers: search ? [] : [cable, nord],
				hasMore: false,
			},
		}),
		SupplierCount: () => ({ supplier: { productCount: 4 } }),
		SupplierProducts: () => ({
			supplierProducts: { entries, hasMore: false },
		}),
		Catalog: () => ({
			products: [
				{ ...screws, category: 'Small parts', imageUrl: null },
				{ id: 'p2', name: 'Nails', baseUnit: 'kg', imageUrl: null },
			],
		}),
		CreateSupplier: ({ input }) => ({
			createSupplier: {
				...(input as object),
				id: 'new',
				productCount: 0,
				revision: 1,
			},
		}),
		UpdateSupplier: ({ input }) => ({
			updateSupplier: { ...nord, ...(input as object), revision: 4 },
		}),
		DeleteSupplier: () => ({ deleteSupplier: true }),
		SetSupplierProduct: () => ({ setSupplierProduct: { preferred: true } }),
		RemoveSupplierProduct: () => ({ removeSupplierProduct: true }),
		SetPreferredSupplier: () => ({
			setPreferredSupplier: { preferred: true },
		}),
	};
});
afterEach(() => {
	document.body.innerHTML = '';
	i18n.global.locale.value = 'en';
});

describe('a price', () => {
	it('takes comma and point and up to four decimals', () => {
		expect(['2,40', ' 2.4 ', '0', '0,7425', '12'].map(parsePrice)).toEqual([
			'2.40',
			'2.4',
			'0',
			'0.7425',
			'12',
		]);
		expect(
			['', '-1', '1,23456', '1.234,50', '1 000', '2 €', ',5'].map(
				parsePrice
			)
		).toEqual(Array(7).fill(null));
	});

	it('shows two decimals, and more only where there are any', () => {
		i18n.global.locale.value = 'de';
		const shown = ['2.4000', '0.7425', '1234.5', '0'].map((p) =>
			tidy(priceText(p, 'Stück'))
		);
		expect(shown).toEqual([
			'2,40 € / Stück',
			'0,7425 € / Stück',
			'1.234,50 € / Stück',
			'0,00 € / Stück',
		]);
		// Without grouping it can be typed back.
		expect(typedPrice('1234.5')).toBe('1234,50');
		expect(typedPrice(null)).toBe('');
	});

	it('the field says how it reads what is typed', async () => {
		const wrapper = only(PriceField, { modelValue: '', unit: 'pcs' });
		expect(wrapper.text()).toContain(t('suppliers.priceHint'));
		expect(wrapper.text()).toContain('€ / pcs');
		await get('price').setValue('1.234');
		expect(wrapper.emitted('update:modelValue')).toEqual([['1.234']]);
		await wrapper.setProps({ modelValue: '1.234' });
		expect(wrapper.text()).toContain('€1.234 / pcs');
		await wrapper.setProps({ modelValue: '1.234,5', invalid: true });
		expect(wrapper.text()).toContain(t('suppliers.priceInvalid'));
	});
});

describe('the page', () => {
	it('is a tab with the module, and the export stays without it', async () => {
		const { wrapper } = await open();
		expect(has('supplier-search')).toBe(true);
		expect(body.get('[aria-current="page"]').text()).toBe(t('orders.tab'));
		expect(all('supplier-row').map((r) => tidy(r.text()))).toEqual([
			'Cable & Cono items',
			'Nord1 item',
		]);
		wrapper.unmount();

		modules = [];
		const off = await open();
		expect(has('supplier-search')).toBe(false);
		expect(sent('Suppliers')).toHaveLength(1);
		expect(document.body.textContent).not.toContain(t('orders.tab'));
		await off.router.push('/s/s1');
		await flushPromises();
		await click('export');
		const link = () =>
			body.find('a[href="/api/v1/spaces/s1/export/suppliers.csv"]');
		expect(link().exists()).toBe(true);
		off.wrapper.unmount();

		hasSuppliers = false;
		await open('/s/s1');
		await click('export');
		expect(link().exists()).toBe(false);
	});

	it('creates a supplier, empty fields as none', async () => {
		await open();
		await click('supplier-new');
		expect(has('assign')).toBe(false);
		await submit('supplier-form');
		expect(text('supplier-form')).toContain(t('stock.nameMissing'));
		expect(sent('CreateSupplier')).toEqual([]);

		await get('supplier-name').setValue(' Hansen ');
		await get('supplier-email').setValue('orders@');
		state.error = { code: 'VALIDATION', reason: 'EMAIL' };
		await submit('supplier-form');
		expect(text('supplier-form')).toContain(t('errors.reasons.EMAIL'));
		expect(has('supplier-error')).toBe(false);
		expect(value('supplier-name')).toBe(' Hansen ');

		await get('supplier-email').setValue('');
		state.error = { code: 'VALIDATION', reason: 'SUPPLIER_TAKEN' };
		await submit('supplier-form');
		expect(text('supplier-form')).toContain(
			t('errors.reasons.SUPPLIER_TAKEN')
		);
		expect(text('supplier-form')).not.toContain(t('errors.reasons.EMAIL'));

		await submit('supplier-form');
		expect(sent('CreateSupplier').at(-1)).toEqual({
			spaceId: 's1',
			input: {
				name: 'Hansen',
				customerNumber: null,
				email: null,
				leadTimeDays: null,
			},
		});
		// It is open now, to assign products.
		expect(value('supplier-name')).toBe('Hansen');
		expect(has('assign')).toBe(true);
	});

	it('a conflict shows what is saved now and saves against it', async () => {
		await open();
		await click('supplier-row', 1);
		await get('supplier-name').setValue('North');
		state.error = {
			code: 'CONFLICT',
			current: {
				id: 'a',
				name: 'Nord Ltd',
				leadTimeDays: 5,
				revision: 9,
			},
		};
		await submit('supplier-form');
		expect(has('supplier-conflict')).toBe(true);
		expect(value('supplier-name')).toBe('Nord Ltd');
		await submit('supplier-form');
		expect(input('UpdateSupplier').at(-1)).toMatchObject({
			name: 'Nord Ltd',
			leadTimeDays: 5,
			revision: 9,
		});
		expect(has('supplier-conflict')).toBe(false);
	});

	it('deletes only after naming what is lost, as of now', async () => {
		await open();
		await click('supplier-row', 1);
		await click('supplier-delete');
		const { description } = vi.mocked(confirm).mock.calls[0]![0];
		expect(description).toContain('4 items lose');
		expect(description).toContain('preferred supplier');
		expect(sent('DeleteSupplier')).toEqual([]);
		vi.mocked(confirm).mockResolvedValue(true);
		await click('supplier-delete');
		expect(sent('DeleteSupplier')).toEqual([
			{ spaceId: 's1', id: 'a', revision: 3 },
		]);
		expect(has('supplier-form')).toBe(false);
	});

	it('asks before typed input is lost', async () => {
		const { router } = await open();
		await click('supplier-row', 1);
		await click('supplier-row', 0);
		expect(confirm).not.toHaveBeenCalled();
		await get('supplier-name').setValue('Typed');
		await click('supplier-row', 1);
		await click('supplier-new');
		await router.push('/s/s1');
		await flushPromises();
		expect(confirm).toHaveBeenCalledTimes(3);
		expect(value('supplier-name')).toBe('Typed');
		vi.mocked(confirm).mockResolvedValue(true);
		await click('supplier-row', 1);
		expect(value('supplier-name')).toBe('Nord');
		await click('assign');
		await click('pick-option', 1);
		await get('order-number').setValue('77');
		vi.mocked(confirm).mockResolvedValue(false);
		await router.push('/s/s1');
		await flushPromises();
		expect(has('other')).toBe(false);
	});

	it('others read, without a price column', async () => {
		role = 'member';
		prices = false;
		entries = [entry({ price: null })];
		await open();
		expect(has('supplier-new')).toBe(false);
		await click('supplier-row', 1);
		for (const id of ['supplier-save', 'supplier-delete', 'assign'])
			expect(has(id)).toBe(false);
		expect(
			(get('supplier-name').element as HTMLInputElement).disabled
		).toBe(true);
		const table = text('supplier-products');
		expect(table).toContain('EN-1');
		expect(table).toContain('2 days');
		expect(table).not.toContain(t('suppliers.price'));
		expect(table).not.toContain('€');
	});
});

describe('a product at a supplier', () => {
	it('is found, priced and assigned', async () => {
		entries = [];
		await open();
		await click('supplier-row', 1);
		await click('assign');
		await click('pick-option', 1);
		expect(text('entry-pair')).toBe('NailsNord');
		await get('order-number').setValue(' N-7 ');
		await get('price').setValue('1.234,5');
		await submit('entry-form');
		expect(text('entry-form')).toContain(t('suppliers.priceInvalid'));
		expect(sent('SetSupplierProduct')).toEqual([]);
		await get('price').setValue('0,7425');
		await submit('entry-form');
		expect(input('SetSupplierProduct')).toEqual([
			{
				supplierId: 'a',
				productId: 'p2',
				orderNumber: 'N-7',
				price: '0.7425',
			},
		]);
		expect(has('entry-form')).toBe(false);
	});

	it('shows what was assigned already instead of overwriting it', async () => {
		await open();
		await click('supplier-row', 1);
		await click('assign');
		await click('pick-option', 0);
		expect(value('order-number')).toBe('EN-1');
		expect(value('price')).toBe('2.40');
		await click('entry-remove');
		expect(sent('RemoveSupplierProduct')).toEqual([]);
		// It is the preferred one.
		expect(vi.mocked(confirm).mock.calls[0]![0].description).toContain(
			'Screws then has no preferred supplier'
		);
		vi.mocked(confirm).mockResolvedValue(true);
		await click('entry-remove');
		expect(sent('RemoveSupplierProduct')).toEqual([
			{ spaceId: 's1', supplierId: 'a', productId: 'p1' },
		]);
	});

	it('sends only what was typed, and what the form showed', async () => {
		entries = [entry({ preferred: false })];
		await open();
		await click('supplier-row', 1);
		await click('entry-edit');
		await get('order-number').setValue('EN-2');
		await submit('entry-form');
		expect(input('SetSupplierProduct')).toEqual([
			{
				supplierId: 'a',
				productId: 'p1',
				orderNumber: 'EN-2',
				seen: { orderNumber: 'EN-1', price: '2.4', leadTimeDays: null },
			},
		]);
		await click('entry-edit');
		await click('entry-remove');
		expect(vi.mocked(confirm).mock.calls[0]![0].description).toBe(
			t('suppliers.unassignText')
		);
	});

	it('changed by somebody else keeps what was typed and says so', async () => {
		await open();
		await click('supplier-row', 1);
		await click('entry-edit');
		await get('price').setValue('2,50');
		entries = [entry({ orderNumber: 'EN-9', price: '3.1' })];
		state.error = {
			code: 'CONFLICT',
			current: { orderNumber: 'EN-9', price: '3.1', leadTimeDays: 4 },
		};
		await submit('entry-form');
		expect(value('price')).toBe('2,50');
		expect(value('order-number')).toBe('EN-9');
		expect(text('entry-conflict')).toContain('Price €3.10 / pcs.');
		expect(has('entry-error')).toBe(false);
		// The table behind shows what is saved now.
		expect(text('supplier-products')).toContain('€3.10 / pcs');
		// Read: now it goes over it.
		await submit('entry-form');
		expect(input('SetSupplierProduct').at(-1)).toEqual({
			supplierId: 'a',
			productId: 'p1',
			price: '2.50',
			seen: { orderNumber: 'EN-9', price: '3.1', leadTimeDays: 4 },
		});
		expect(has('entry-form')).toBe(false);
	});

	it('removed by somebody else is assigned again with what is there', async () => {
		await open();
		await click('supplier-row', 1);
		await click('entry-edit');
		await get('price').setValue('2,50');
		state.error = { code: 'CONFLICT', current: null };
		await submit('entry-form');
		expect(text('entry-conflict')).toContain(t('suppliers.entryGone'));
		await submit('entry-form');
		expect(input('SetSupplierProduct').at(-1)).toEqual({
			supplierId: 'a',
			productId: 'p1',
			orderNumber: 'EN-1',
			price: '2.50',
		});
	});

	it('asks before what was typed is dropped', async () => {
		await open();
		await click('supplier-row', 1);
		await click('entry-edit');
		await click('entry-cancel');
		expect(confirm).not.toHaveBeenCalled();
		expect(has('entry-form')).toBe(false);
		await click('entry-edit');
		await get('order-number').setValue('77');
		await click('entry-cancel');
		await get('order-number').trigger('keydown', { key: 'Escape' });
		await flushPromises();
		expect(confirm).toHaveBeenCalledTimes(2);
		expect(value('order-number')).toBe('77');
		vi.mocked(confirm).mockResolvedValue(true);
		await click('entry-cancel');
		expect(has('entry-form')).toBe(false);
	});

	it('sends no price without the right to see it', async () => {
		prices = false;
		entries = [entry({ price: null })];
		await open();
		await click('supplier-row', 1);
		await click('entry-edit');
		expect(has('price')).toBe(false);
		await submit('entry-form');
		expect(input('SetSupplierProduct')[0]).not.toHaveProperty('price');
	});
});

describe('the section of a product', () => {
	const props = {
		spaceId: 's1',
		product: screws,
		canEdit: true,
		prices: true,
	};
	beforeEach(() => {
		entries = [
			entry(),
			entry({
				supplier: cable,
				orderNumber: null,
				price: '0.7425',
				leadTimeDays: 9,
				preferred: false,
			}),
		];
	});

	it('names the suppliers and changes the preferred one', async () => {
		only(ProductPurchase, props);
		await flushPromises();
		const rows = get('product-purchase')
			.findAll('tbody tr')
			.map((r) => tidy(r.text()));
		expect(rows[0]).toContain(t('suppliers.preferred'));
		expect(rows[0]).toContain('€2.40 / pcs');
		expect(rows[0]).toContain('2 days');
		expect(rows[1]).not.toContain(t('suppliers.preferred'));
		expect(rows[1]).toContain('€0.7425 / pcs');
		expect(rows[1]).toContain('9 days');
		await click('prefer');
		expect(sent('SetPreferredSupplier')).toEqual([
			{ spaceId: 's1', supplierId: 'b', productId: 'p1' },
		]);
		expect(sent('SupplierProducts')).toHaveLength(2);
	});

	it('assigns a supplier', async () => {
		entries = [];
		only(ProductPurchase, props);
		await flushPromises();
		expect(text('product-purchase')).toContain(t('suppliers.purchaseNone'));
		await click('assign-supplier');
		await click('pick-option', 0);
		await submit('entry-form');
		expect(input('SetSupplierProduct')).toEqual([
			{
				supplierId: 'b',
				productId: 'p1',
			},
		]);
	});

	it('others read it without prices', async () => {
		only(ProductPurchase, { ...props, canEdit: false, prices: false });
		await flushPromises();
		expect(text('product-purchase')).toContain('Cable & Co');
		expect(text('product-purchase')).not.toContain('€');
		for (const id of ['prefer', 'entry-edit', 'assign-supplier'])
			expect(has(id)).toBe(false);
	});
});

it('going back from a product asks before typed input is lost', async () => {
	const stub = { template: '<i />' };
	const page = {
		components: { ProductEditor },
		data: () => ({
			product: { ...screws, codes: [], revision: 1 },
		}),
		template: `<ProductEditor space-id="s1" :product="product" can-edit prices :modules="['orders']" />`,
	};
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [
			{ path: '/', component: stub },
			{ path: '/product', component: page },
		],
	});
	await router.push('/');
	await router.push('/product');
	mount(RouterView, {
		attachTo: document.body,
		global: { plugins: [...plugins(), router] },
	});
	await flushPromises();
	const back = async () => {
		router.back();
		await new Promise((done) => setTimeout(done));
		await flushPromises();
		return router.currentRoute.value.path;
	};
	await click('entry-edit');
	await get('order-number').setValue('77');
	expect(await back()).toBe('/product');
	expect(confirm).toHaveBeenCalledTimes(1);
	expect(value('order-number')).toBe('77');
	// Nothing typed: no question.
	await get('order-number').setValue('EN-1');
	expect(await back()).toBe('/');
	expect(confirm).toHaveBeenCalledTimes(1);
});

describe('the supplier of a batch', () => {
	async function receive(orders: boolean) {
		state.answers.LookupCode = () => ({
			lookupCode: {
				existsInCatalog: true,
				product: { ...screws, tracking: 'batch' },
			},
		});
		state.answers.Lots = () => ({
			lots: [
				{ id: 'x', code: 'L1', kind: 'batch', supplier: cable },
				{ id: 'y', code: 'L2', kind: 'batch', supplier: null },
			],
		});
		const wrapper = only(ReceiveDialog, {
			spaceId: 's1',
			locationId: 'l1',
			initialMode: 'code',
			batches: true,
			orders,
			locations: [{ id: 'l1', name: 'Shelf', path: [] }],
		});
		await get('code').setValue('4006381333931');
		await get('code-use').trigger('submit');
		await flushPromises();
		await get('quantity').setValue('5');
		// As the WireLayer field reports it (jsdom typing does not reach Ark).
		return async (code: string) => {
			wrapper
				.findComponent(Autocomplete as Component)
				.vm.$emit('update:modelValue', code);
			await flushPromises();
		};
	}

	it('is chosen when it comes in; a known one has its own', async () => {
		const code = await receive(true);
		await code('L3');
		expect(value('lot-supplier')).toBe('');
		expect(get('lot-supplier').get('option').text()).toBe('No supplier');
		await get('lot-supplier').setValue('a');
		await code('L1');
		expect(value('lot-supplier')).toBe('b');
		expect(
			(get('lot-supplier').element as HTMLSelectElement).disabled
		).toBe(true);
		state.error = { code: 'VALIDATION' };
		await click('book-submit');
		expect(input('Book')[0]).not.toHaveProperty('supplierId');
		await code('L2');
		await click('book-submit');
		expect(input('Book').at(-1)).toMatchObject({
			lotCode: 'L2',
			supplierId: 'a',
		});
	});

	it('says when the batch kept another one', async () => {
		const code = await receive(true);
		state.answers.Book = () => ({
			book: {
				movement: { id: 'm', parts: [] },
				lotMissing: false,
				keptSuppliers: [{ name: 'Cable & Co' }],
			},
		});
		await code('L3');
		await get('lot-supplier').setValue('a');
		await click('book-submit');
		const [told] = vi.mocked(toast).mock.calls.at(-1)!;
		expect(told).toMatchObject({
			type: 'warn',
			title: t('suppliers.keptTitle'),
		});
		expect(told.description).toContain('Cable & Co');
	});

	it('is not asked for with the module off', async () => {
		const code = await receive(false);
		await code('L3');
		expect(has('lot-supplier')).toBe(false);
		await code('L1');
		expect(has('lot-supplier')).toBe(false);
		expect(sent('Suppliers')).toEqual([]);
	});

	const traced = (supplier: object | null) => {
		state.answers.LotTrace = () => ({
			lotTrace: {
				lot: {
					id: 'x',
					code: 'L1',
					kind: 'batch',
					expiresOn: null,
					supplier,
				},
				product: screws,
				spaces: [{ id: 's1', name: 'Store' }],
				elsewhere: false,
				received: '5',
				corrected: '0',
				used: '0',
				inStock: '5',
				steps: [],
				places: [],
				uses: [],
			},
		});
	};

	it('is on its page, also with the module off', async () => {
		modules = ['batches'];
		traced({ id: 'b', name: 'Cable & Co' });
		await open('/s/s1/batches/x');
		expect(text('figures')).toContain('SupplierCable & Co');
		expect(has('lot-supplier-edit')).toBe(false);
	});

	it('is corrected there by a manager', async () => {
		// Deleted meanwhile, it can stay.
		traced({ id: 'gone', name: 'Old Ltd' });
		await open('/s/s1/batches/x');
		await click('lot-supplier-edit');
		expect(value('lot-supplier')).toBe('gone');
		expect(
			get('lot-supplier')
				.findAll('option')
				.map((o) => o.text())
		).toEqual(['No supplier', 'Old Ltd', 'Cable & Co', 'Nord']);
		await get('lot-supplier').setValue('a');
		state.error = { code: 'VALIDATION', reason: 'SUPPLIER_GONE' };
		await submit('lot-supplier-form');
		expect(text('lot-supplier-form')).toContain(
			t('errors.reasons.SUPPLIER_GONE')
		);
		state.answers.SetLotSupplier = () => ({ setLotSupplier: { id: 'x' } });
		traced(null);
		await get('lot-supplier').setValue('');
		await submit('lot-supplier-form');
		expect(sent('SetLotSupplier').map((v) => v.supplierId)).toEqual([
			'a',
			null,
		]);
		expect(has('lot-supplier-form')).toBe(false);
		expect(text('figures')).toContain('SupplierNo supplier');
	});

	it('saved without a change sends nothing', async () => {
		traced({ id: 'a', name: 'Nord' });
		await open('/s/s1/batches/x');
		await click('lot-supplier-edit');
		await submit('lot-supplier-form');
		expect(sent('SetLotSupplier')).toEqual([]);
		expect(has('lot-supplier-form')).toBe(false);
	});

	it('is only read by the others', async () => {
		role = 'member';
		traced(null);
		await open('/s/s1/batches/x');
		expect(text('figures')).not.toContain('Supplier');
		expect(has('lot-supplier-edit')).toBe(false);
	});
});

it('the lead time is typed as whole days', async () => {
	const { wrapper } = await open();
	await click('supplier-row', 1);
	wrapper
		.findComponent(NumberInput as Component)
		.vm.$emit('update:modelValue', 14);
	await submit('supplier-form');
	expect(input('UpdateSupplier')[0]).toMatchObject({ leadTimeDays: 14 });
});
