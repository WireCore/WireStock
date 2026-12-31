import {
	DOMWrapper,
	flushPromises,
	mount,
	type VueWrapper,
} from '@vue/test-utils';
import type { Component } from 'vue';
import { VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NumberInput } from '@wirecore/wirelayer-vue';
import { i18n } from '../../i18n';
import { operationName } from '../../lib/testGql';
import BookingDialog from './BookingDialog.vue';
import type { StockRow } from './types';

const calls = vi.hoisted(() => ({ books: [] as Record<string, unknown>[] }));
let failFirst = false;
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
			return Promise.resolve(
				operationName(document) === 'Projects'
					? {
							projects: {
								projects: [],
								hasMore: false,
								lastUsed: null,
							},
						}
					: {}
			);
		}
	),
}));

const locations = [
	{
		id: 'k',
		name: 'Kitchen',
		parent: null,
		path: [],
		movable: false,
		type: 'room',
		revision: 1,
	},
	{
		id: 'f',
		name: 'Fridge',
		parent: { id: 'k' },
		path: [{ id: 'k', name: 'Kitchen' }],
		movable: false,
		type: 'fridge',
		revision: 1,
	},
];
const item: StockRow = {
	id: 'row1',
	expiresOn: '2026-12-23',
	quantity: '120',
	needsReview: false,
	updatedAt: '2026-12-17T00:00:00Z',
	product: { id: 'p1', name: 'Milk', baseUnit: 'pcs' },
	location: { id: 'f', name: 'Fridge' },
};

const body = new DOMWrapper(document.body);
const field = (testId: string) => body.get(`[data-testid="${testId}"]`);
const value = (testId: string) =>
	(field(testId).element as HTMLInputElement).value;

type Dialog = Awaited<ReturnType<typeof open>>;
// The quantity as NumberInput reports it (jsdom typing does not reach Ark).
async function setQuantity(wrapper: Dialog, quantity: number | null) {
	const input = wrapper.findComponent(NumberInput as Component) as VueWrapper;
	input.vm.$emit('update:modelValue', quantity);
	await flushPromises();
}

async function open(
	type: 'consume' | 'move' | 'adjust' | 'empty',
	extra: Record<string, unknown> = {}
) {
	const wrapper = mount(BookingDialog, {
		props: { spaceId: 's1', type, locations, item, ...extra },
		global: { plugins: [VueQueryPlugin, i18n] },
		attachTo: document.body,
	});
	await flushPromises();
	return wrapper;
}
async function submit() {
	await field('book-submit').trigger('click');
	await flushPromises();
}

beforeEach(() => {
	calls.books.length = 0;
	failFirst = false;
});
afterEach(() => {
	document.body.innerHTML = '';
});

it('consume: a dialog with the product, the location fixed and what is on hand', async () => {
	const wrapper = await open('consume');
	const dialog = body.get('[role="dialog"]');
	expect(dialog.text()).toContain('Use');
	expect(dialog.text()).toContain('Milk, best before 12/23/2026');
	expect(value('location')).toBe('Kitchen / Fridge');
	expect((field('location').element as HTMLInputElement).disabled).toBe(true);
	expect(value('quantity')).toBe('1');
	expect(dialog.text()).toContain('pcs');
	expect(dialog.text()).toContain('Available: 120 pcs');
	await submit();
	expect(calls.books[0]).toMatchObject({
		type: 'consume',
		productId: 'p1',
		locationId: 'f',
		stockItemId: 'row1',
		quantity: '1',
	});
	expect(wrapper.emitted('done')).toHaveLength(1);
});

it('says when the row is an opened one', async () => {
	const opened = { ...item, openedOn: '2026-12-20' };
	const consume = await open('consume', { item: opened });
	expect(body.get('[role="dialog"]').text()).toContain(
		'Milk, best before 12/23/2026, opened 12/20/2026'
	);
	consume.unmount();
	await open('adjust', { item: opened });
	expect(body.get('[role="dialog"]').text()).toContain(
		'Milk, opened 12/20/2026'
	);
});

it('move: "From" is fixed, "To" offers the other locations only', async () => {
	const wrapper = await open('move');
	expect(body.text()).toContain('From');
	expect((field('location').element as HTMLInputElement).disabled).toBe(true);
	const options = field('to-location')
		.findAll('option')
		.map((o) => o.text());
	expect(options).toEqual(['–', 'Kitchen']);
	await field('to-location').setValue('k');
	await setQuantity(wrapper, 20);
	await submit();
	expect(calls.books[0]).toMatchObject({
		type: 'move',
		locationId: 'f',
		toLocationId: 'k',
		quantity: '20',
	});
});

it('count: starts at the booked quantity and shows the difference live', async () => {
	const wrapper = await open('adjust');
	expect(body.text()).toContain('Counted quantity');
	expect(value('quantity')).toBe('120');
	await setQuantity(wrapper, 117);
	expect(body.text()).toContain(
		'Booked so far: 120 pcs. The difference of \u22123 is booked as a correction.'
	);
	await setQuantity(wrapper, 0);
	await submit();
	// Counting may book 0.
	expect(calls.books[0]).toMatchObject({ type: 'adjust', quantity: '0' });
});

