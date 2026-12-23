import { DOMWrapper, flushPromises, mount } from '@vue/test-utils';
import { VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { i18n } from '../../i18n';
import { operationName } from '../../lib/testGql';
import ReceiveDrawer from './ReceiveDrawer.vue';

const calls = vi.hoisted(() => ({ books: [] as Record<string, unknown>[] }));
let failFirst = false;
let lookup: Record<string, unknown> = {};
let totalsFail = false;
let noProducts = false;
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
			if (name === 'LookupCode')
				return Promise.resolve({
					lookupCode: {
						product: null,
						existsInCatalog: false,
						suggestion: null,
						...lookup,
					},
				});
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
	const wrapper = mount(ReceiveDrawer, {
		props: { spaceId: 's1', locations, ...props },
		global: { plugins: [VueQueryPlugin, i18n] },
		attachTo: document.body,
	});
	await flushPromises();
	return wrapper;
}
async function mode(name: 'search' | 'code' | 'name') {
	await field(`mode-${name}`).trigger('click');
	await flushPromises();
}
async function fill() {
	await field('location').setValue('l1');
	await field('quantity').setValue('1.5');
}
async function submit() {
	await field('book-submit').trigger('click');
	await flushPromises();
}

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(new Date('2026-12-22T10:00:00'));
	calls.books.length = 0;
	failFirst = false;
	lookup = {};
	totalsFail = false;
	noProducts = false;
});
afterEach(() => {
	vi.useRealTimers();
	document.body.innerHTML = '';
});

it('a right drawer that starts with the product search', async () => {
	await open();
	const drawer = body.get('[role="dialog"]');
	expect(drawer.text()).toContain('Add stock');
	expect(drawer.text()).toContain('Find item by');
	expect(body.find('[data-testid="product-search"]').exists()).toBe(true);
});

it('search lists products with their stock on hand and suggests the best-before date', async () => {
	await open();
	await field('product-search').setValue('milk');
	await flushPromises();
	const options = body.findAll('[data-testid="product-option"]');
	expect(options.map((o) => o.text())).toEqual([
		'Whole milkDairy, 2 l in stock',
		'ButtermilkDairy, not in stock',
	]);
	await options[0]!.trigger('click');
	expect(options[0]!.attributes('aria-pressed')).toBe('true');
	expect(options[1]!.attributes('aria-pressed')).toBe('false');
	// The unit as suffix, the date from the shelf life with its hint.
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
});

it('a new name sends productName and tells that the item is created', async () => {
	await open();
	await mode('name');
	expect(body.text()).toContain(
		'The item is added to the catalog when you book.'
	);
	await field('product-name').setValue('Rice');
	await fill();
	await field('quantity').setValue('1,5');
	await submit();
	expect(calls.books[0]).toMatchObject({
		productName: 'Rice',
		locationId: 'l1',
		quantity: '1.5',
	});
	expect(calls.books[0]).not.toHaveProperty('productId');
});

it('an invalid quantity is not sent', async () => {
	await open();
	await mode('name');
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
	await mode('name');
	await field('product-name').setValue('Rice');
	await fill();
	await submit();
	expect(body.get('[role="alert"]').text()).toContain('Booking failed');
	await submit();
	expect(calls.books).toHaveLength(2);
	expect(calls.books[0]!.movementId).toBe(calls.books[1]!.movementId);
});

it('code mode: a catalog product shows as selected, booked by its code', async () => {
	lookup = catalogMilk;
	await open({ initialMode: 'code' });
	await field('fake-scan').trigger('click');
	await flushPromises();
	expect(value('code')).toBe('3017620422003');
	expect(field('scanned-product').text()).toContain('Whole milk');
	expect(field('scanned-product').text()).toContain('From your catalog');
	expect(body.find('[data-testid="code-name"]').exists()).toBe(false);
	await fill();
	await submit();
	expect(calls.books[0]).toMatchObject({
		code: '3017620422003',
		expiresOn: '2027-01-05',
	});
	expect(calls.books[0]).not.toHaveProperty('productName');
});

it('code mode: a WCPD suggestion is a titled alert and prefills the name', async () => {
	lookup = {
		suggestion: {
			name: 'Nutella 450g',
			manufacturer: 'Ferrero',
			gtin: '3017620422003',
			wcpdProductId: 'w1',
		},
	};
	await open({ initialMode: 'code' });
	await field('fake-scan').trigger('click');
	await flushPromises();
	expect(field('code-found').text()).toContain(
		'Found in the product database'
	);
	expect(field('code-found').text()).toContain(
		'Nutella 450g. You can change the name.'
	);
	expect(value('code-name')).toBe('Nutella 450g');
	await fill();
	await submit();
	expect(calls.books[0]).toMatchObject({
		code: '3017620422003',
		productName: 'Nutella 450g',
	});
});

