import {
	DOMWrapper,
	flushPromises,
	mount,
	type VueWrapper,
} from '@vue/test-utils';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import type { Component } from 'vue';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Autocomplete, DatePicker, toast } from '@wirecore/wirelayer-vue';
import { i18n } from '../../i18n';
import { operationName } from '../../lib/testGql';
import ReceiveDialog from './ReceiveDialog.vue';

const api = vi.hoisted(() => ({
	books: [] as Record<string, unknown>[],
	/// Refuses the next booking with this.
	error: null as object | null,
	lots: [] as object[],
	lotMissing: false,
	tracking: 'batch',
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
				case 'Book': {
					api.books.push(vars.input);
					const { error } = api;
					api.error = null;
					return error
						? Promise.reject(Object.assign(new Error('x'), error))
						: Promise.resolve({
								book: {
									movement: { id: 'm', parts: [] },
									lotMissing: api.lotMissing,
								},
							});
				}
				case 'Lots':
					return Promise.resolve({ lots: api.lots });
				default:
					return Promise.resolve({
						lookupCode: {
							existsInCatalog: true,
							product: {
								id: 'p1',
								name: 'Salmon',
								baseUnit: 'kg',
								tracking: api.tracking,
								shelfLifeDays: 14,
							},
						},
					});
			}
		}
	),
}));

const body = new DOMWrapper(document.body);
const field = (testId: string) => body.get(`[data-testid="${testId}"]`);
const has = (testId: string) => body.find(`[data-testid="${testId}"]`).exists();
const text = () => body.get('[role="dialog"]').text().replace(/\s+/g, ' ');
const t = i18n.global.t;

type Dialog = Awaited<ReturnType<typeof open>>;
let queryClient: QueryClient;
/// The details of the product, reached by its code.
async function open(batches = true) {
	queryClient = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	const wrapper = mount(ReceiveDialog, {
		props: {
			spaceId: 's1',
			locationId: 'l1',
			initialMode: 'code',
			batches,
			locations: [
				{
					id: 'l1',
					name: 'Fridge',
					type: 'fridge',
					movable: false,
					revision: 1,
				},
			],
		},
		global: {
			plugins: [[VueQueryPlugin, { queryClient }], i18n],
			stubs: { BarcodeScanner: true },
		},
		attachTo: document.body,
	});
	await field('code').setValue('4006381333931');
	await field('code-use').trigger('submit');
	await flushPromises();
	await field('quantity').setValue('5');
	return wrapper;
}
// As the WireLayer fields report it (jsdom typing does not reach Ark).
async function set(wrapper: Dialog, field: unknown, value: string | null) {
	(wrapper.findComponent(field as Component) as VueWrapper).vm.$emit(
		'update:modelValue',
		value
	);
	await flushPromises();
}
const code = (wrapper: Dialog, value: string) =>
	set(wrapper, Autocomplete, value);
const date = (wrapper: Dialog) =>
	(
		wrapper.findComponent(DatePicker as Component).vm.$props as {
			modelValue: string | null;
		}
	).modelValue;
async function submit() {
	await field('book-submit').trigger('click');
	await flushPromises();
}

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(new Date('2026-12-22T10:00:00'));
	api.books = [];
	api.error = null;
	api.lotMissing = false;
	api.tracking = 'batch';
	api.lots = [
		{ id: 'x', code: 'L1', kind: 'batch', expiresOn: '2026-12-27' },
		{ id: 'y', code: 'L2', kind: 'batch', expiresOn: null },
	];
	vi.mocked(toast).mockClear();
});
afterEach(() => {
	vi.useRealTimers();
	document.body.innerHTML = '';
});

it('asks for the batch and sends it', async () => {
	const wrapper = await open();
	expect(text()).toContain(t('lots.codeHint'));
	await submit();
	expect(api.books).toEqual([]);
	expect(text()).toContain(t('lots.codeMissing'));
	await code(wrapper, '  L3 ');
	await submit();
	expect(api.books).toMatchObject([
		{ lotCode: 'L3', quantity: '5', expiresOn: '2027-01-05' },
	]);
	expect(wrapper.emitted('done')).toHaveLength(1);
	expect(toast).not.toHaveBeenCalled();
});

it('a known batch brings its date, in any case, and takes it away again', async () => {
	const wrapper = await open();
	// Suggested from the shelf life.
	expect(date(wrapper)).toBe('2027-01-05');
	await code(wrapper, 'l1');
	expect(date(wrapper)).toBe('2026-12-27');
	expect(text()).toContain(t('lots.dateTaken', { code: 'L1' }));
	await code(wrapper, 'l12');
	expect(date(wrapper)).toBe('2027-01-05');
	expect(text()).toContain(t('stock.shelfLifeHint'));
	// Known, but without a date: this receipt sets it.
	await code(wrapper, 'L2');
	expect(date(wrapper)).toBe('2027-01-05');
});

