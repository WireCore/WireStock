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
import { DatePicker, NumberInput, toast } from '@wirecore/wirelayer-vue';
import { i18n } from '../../i18n';
import { operationName } from '../../lib/testGql';
import OpenDialog from './OpenDialog.vue';
import type { StockRow } from './types';

const api = vi.hoisted(() => ({
	books: [] as Record<string, unknown>[],
	updates: [] as unknown[],
	/// The product as it is when the days are saved.
	days: null as number | null,
	failBook: false,
	/// The rows there are after a refused booking.
	stock: [] as unknown[],
	failUpdate: false,
}));
vi.mock('@wirecore/wirelayer-vue', async (importOriginal) => ({
	...(await importOriginal<typeof import('@wirecore/wirelayer-vue')>()),
	toast: vi.fn(),
}));
vi.mock('../../lib/graphql', () => ({
	gql: vi.fn(
		(
			document: TypedDocumentNode,
			vars: { input: Record<string, unknown> }
		) => {
			switch (operationName(document)) {
				case 'Book':
					api.books.push(vars.input);
					return api.failBook
						? Promise.reject(
								Object.assign(new Error('x'), {
									code: 'VALIDATION',
									reason: 'NOT_ENOUGH',
								})
							)
						: Promise.resolve({ book: { movement: { id: 'm' } } });
				case 'Stock':
					return Promise.resolve({ stock: api.stock });
				case 'ProductOpenedDays':
					return Promise.resolve({
						product: {
							id: 'p1',
							openedLifeDays: api.days,
							revision: 7,
						},
					});
				default:
					api.updates.push(vars);
					return api.failUpdate
						? Promise.reject(new Error('x'))
						: Promise.resolve({ updateProduct: {} });
			}
		}
	),
}));

const body = new DOMWrapper(document.body);
const field = (testId: string) => body.get(`[data-testid="${testId}"]`);
const has = (testId: string) => body.find(`[data-testid="${testId}"]`).exists();
type Dialog = ReturnType<typeof mount>;

async function open(
	{
		expiresOn = '2026-12-25',
		quantity = '4',
		days = 3,
		units = [],
	}: {
		expiresOn?: string | null;
		quantity?: string;
		days?: number | null;
		units?: StockRow['product']['units'];
	} = {},
	extra: Record<string, unknown> = {}
) {
	const item: StockRow = {
		id: 'row1',
		expiresOn,
		quantity,
		needsReview: false,
		updatedAt: '2026-12-17T00:00:00Z',
		product: {
			id: 'p1',
			name: 'Naturjoghurt',
			baseUnit: 'Becher',
			openedLifeDays: days,
			units,
		},
		location: { id: 'f', name: 'Kühlschrank' },
	};
	const wrapper = mount(OpenDialog, {
		props: { spaceId: 's1', item, timezone: 'Europe/Berlin', ...extra },
		global: { plugins: [VueQueryPlugin, i18n] },
		attachTo: document.body,
	});
	await flushPromises();
	return wrapper as Dialog;
}
// As the WireLayer fields report it (jsdom typing does not reach Ark).
async function set(
	wrapper: Dialog,
	what: 'date' | 'days' | 'quantity',
	value: string | number | null
) {
	const input = (
		what === 'date'
			? wrapper.findComponent(DatePicker as Component)
			: wrapper
					.findAllComponents(NumberInput as Component)
					.at(what === 'days' ? 0 : -1)
	) as VueWrapper;
	input.vm.$emit('update:modelValue', value);
	await flushPromises();
}
async function submit() {
	await field('book-submit').trigger('click');
	await flushPromises();
}

beforeEach(() => {
	i18n.global.locale.value = 'de';
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(new Date('2026-12-22T10:00:00Z'));
	api.books = [];
	api.updates = [];
	api.days = null;
	api.stock = [];
	api.failBook = api.failUpdate = false;
	vi.mocked(toast).mockClear();
});
afterEach(() => {
	vi.useRealTimers();
	i18n.global.locale.value = 'en';
	document.body.innerHTML = '';
});

