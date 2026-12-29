import {
	DOMWrapper,
	enableAutoUnmount,
	flushPromises,
	mount,
} from '@vue/test-utils';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { i18n } from '../../i18n';
import { operationName } from '../../lib/testGql';
import ReceiveDialog from './ReceiveDialog.vue';

const calls = vi.hoisted(() => ({ books: [] as Record<string, unknown>[] }));
let failFirst = false;
let lookup: Record<string, unknown> = {};
let totalsFail = false;
let noProducts = false;
let products: (() => Promise<unknown>) | undefined;
let lookupGate = Promise.resolve();
let known: Record<string, unknown>[] = [];
let lookups: string[] = [];
let settings: string[] = [];
let defaultLocationId: string | null = null;
/// Holds back the default location.
let settingGate: Promise<unknown> = Promise.resolve();
const catalogMilk = {
	product: { id: 'p1', name: 'Whole milk', baseUnit: 'l', shelfLifeDays: 14 },
};
vi.mock('../scan/BarcodeScanner.vue', () => ({
	default: {
		emits: ['detected'],
		template:
			'<button type="button" data-testid="fake-scan" @click="$emit(\'detected\', \'3017620422003\')" />',
	},
}));
vi.mock('../../lib/graphql', () => ({
	gql: vi.fn(
		(
			document: TypedDocumentNode,
			vars: { input: Record<string, unknown> }
		) => {
			const name = operationName(document);
			if (name === 'Book') {
				calls.books.push(vars.input);
				return failFirst && calls.books.length === 1
					? Promise.reject(
							Object.assign(new Error('x'), { code: 'INTERNAL' })
						)
					: Promise.resolve({ book: { movement: { id: 'm' } } });
			}
			if (name === 'ProductSetting') {
				settings.push(
					(vars as unknown as { productId: string }).productId
				);
				return settingGate.then(() => ({
					productSetting: { defaultLocationId },
				}));
			}
			if (name === 'ProductDatabase')
				return Promise.resolve({ searchProductDatabase: known });
			if (name === 'Products' && products) return products();
			if (name === 'LookupCode') {
				lookups.push((vars as unknown as { code: string }).code);
				return lookupGate.then(() => ({
					lookupCode: {
						product: null,
						existsInCatalog: false,
						suggestion: null,
						...lookup,
					},
				}));
			}
			if (name === 'StockTotals')
				return totalsFail
					? Promise.reject(new Error('down'))
					: Promise.resolve({
							stockTotals: [
								{ product: { id: 'p1' }, quantity: '2' },
							],
						});
			return Promise.resolve({
				products: noProducts
					? []
					: [
							{
								id: 'p1',
								name: 'Whole milk',
								category: 'Dairy',
								baseUnit: 'l',
								shelfLifeDays: 14,
							},
							{
								id: 'p2',
								name: 'Buttermilk',
								category: 'Dairy',
								baseUnit: 'l',
								shelfLifeDays: null,
							},
						],
			});
		}
	),
}));

const locations = [
	{
		id: 'l1',
		name: 'Pantry',
		parent: null,
		path: [],
		movable: false,
		type: 'room',
		revision: 1,
	},
];

const body = new DOMWrapper(document.body);
const field = (testId: string) => body.get(`[data-testid="${testId}"]`);
const value = (testId: string) =>
	(field(testId).element as HTMLInputElement).value;

async function open(props: Record<string, unknown> = {}) {
	const wrapper = mount(ReceiveDialog, {
		props: { spaceId: 's1', locations, ...props },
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
			],
		},
		attachTo: document.body,
	});
	await flushPromises();
	return wrapper;
}
/// Types into the search and waits for the typing pause and the results.
async function type(text: string) {
	await field('product-search').setValue(text);
	await new Promise((resolve) => setTimeout(resolve, 300));
	await flushPromises();
}
const key = async (name: string) => {
	await field('product-search').trigger('keydown', { key: name });
	await flushPromises();
};
const options = () =>
	body.findAll('[role="option"]').map((o) => ({
		text: o.text(),
		active: o.attributes('aria-selected') === 'true',
	}));
