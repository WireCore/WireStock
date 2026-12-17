import { flushPromises, mount } from '@vue/test-utils';
import { VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { beforeEach, expect, it, vi } from 'vitest';
import { i18n } from '../../i18n';
import { operationName } from '../../lib/testGql';
import BookingDialog from './BookingDialog.vue';

const calls = vi.hoisted(() => ({ books: [] as Record<string, unknown>[] }));
let failFirst = false;
let hiddenCode = false;
vi.mock('../scan/BarcodeScanner.vue', () => ({
	default: {
		emits: ['detected', 'close'],
		template:
			'<button data-testid="fake-scan" @click="$emit(\'detected\', \'3017620422003\')" />',
	},
}));
vi.mock('../../lib/graphql', () => ({
	gql: vi.fn(
		(
			document: TypedDocumentNode,
			vars: { input: Record<string, unknown> }
		) => {
			if (operationName(document) === 'Book') {
				calls.books.push(vars.input);
				return failFirst && calls.books.length === 1
					? Promise.reject(
							Object.assign(new Error('x'), { code: 'INTERNAL' })
						)
					: Promise.resolve({ book: { movement: { id: 'm' } } });
			}
			if (operationName(document) === 'LookupCode')
				return Promise.resolve({
					lookupCode: {
						product: null,
						existsInCatalog: hiddenCode,
						suggestion: hiddenCode
							? null
							: {
									name: 'Nutella 450g',
									manufacturer: 'Ferrero',
									gtin: '3017620422003',
									wcpdProductId: 'w1',
								},
					},
				});
			return Promise.resolve({ products: [] });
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

function mountDialog() {
	return mount(BookingDialog, {
		props: { spaceId: 's1', type: 'receive', locations },
		global: { plugins: [VueQueryPlugin, i18n] },
	});
}

async function fill(wrapper: ReturnType<typeof mountDialog>) {
	await wrapper.find('[data-testid="mode-name"]').trigger('click');
	await wrapper.find('[data-testid="product-name"]').setValue('Rice');
	await wrapper.find('[data-testid="location"]').setValue('l1');
	await wrapper.find('[data-testid="quantity"]').setValue('1.5');
}

beforeEach(() => {
	calls.books.length = 0;
	failFirst = false;
	hiddenCode = false;
});

it('receive with a free-text name sends productName', async () => {
	const wrapper = mountDialog();
	await fill(wrapper);
	await wrapper.find('form').trigger('submit');
	await flushPromises();
	expect(calls.books[0]).toMatchObject({
		spaceId: 's1',
		type: 'receive',
		productName: 'Rice',
		locationId: 'l1',
		quantity: '1.5',
	});
	expect(calls.books[0]).not.toHaveProperty('productId');
});

it('a retry of the same booking sends the same movement id', async () => {
	failFirst = true;
	const wrapper = mountDialog();
	await fill(wrapper);
	await wrapper.find('form').trigger('submit');
	await flushPromises();
	await wrapper.find('form').trigger('submit');
	await flushPromises();
	expect(calls.books).toHaveLength(2);
	expect(calls.books[0]!.movementId).toBe(calls.books[1]!.movementId);
});

it('a German comma quantity is sent as 1.5', async () => {
	const wrapper = mountDialog();
	await fill(wrapper);
	await wrapper.find('[data-testid="quantity"]').setValue('1,5');
	await wrapper.find('form').trigger('submit');
	await flushPromises();
	expect(calls.books[0]).toMatchObject({ quantity: '1.5' });
});

it('an invalid quantity is not sent', async () => {
	const wrapper = mountDialog();
	await fill(wrapper);
	await wrapper.find('[data-testid="quantity"]').setValue('abc');
	await wrapper.find('form').trigger('submit');
	await flushPromises();
	expect(calls.books).toHaveLength(0);
	expect(wrapper.text()).toContain(i18n.global.t('stock.quantityInvalid'));
});

it('a WCPD suggestion prefills the name and keeps the code', async () => {
	const wrapper = mountDialog();
	await wrapper.find('[data-testid="mode-code"]').trigger('click');
	await wrapper.find('[data-testid="scan"]').trigger('click');
	await wrapper.find('[data-testid="fake-scan"]').trigger('click');
	await flushPromises();
	expect(
		(wrapper.find('[data-testid="code"]').element as HTMLInputElement).value
	).toBe('3017620422003');
	expect(
		(wrapper.find('[data-testid="code-name"]').element as HTMLInputElement)
			.value
	).toBe('Nutella 450g');
	await wrapper.find('[data-testid="location"]').setValue('l1');
	await wrapper.find('[data-testid="quantity"]').setValue('1');
	await wrapper.find('form').trigger('submit');
	await flushPromises();
	expect(calls.books[0]).toMatchObject({
		code: '3017620422003',
		productName: 'Nutella 450g',
	});
});

it('an existing but hidden code books by code without a new name', async () => {
	hiddenCode = true;
	const wrapper = mountDialog();
	await wrapper.find('[data-testid="mode-code"]').trigger('click');
	await wrapper.find('[data-testid="scan"]').trigger('click');
	await wrapper.find('[data-testid="fake-scan"]').trigger('click');
	await flushPromises();
	expect(wrapper.find('[data-testid="code-name"]').exists()).toBe(false);
	expect(wrapper.find('[data-testid="code-exists"]').exists()).toBe(true);
	await wrapper.find('[data-testid="location"]').setValue('l1');
	await wrapper.find('[data-testid="quantity"]').setValue('1');
	await wrapper.find('form').trigger('submit');
	await flushPromises();
	expect(calls.books[0]).toMatchObject({ code: '3017620422003' });
	expect(calls.books[0]).not.toHaveProperty('productName');
});

it('a row action sends the stock item id of the row', async () => {
	const wrapper = mount(BookingDialog, {
		props: {
			spaceId: 's1',
			type: 'empty',
			locations,
			item: {
				id: 'row1',
				expiresOn: null,
				quantity: '2',
				needsReview: false,
				updatedAt: '2026-12-17T00:00:00Z',
				product: { id: 'p1', name: 'Milch', baseUnit: 'Stück' },
				location: { id: 'l1', name: 'Pantry' },
			},
		},
		global: { plugins: [VueQueryPlugin, i18n] },
	});
	await wrapper.find('form').trigger('submit');
	await flushPromises();
	expect(calls.books[0]).toMatchObject({
		type: 'empty',
		productId: 'p1',
		locationId: 'l1',
		stockItemId: 'row1',
	});
});

it('the dialog scrolls into view, is labelled and focuses its first field', async () => {
	const scroll = vi.spyOn(Element.prototype, 'scrollIntoView');
	const wrapper = mount(BookingDialog, {
		props: { spaceId: 's1', type: 'receive', locations },
		global: { plugins: [VueQueryPlugin, i18n] },
		attachTo: document.body,
	});
	const form = wrapper.find('form').element;
	expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
	expect(
		document.getElementById(form.getAttribute('aria-labelledby')!)
			?.textContent
	).toContain(i18n.global.t('stock.title.receive'));
	expect(document.activeElement).toBe(
		wrapper.find('[data-testid="product-search"]').element
	);
	wrapper.unmount();
	scroll.mockRestore();
});