it('suggests the days of the product, names the new date and books it', async () => {
	const wrapper = await open();
	const text = body.get('[role="dialog"]').text();
	expect(text).toContain('Als geöffnet markieren');
	expect(text).toContain('Naturjoghurt, Kühlschrank, haltbar bis 25.12.2026');
	expect(text).toContain(
		'Vorschlag aus dem Artikel. Neues Datum: 25.12.2026, das frühere der beiden gilt.'
	);
	expect(text).toContain('Die übrigen 3 Becher bleiben ungeöffnet.');
	expect(has('save-days')).toBe(false);
	await submit();
	expect(api.books).toEqual([
		{
			movementId: expect.any(String) as string,
			spaceId: 's1',
			type: 'open',
			productId: 'p1',
			locationId: 'f',
			stockItemId: 'row1',
			quantity: '1',
			openedOn: '2026-12-22',
			expiresOn: '2026-12-25',
		},
	]);
	expect(wrapper.emitted('done')).toHaveLength(1);
});

it('today is the one of the space, also late in the evening', async () => {
	// 00:30 on the 23rd in Berlin.
	vi.setSystemTime(new Date('2026-12-22T23:30:00Z'));
	await open({ expiresOn: null });
	expect(body.text()).toContain('Neues Datum: 26.12.2026.');
	await submit();
	expect(api.books[0]).toMatchObject({ openedOn: '2026-12-23' });
});

it('the date follows the day of opening and the days', async () => {
	const wrapper = await open();
	const text = () => body.text();
	await set(wrapper, 'date', '2026-12-20');
	expect(text()).toContain('Neues Datum: 23.12.2026');
	await set(wrapper, 'days', 1);
	expect(text()).toContain('Neues Datum: 21.12.2026');
	expect(text()).not.toContain('Vorschlag aus dem Artikel');
	await set(wrapper, 'days', 30);
	expect(text()).toContain('Neues Datum: 25.12.2026');
	// No days: the date stays, also over the product's days.
	await set(wrapper, 'days', null);
	expect(text()).toContain('Es bleibt beim 25.12.2026.');
	await submit();
	expect(api.books[0]).toMatchObject({
		openedOn: '2026-12-20',
		expiresOn: '2026-12-25',
	});
});

it('without a date the days alone decide, without both there is none', async () => {
	const wrapper = await open({ expiresOn: null });
	expect(body.text()).toContain('Naturjoghurt, Kühlschrank');
	expect(body.text()).toContain('Neues Datum: 25.12.2026.');
	await set(wrapper, 'days', null);
	await submit();
	expect(api.books[0]).toMatchObject({ expiresOn: null });
});

it('refuses a future day, too much and nothing', async () => {
	const wrapper = await open();
	await set(wrapper, 'date', '2026-12-23');
	expect(body.text()).toContain('nicht in der Zukunft');
	await submit();
	await set(wrapper, 'date', '2026-12-22');
	await set(wrapper, 'quantity', 4.5);
	expect(body.text()).toContain('Ungeöffnet sind nur 4 Becher da.');
	await submit();
	await set(wrapper, 'quantity', 0);
	await submit();
	expect(body.text()).toContain('Bitte eine Zahl');
	await set(wrapper, 'quantity', 1);
	await set(wrapper, 'days', 40000);
	await submit();
	expect(api.books).toEqual([]);
	await set(wrapper, 'days', 3);
	await set(wrapper, 'quantity', 4);
	expect(body.text()).not.toContain('ungeöffnet.');
	await submit();
	expect(api.books).toHaveLength(1);
});

it('names a single rest and starts below 1 with what is there', async () => {
	const wrapper = await open({ quantity: '2' });
	expect(body.text()).toContain('1 Becher bleibt ungeöffnet.');
	wrapper.unmount();
	await open({ quantity: '0.5' });
	await submit();
	expect(api.books[0]).toMatchObject({ quantity: '0.5' });
});