async function fill() {
	await field('location').setValue('l1');
	await field('quantity').setValue('1,5');
}
async function submit() {
	await field('book-submit').trigger('click');
	await flushPromises();
}
const nutella = {
	name: 'Nutella 450g',
	manufacturer: 'Ferrero',
	gtin: '3017620422003',
	wcpdProductId: 'w1',
	imageUrl: '/api/v1/wcpd/images/i1',
};

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(new Date('2026-12-22T10:00:00'));
	calls.books.length = 0;
	failFirst = false;
	lookup = {};
	lookups = [];
	settings = [];
	defaultLocationId = null;
	settingGate = Promise.resolve();
	totalsFail = false;
	noProducts = false;
	known = [];
	products = undefined;
	lookupGate = Promise.resolve();
});
enableAutoUnmount(afterEach);
afterEach(() => {
	vi.useRealTimers();
	document.body.innerHTML = '';
});

it('starts with the search and the actions, without the other fields', async () => {
	await open();
	expect(body.get('[role="dialog"]').text()).toContain('Add stock');
	expect(options().map((o) => o.text)).toEqual([
		'Create newItem with your own name',
		'Scan codeBarcode with the camera or by hand',
	]);
	expect(body.find('[data-testid="quantity"]').exists()).toBe(false);
	expect(body.find('[data-testid="book-submit"]').exists()).toBe(false);
});

it('lists own products first, then the product database, then the actions', async () => {
	known = [nutella];
	await open();
	await type('milk');
	expect(options()).toEqual([
		{ text: 'Whole milkDairy, 2 l in stock', active: true },
		{ text: 'ButtermilkDairy, not in stock', active: false },
		{
			text: 'Nutella 450gFerrero, not in the catalog yet',
			active: false,
		},
		{ text: 'Create “milk”Item with your own name', active: false },
		{
			text: 'Scan codeBarcode with the camera or by hand',
			active: false,
		},
	]);
	expect(
		field('database-option')
			.get('[data-testid="product-image"]')
			.attributes('src')
	).toBe('/api/v1/wcpd/images/i1');
});

it('Enter picks an own product: unit, shelf life date, booked by id', async () => {
	await open();
	await type('milk');
	await key('Enter');
	expect(field('picked-product').text()).toContain('Whole milk');
	expect(field('quantity').element.parentElement?.textContent).toContain('l');
	expect(body.text()).toContain("Suggested from the item's shelf life.");
	await fill();
	await submit();
	expect(calls.books[0]).toMatchObject({
		type: 'receive',
		productId: 'p1',
		locationId: 'l1',
		quantity: '1.5',
		expiresOn: '2027-01-05',
	});
	expect(calls.books[0]).not.toHaveProperty('productName');
});

it('another product drops the suggested date; going back keeps the search', async () => {
	await open();
	await type('milk');
	await key('Enter');
	await field('receive-back').trigger('click');
	await flushPromises();
	expect(value('product-search')).toBe('milk');
	await key('ArrowDown');
	await key('Enter');
	expect(field('picked-product').text()).toContain('Buttermilk');
	expect(body.text()).not.toContain("Suggested from the item's shelf life.");
});

it('a database product is booked by its code under a name that can change', async () => {
	known = [nutella];
	await open();
	await type('nut');
	await field('database-option').trigger('click');
	await flushPromises();
	expect(value('product-name')).toBe('Nutella 450g');
	expect(body.text()).toContain('From the product database (Ferrero).');
	await field('product-name').setValue('Nutella');
	await fill();
	await submit();
	expect(calls.books[0]).toMatchObject({
		code: '3017620422003',
		productName: 'Nutella',
	});
});

it('nothing found: creates under the typed name, the name is required', async () => {
	noProducts = true;
	await open();
	await type('Rice');
	expect(field('search-none').text()).toContain('Nothing found for “Rice”');
	await key('Enter');
	expect(value('product-name')).toBe('Rice');
	await field('product-name').setValue(' ');
	await fill();
	await submit();
	expect(calls.books).toHaveLength(0);
	expect(body.text()).toContain('Please enter a name.');
	await field('product-name').setValue('Rice');
	await submit();
	expect(calls.books[0]).toMatchObject({ productName: 'Rice' });
	expect(calls.books[0]!.productId).toBeUndefined();
});

it('Enter while results are loading does not create the product', async () => {
	await open();
	await field('product-search').setValue('milk');
	await key('Enter');
	expect(body.find('[data-testid="product-name"]').exists()).toBe(false);
});

it('a chosen row stays chosen when results come in above it', async () => {
	let answer: (v: unknown) => void = () => {};
	const pending = new Promise((resolve) => (answer = resolve));
	products = () => pending;
	await open();
	await type('milk');
	await key('ArrowDown');
	expect(options().find((o) => o.active)?.text).toContain('Scan code');
	answer({ products: [{ id: 'p1', name: 'Milk', baseUnit: 'l' }] });
	await flushPromises();
	expect(options()[0]!.text).toContain('Milk');
	expect(options().find((o) => o.active)?.text).toContain('Scan code');
});