it('search: a barcode not in the catalog can be looked up from there', async () => {
	noProducts = true;
	lookup = {
		suggestion: {
			name: 'Drehtabak 30g',
			manufacturer: null,
			gtin: '42487661',
			wcpdProductId: 'w2',
		},
	};
	await open();
	await field('product-search').setValue('Kaffee');
	await flushPromises();
	expect(field('search-none').text()).toContain('Not in the catalog');
	expect(body.find('[data-testid="search-lookup"]').exists()).toBe(false);
	await field('product-search').setValue('4248 7661');
	await flushPromises();
	await field('search-lookup').trigger('click');
	await flushPromises();
	expect(value('code')).toBe('42487661');
	expect(value('code-name')).toBe('Drehtabak 30g');
});

it('code mode: a hidden catalog code books by code without a new name', async () => {
	lookup = { existsInCatalog: true };
	await open({ initialMode: 'code' });
	await field('fake-scan').trigger('click');
	await flushPromises();
	expect(field('code-exists').text()).toContain(
		'This code is already in the catalog'
	);
	expect(body.find('[data-testid="code-name"]').exists()).toBe(false);
	await fill();
	await submit();
	expect(calls.books[0]).toMatchObject({ code: '3017620422003' });
	expect(calls.books[0]).not.toHaveProperty('productName');
});

it('code mode: a typed unknown code asks for a name', async () => {
	await open({ initialMode: 'code' });
	await field('code').setValue('123');
	await field('code-use').trigger('click');
	await flushPromises();
	expect(field('code-unknown').text()).toContain('Unknown code');
	await field('code-name').setValue('Screws');
	await fill();
	await submit();
	expect(calls.books[0]).toMatchObject({
		code: '123',
		productName: 'Screws',
	});
});

it('starts at the given location; Escape and Cancel close it', async () => {
	let wrapper = await open({ locationId: 'l1' });
	expect(value('location')).toBe('l1');
	body.get('[role="dialog"]').element.dispatchEvent(
		new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
	);
	await flushPromises();
	expect(wrapper.emitted('cancel')).toHaveLength(1);
	wrapper.unmount();
	wrapper = await open();
	await body
		.findAll('button')
		.find((b) => b.text() === 'Cancel')!
		.trigger('click');
	expect(wrapper.emitted('cancel')).toHaveLength(1);
});

it('without the stock totals a result shows no stock claim', async () => {
	totalsFail = true;
	await open();
	await field('product-search').setValue('milk');
	await flushPromises();
	expect(
		body.findAll('[data-testid="product-option"]').map((o) => o.text())
	).toEqual(['Whole milkDairy', 'ButtermilkDairy']);
});

it('a new search drops the chosen product and its suggested date', async () => {
	await open();
	await field('product-search').setValue('milk');
	await flushPromises();
	await body.findAll('[data-testid="product-option"]')[0]!.trigger('click');
	await flushPromises();
	expect(body.text()).toContain("Suggested from the item's shelf life.");
	await field('product-search').setValue('milk 3');
	await flushPromises();
	expect(
		body
			.findAll('[data-testid="product-option"]')
			.map((o) => o.attributes('aria-pressed'))
	).toEqual(['false', 'false']);
	expect(body.text()).not.toContain("Suggested from the item's shelf life.");
});

it('editing a looked-up code drops the shown product; Buchen looks the new code up first', async () => {
	lookup = catalogMilk;
	await open({ initialMode: 'code' });
	await field('fake-scan').trigger('click');
	await flushPromises();
	expect(body.find('[data-testid="scanned-product"]').exists()).toBe(true);
	await field('code').setValue('999');
	await flushPromises();
	expect(body.find('[data-testid="scanned-product"]').exists()).toBe(false);
	// The new code is unknown: no booking until it has a name.
	lookup = {};
	await fill();
	await submit();
	expect(calls.books).toHaveLength(0);
	expect(field('code-unknown').text()).toContain('Unknown code');
	await field('code-name').setValue('Screws');
	await submit();
	expect(calls.books[0]).toMatchObject({
		code: '999',
		productName: 'Screws',
	});
});

it('a typed catalog code books right away with Buchen', async () => {
	lookup = catalogMilk;
	await open({ initialMode: 'code' });
	await field('code').setValue('4000000012345');
	await fill();
	await submit();
	expect(calls.books[0]).toMatchObject({ code: '4000000012345' });
	expect(field('scanned-product').text()).toContain('Whole milk');
});