it('a unit goes along with its factor', async () => {
	const units = [{ id: 'u1', name: 'Palette', factor: '6' }];
	const wrapper = await open({ quantity: '20', units }, { units: true });
	await field('quantity-unit').setValue('u1');
	await set(wrapper, 'quantity', 2);
	expect(body.text()).toContain(
		'2 Palette sind 12 Becher. Die übrigen 8 Becher bleiben ungeöffnet.'
	);
	await submit();
	expect(api.books[0]).toMatchObject({
		quantity: '2',
		unitId: 'u1',
		unitFactor: '6',
	});
	wrapper.unmount();
	await open({ units });
	expect(has('quantity-unit')).toBe(false);
});

it('offers managers to keep the days only when the product has none', async () => {
	let wrapper = await open({ days: null }, { canSaveDays: true });
	expect(has('save-days')).toBe(false);
	await set(wrapper, 'days', 5);
	// Not ticked by itself.
	await submit();
	expect(api.updates).toEqual([]);
	wrapper.unmount();

	wrapper = await open({ days: null }, { canSaveDays: true });
	await set(wrapper, 'days', 5);
	await field('save-days').trigger('click');
	await submit();
	expect(api.updates).toEqual([
		{
			spaceId: 's1',
			id: 'p1',
			input: { openedLifeDays: 5, revision: 7 },
		},
	]);
	wrapper.unmount();

	// A member is not asked, nor anyone when the product has days.
	wrapper = await open({ days: null });
	await set(wrapper, 'days', 5);
	expect(has('save-days')).toBe(false);
	wrapper.unmount();
	wrapper = await open({}, { canSaveDays: true });
	await set(wrapper, 'days', 5);
	expect(has('save-days')).toBe(false);
});

it('days set meanwhile stay, a failure to save them only tells', async () => {
	const keep = async () => {
		const wrapper = await open({ days: null }, { canSaveDays: true });
		await set(wrapper, 'days', 5);
		await field('save-days').trigger('click');
		await submit();
		expect(wrapper.emitted('done')).toHaveLength(1);
		wrapper.unmount();
	};
	api.days = 2;
	await keep();
	expect(api.updates).toEqual([]);
	expect(toast).not.toHaveBeenCalled();
	api.days = null;
	api.failUpdate = true;
	await keep();
	expect(toast).toHaveBeenCalledOnce();
});

it('a refused booking says why; the retry keeps the movement id', async () => {
	api.failBook = true;
	api.stock = [
		{ id: 'other', quantity: '9' },
		{ id: 'row1', quantity: '1' },
	];
	const wrapper = await open();
	await set(wrapper, 'quantity', 2);
	expect(body.text()).toContain('Die übrigen 2 Becher');
	await submit();
	expect(body.text()).toContain('nicht mehr ungeöffnet');
	// Someone else took 3 of the 4: the dialog goes on with what is left.
	expect(body.text()).toContain('Ungeöffnet sind nur 1 Becher da.');
	expect(body.text()).not.toContain('übrigen');
	await set(wrapper, 'quantity', 1);
	await submit();
	expect(api.books[1]).toMatchObject({ quantity: '1' });
	expect(api.books[0]!.movementId).toBe(api.books[1]!.movementId);
	expect(wrapper.emitted('done')).toBeUndefined();
});

it('starts from the date of the batch where the row has none', async () => {
	await open(
		{},
		{
			item: {
				id: 'row1',
				expiresOn: null,
				lot: {
					id: 'x',
					code: 'L1',
					kind: 'batch',
					expiresOn: '2020-01-02',
				},
				quantity: '4',
				needsReview: false,
				updatedAt: '2026-12-17T00:00:00Z',
				product: { id: 'p1', name: 'Lachs', baseUnit: 'kg' },
				location: { id: 'f', name: 'Kühlschrank' },
			} satisfies StockRow,
		}
	);
	const text = body.get('[role="dialog"]').text();
	expect(text).toContain('Charge L1');
	expect(text).toContain('02.01.2020');
	await submit();
	expect(api.books.at(-1)).toMatchObject({
		stockItemId: 'row1',
		expiresOn: '2020-01-02',
	});
});