it('Enter waits for the own catalog before it takes a database product', async () => {
	let answer: (v: unknown) => void = () => {};
	const pending = new Promise((resolve) => (answer = resolve));
	products = () => pending;
	known = [nutella];
	await open();
	await type('nutella');
	expect(options()[0]!.text).toContain('Nutella 450g');
	await key('Enter');
	expect(body.find('[data-testid="product-name"]').exists()).toBe(false);
	answer({ products: [{ id: 'p9', name: 'My Nutella', baseUnit: 'g' }] });
	await flushPromises();
	await key('Enter');
	expect(field('picked-product').text()).toContain('My Nutella');
});

it('a failed catalog search shows an error, not "nothing found"', async () => {
	products = () =>
		Promise.reject(Object.assign(new Error('x'), { code: 'INTERNAL' }));
	await open();
	await type('milk');
	expect(body.find('[role="alert"]').exists()).toBe(true);
	expect(body.find('[data-testid="search-none"]').exists()).toBe(false);
});

it('typing on drops a running code lookup', async () => {
	lookup = catalogMilk;
	let answer = () => {};
	lookupGate = new Promise((resolve) => (answer = resolve));
	await open();
	await field('product-search').setValue('3017620422003');
	await key('Enter');
	expect(lookups).toHaveLength(1);
	await field('product-search').setValue('Rice');
	answer();
	await flushPromises();
	expect(body.find('[data-testid="picked-product"]').exists()).toBe(false);
	expect(value('product-search')).toBe('Rice');
});

it('a barcode in the search is looked up with Enter', async () => {
	noProducts = true;
	lookup = { suggestion: nutella };
	await open();
	await field('product-search').setValue('3017 620422003');
	await key('Enter');
	expect(lookups).toEqual(['3017620422003']);
	expect(value('product-name')).toBe('Nutella 450g');
});

it('an invalid quantity is not sent', async () => {
	await open();
	await field('receive-new').trigger('click');
	await flushPromises();
	await field('product-name').setValue('Rice');
	await fill();
	await field('quantity').setValue('abc');
	await submit();
	expect(calls.books).toHaveLength(0);
	expect(body.text()).toContain(i18n.global.t('stock.quantityInvalid'));
});

it('a failed booking shows a titled alert; the retry sends the same movement id', async () => {
	failFirst = true;
	await open();
	await type('milk');
	await key('Enter');
	await fill();
	await submit();
	expect(body.get('[role="alert"]').text()).toContain('Booking failed');
	await submit();
	expect(calls.books).toHaveLength(2);
	expect(calls.books[0]!.movementId).toBe(calls.books[1]!.movementId);
});

it('scanning a catalog product goes on to its details', async () => {
	lookup = catalogMilk;
	await open({ initialMode: 'code' });
	await field('fake-scan').trigger('click');
	await flushPromises();
	expect(field('picked-product').text()).toContain('Whole milk');
	expect(field('picked-product').text()).toContain('From your catalog');
	await fill();
	await submit();
	expect(calls.books[0]).toMatchObject({
		productId: 'p1',
		expiresOn: '2027-01-05',
	});
});

it('a hidden catalog code books by code without a new name', async () => {
	lookup = { existsInCatalog: true };
	await open({ initialMode: 'code' });
	await field('fake-scan').trigger('click');
	await flushPromises();
	expect(field('picked-product').text()).toContain(
		'This code is already in the catalog'
	);
	await fill();
	await submit();
	expect(calls.books[0]).toMatchObject({ code: '3017620422003' });
	expect(calls.books[0]).not.toHaveProperty('productName');
});

it('the code of a hidden pack is booked as that pack', async () => {
	const unit = { id: 'u1', name: 'Box', factor: '120' };
	lookup = { existsInCatalog: true, unit };
	await open({ initialMode: 'code', units: true });
	await field('fake-scan').trigger('click');
	await flushPromises();
	await fill();
	await submit();
	expect(calls.books[0]).toMatchObject({
		code: '3017620422003',
		unitId: 'u1',
	});
});