it('empty: explains the amount and books without a quantity', async () => {
	await open('empty', { shopping: true });
	expect(body.find('[data-testid="quantity"]').exists()).toBe(false);
	expect(field('empty-explain').text()).toBe(
		'The stock of 120 pcs is set to 0. Afterwards you can put the item on the shopping list.'
	);
	await submit();
	expect(calls.books[0]).toMatchObject({
		type: 'empty',
		productId: 'p1',
		locationId: 'f',
		stockItemId: 'row1',
	});
	expect(calls.books[0]).not.toHaveProperty('quantity');
});

it('without a shopping list, empty does not mention it', async () => {
	await open('empty');
	expect(field('empty-explain').text()).toBe(
		'The stock of 120 pcs is set to 0.'
	);
});

it('a quantity of 0 or more than 3 decimals is not sent', async () => {
	const wrapper = await open('consume');
	await setQuantity(wrapper, 0);
	await submit();
	expect(calls.books).toHaveLength(0);
	expect(body.text()).toContain(i18n.global.t('stock.quantityInvalid'));
	await setQuantity(wrapper, 1.2345);
	await submit();
	expect(calls.books).toHaveLength(0);
	await setQuantity(wrapper, null);
	await submit();
	expect(calls.books).toHaveLength(0);
});

it('a failed booking shows a titled alert; the retry sends the same movement id', async () => {
	failFirst = true;
	await open('consume');
	await submit();
	const alert = body.get('[role="alert"]');
	expect(alert.text()).toContain('Booking failed');
	await submit();
	expect(calls.books).toHaveLength(2);
	expect(calls.books[0]!.movementId).toBe(calls.books[1]!.movementId);
});

it('Escape and Cancel close the dialog', async () => {
	let wrapper = await open('consume');
	body.get('[role="dialog"]').element.dispatchEvent(
		new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
	);
	await flushPromises();
	expect(wrapper.emitted('cancel')).toHaveLength(1);
	wrapper.unmount();
	wrapper = await open('consume');
	await body
		.findAll('button')
		.find((b) => b.text() === 'Cancel')!
		.trigger('click');
	expect(wrapper.emitted('cancel')).toHaveLength(1);
});

const units = [
	{ id: 'u1', name: 'Packung', factor: '12' },
	{ id: 'u2', name: 'Karton', factor: '120' },
];
const withUnits = {
	units: true,
	item: { ...item, product: { ...item.product, units } },
};

it('a unit is chosen beside the quantity and sent with its factor', async () => {
	const wrapper = await open('consume', withUnits);
	expect(
		field('quantity-unit')
			.findAll('option')
			.map((o) => o.text())
	).toEqual(['pcs', 'Packung', 'Karton']);
	await field('quantity-unit').setValue('u1');
	await setQuantity(wrapper, 2);
	expect(body.text()).toContain(
		'2 Packungen make 24 pcs. Available: 120 pcs'
	);
	await submit();
	expect(calls.books[0]).toMatchObject({
		quantity: '2',
		unitId: 'u1',
		unitFactor: '12',
	});
});

it('count in a unit: the untouched amount follows, the difference is in base units', async () => {
	const wrapper = await open('adjust', withUnits);
	expect(value('quantity')).toBe('120');
	await field('quantity-unit').setValue('u2');
	expect(value('quantity')).toBe('1');
	await setQuantity(wrapper, 2);
	expect(body.text()).toContain(
		'2 Karton make 240 pcs. Booked so far: 120 pcs. The difference of +120 pcs is booked as a correction.'
	);
	await submit();
	expect(calls.books[0]).toMatchObject({
		type: 'adjust',
		quantity: '2',
		unitId: 'u2',
		unitFactor: '120',
	});
});

it('an amount that does not fit the unit evenly empties the field', async () => {
	const wrapper = await open('adjust', {
		...withUnits,
		item: { ...withUnits.item, quantity: '248' },
	});
	await field('quantity-unit').setValue('u2');
	expect(value('quantity')).toBe('');
	await submit();
	expect(calls.books).toHaveLength(0);
	await field('quantity-unit').setValue('');
	expect(value('quantity')).toBe('248');
	wrapper.unmount();
});

it('no unit select without the module, without units, or for empty', async () => {
	for (const [type, extra] of [
		['consume', { ...withUnits, units: false }],
		['consume', { units: true }],
		['empty', withUnits],
	] as const) {
		const wrapper = await open(type, extra);
		expect(body.find('[data-testid="quantity-unit"]').exists()).toBe(false);
		await submit();
		expect(calls.books.at(-1)).not.toHaveProperty('unitId');
		expect(calls.books.at(-1)).not.toHaveProperty('unitFactor');
		wrapper.unmount();
	}
});

it('only a withdrawal with the module asks for a project', async () => {
	for (const [type, projects, shown] of [
		['consume', true, true],
		['consume', false, false],
		['move', true, false],
		['adjust', true, false],
		['empty', true, false],
	] as const) {
		const wrapper = await open(type, { projects });
		expect(body.find('[data-testid="project"]').exists()).toBe(shown);
		wrapper.unmount();
	}
});