it('names the known date when it differs, and takes it over', async () => {
	const wrapper = await open();
	await code(wrapper, 'L9');
	api.error = {
		code: 'VALIDATION',
		reason: 'LOT_DATE',
		expiresOn: '2027-02-01',
	};
	await submit();
	expect(text()).toContain('known with the date 02/01/2027');
	await field('take-lot-date').trigger('click');
	await flushPromises();
	expect(date(wrapper)).toBe('2027-02-01');
	expect(has('take-lot-date')).toBe(false);
	await submit();
	expect(api.books[1]).toMatchObject({
		movementId: api.books[0]!.movementId,
		lotCode: 'L9',
		expiresOn: '2027-02-01',
	});
});

it('not tracked any more: books without the batch', async () => {
	const wrapper = await open();
	await code(wrapper, 'L9');
	api.error = { code: 'VALIDATION', reason: 'NOT_TRACKED' };
	await submit();
	expect(text()).toContain(t('errors.reasons.NOT_TRACKED'));
	await field('book-without').trigger('click');
	await flushPromises();
	expect(api.books).toHaveLength(2);
	expect(api.books[1]).not.toHaveProperty('lotCode');
	expect(wrapper.emitted('done')).toHaveLength(1);
});

it('with the module off only known batches, or none', async () => {
	await open(false);
	expect(text()).toContain(t('lots.moduleOff'));
	const select = field('known-lot');
	expect(select.findAll('option').map((o) => o.text())).toEqual([
		'without a batch',
		'L1',
		'L2',
	]);
	await submit();
	expect(api.books[0]).not.toHaveProperty('lotCode');
	await select.setValue('L1');
	await submit();
	expect(api.books[1]).toMatchObject({
		lotCode: 'L1',
		expiresOn: '2026-12-27',
	});
});

it('with the module off and no known batch it only says so', async () => {
	api.lots = [];
	await open(false);
	expect(text()).toContain(t('lots.moduleOffNone'));
	expect(has('known-lot')).toBe(false);
	await submit();
	expect(api.books).toHaveLength(1);
	// Chosen, so nothing to tell.
	expect(toast).not.toHaveBeenCalled();
});

it('an untracked product has no field; stock left without a batch is told', async () => {
	api.tracking = 'none';
	api.lotMissing = true;
	const wrapper = await open();
	expect(wrapper.findComponent(Autocomplete as Component).exists()).toBe(
		false
	);
	await submit();
	expect(api.books[0]).not.toHaveProperty('lotCode');
	expect(toast).toHaveBeenCalledWith(
		expect.objectContaining({ title: t('lots.missingTitle') })
	);
});

it('books without the batch, but with the date on the screen', async () => {
	const wrapper = await open();
	await code(wrapper, 'L1');
	api.error = { code: 'VALIDATION', reason: 'NOT_TRACKED' };
	await submit();
	const shown = date(wrapper);
	expect(shown).toBe('2026-12-27');
	await field('book-without').trigger('click');
	await flushPromises();
	expect(api.books[1]).toMatchObject({ expiresOn: shown });
	expect(api.books[1]).not.toHaveProperty('lotCode');
});

const switchedOff = { code: 'VALIDATION', reason: 'MODULE_OFF' };

it('module switched off meanwhile: books without a batch, all else stays', async () => {
	const wrapper = await open();
	const refetched = vi.spyOn(queryClient, 'invalidateQueries');
	await field('note').setValue('Pallet 3');
	await code(wrapper, 'L9');
	api.error = switchedOff;
	await submit();
	expect(text()).toContain(t('errors.reasons.MODULE_OFF'));
	expect(refetched).toHaveBeenCalledWith({ queryKey: ['space', 's1'] });
	await field('book-without').trigger('click');
	await flushPromises();
	expect(api.books).toHaveLength(2);
	expect(api.books[1]).toMatchObject({ quantity: '5', note: 'Pallet 3' });
	expect(api.books[1]).not.toHaveProperty('lotCode');
	expect(wrapper.emitted('done')).toHaveLength(1);
	expect(toast).not.toHaveBeenCalled();
});

it('module switched off meanwhile: or takes a known batch', async () => {
	const wrapper = await open();
	await code(wrapper, 'L9');
	api.error = switchedOff;
	await submit();
	await field('known-lot').setValue('L1');
	await flushPromises();
	await submit();
	expect(api.books[1]).toMatchObject({
		lotCode: 'L1',
		expiresOn: '2026-12-27',
	});
	// Switched on again: new ones can be received.
	await wrapper.setProps({ batches: false });
	expect(has('known-lot')).toBe(true);
	await wrapper.setProps({ batches: true });
	expect(has('known-lot')).toBe(false);
});

it('a new code that the form no longer shows is never sent', async () => {
	const wrapper = await open();
	await code(wrapper, 'L9');
	await wrapper.setProps({ batches: false });
	expect((field('known-lot').element as HTMLSelectElement).value).toBe('');
	await submit();
	expect(api.books[0]).not.toHaveProperty('lotCode');
	wrapper.unmount();
	// A known one stays chosen, as it is written.
	const other = await open();
	await code(other, 'l2');
	await other.setProps({ batches: false });
	expect((field('known-lot').element as HTMLSelectElement).value).toBe('L2');
	await submit();
	expect(api.books[1]).toMatchObject({ lotCode: 'L2' });
});