it('without units a hidden pack code says that base units count', async () => {
	const unit = { id: 'u1', name: 'Box', factor: '120' };
	lookup = { existsInCatalog: true, unit };
	await open({ initialMode: 'code', units: false });
	await field('fake-scan').trigger('click');
	await flushPromises();
	expect(field('picked-product').text()).toContain(
		'The code stands for 1 Box (120 in the base unit)'
	);
	await fill();
	await submit();
	expect(calls.books[0]).not.toHaveProperty('unitId');
});

it('a typed unknown code asks for a name', async () => {
	await open();
	await field('receive-scan').trigger('click');
	await flushPromises();
	await field('code').setValue('123');
	await field('code-use').trigger('submit');
	await flushPromises();
	expect(body.text()).toContain('The code 123 is unknown.');
	expect(value('product-name')).toBe('');
	await field('product-name').setValue('Screws');
	await fill();
	await submit();
	expect(calls.books[0]).toMatchObject({
		code: '123',
		productName: 'Screws',
	});
});

it('starts at the given location; Escape closes it', async () => {
	const wrapper = await open({ locationId: 'l1' });
	await field('receive-new').trigger('click');
	await flushPromises();
	expect(value('location')).toBe('l1');
	body.get('[role="dialog"]').element.dispatchEvent(
		new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
	);
	await flushPromises();
	expect(wrapper.emitted('cancel')).toHaveLength(1);
});

it('without the stock totals a result shows no stock claim', async () => {
	totalsFail = true;
	await open();
	await type('milk');
	expect(options()[0]!.text).toBe('Whole milkDairy');
});

const boxed = {
	product: {
		...catalogMilk.product,
		units: [{ id: 'u1', name: 'Karton', factor: '12' }],
	},
	unit: { id: 'u1' },
};

it('the code of a unit chooses that unit; its factor is sent along', async () => {
	lookup = boxed;
	await open({ initialMode: 'code', units: true });
	await field('fake-scan').trigger('click');
	await flushPromises();
	expect(value('quantity-unit')).toBe('u1');
	await field('location').setValue('l1');
	await field('quantity').setValue('2');
	expect(body.get('[role="dialog"]').text()).toContain('2 Karton make 24 l.');
	await submit();
	expect(calls.books[0]).toMatchObject({
		productId: 'p1',
		quantity: '2',
		unitId: 'u1',
		unitFactor: '12',
	});
});

it('without the module units there is no unit select', async () => {
	lookup = boxed;
	await open({ initialMode: 'code' });
	await field('fake-scan').trigger('click');
	await flushPromises();
	expect(body.find('[data-testid="quantity-unit"]').exists()).toBe(false);
	await fill();
	await submit();
	expect(calls.books[0]).not.toHaveProperty('unitId');
	expect(settings).toEqual([]);
});

it('the default location is filled in, but never over a given one', async () => {
	lookup = catalogMilk;
	defaultLocationId = 'l1';
	const wrapper = await open({ initialMode: 'code', minStock: true });
	await field('fake-scan').trigger('click');
	await flushPromises();
	expect(settings).toEqual(['p1']);
	expect(value('location')).toBe('l1');
	wrapper.unmount();
	settings = [];
	const two = [...locations, { ...locations[0]!, id: 'l2', name: 'Cellar' }];
	await open({
		initialMode: 'code',
		minStock: true,
		locations: two,
		locationId: 'l2',
	});
	await field('fake-scan').trigger('click');
	await flushPromises();
	expect(value('location')).toBe('l2');
	expect(settings).toEqual([]);
});

it('a late default location never replaces a chosen one', async () => {
	lookup = catalogMilk;
	defaultLocationId = 'l1';
	let answer = () => {};
	settingGate = new Promise<void>((resolve) => (answer = resolve));
	const two = [...locations, { ...locations[0]!, id: 'l2', name: 'Cellar' }];
	await open({ initialMode: 'code', minStock: true, locations: two });
	await field('fake-scan').trigger('click');
	await flushPromises();
	await field('location').setValue('l2');
	answer();
	await flushPromises();
	expect(settings).toEqual(['p1']);
	expect(value('location')).toBe('l2');
});

it('a late default location is dropped after another product was picked', async () => {
	defaultLocationId = 'l1';
	let answer = () => {};
	settingGate = new Promise<void>((resolve) => (answer = resolve));
	await open({ minStock: true });
	await type('milk');
	await key('Enter');
	expect(settings).toEqual(['p1']);
	await field('receive-back').trigger('click');
	await flushPromises();
	await field('receive-new').trigger('click');
	await flushPromises();
	answer();
	await flushPromises();
	expect(value('location')).toBe('');
});
