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
import { NumberInput, RadioGroup, toast } from '@wirecore/wirelayer-vue';
import { i18n } from '../../i18n';
import { operationName } from '../../lib/testGql';
import BookingDialog from './BookingDialog.vue';
import type { StockRow } from './types';

type Vars = Record<string, unknown>;
const api = vi.hoisted(() => ({
	books: [] as Vars[],
	stock: [] as unknown[],
	asked: [] as Vars[],
	plans: [] as Vars[],
	/// Answers the plan for an amount; the parts by default.
	plan: undefined as ((quantity: string) => Promise<unknown>) | undefined,
	taken: [] as unknown[],
}));
vi.mock('@wirecore/wirelayer-vue', async (importOriginal) => ({
	...(await importOriginal<typeof import('@wirecore/wirelayer-vue')>()),
	toast: vi.fn(),
}));
vi.mock('../../lib/graphql', () => ({
	gql: vi.fn((document: TypedDocumentNode, vars: Vars) => {
		switch (operationName(document)) {
			case 'Book':
				api.books.push(vars.input as Vars);
				return Promise.resolve({
					book: { movement: { id: 'm', parts: api.taken } },
				});
			case 'WithdrawalPlan':
				api.plans.push(vars);
				return api.plan!(vars.quantity as string);
			default:
				api.asked.push(vars);
				return Promise.resolve({ stock: api.stock });
		}
	}),
}));

const lot = (code: string, expiresOn: string | null = null) => ({
	id: `lot${code}`,
	code,
	kind: 'batch' as const,
	expiresOn,
});
const L1 = lot('L1', '2026-12-27');
const L2 = lot('L2', '2027-01-04');
const row = (id: string, more: Partial<StockRow>): StockRow => ({
	id,
	expiresOn: more.lot?.expiresOn ?? null,
	quantity: '1',
	needsReview: false,
	updatedAt: '2026-12-17T00:00:00Z',
	product: { id: 'p1', name: 'Salmon', baseUnit: 'kg', tracking: 'batch' },
	location: { id: 'l1', name: 'Fridge' },
	...more,
});
const first = row('r1', { lot: L1, quantity: '4.2' });
const second = row('r2', { lot: L2, quantity: '6' });
const plain = row('r3', { quantity: '2' });

const body = new DOMWrapper(document.body);
const field = (testId: string) => body.get(`[data-testid="${testId}"]`);
const has = (testId: string) => body.find(`[data-testid="${testId}"]`).exists();
const text = () => body.get('[role="dialog"]').text().replace(/\s+/g, ' ');

type Dialog = Awaited<ReturnType<typeof open>>;
let queryClient: QueryClient;
async function open(extra: Vars = {}) {
	queryClient = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	const wrapper = mount(BookingDialog, {
		props: {
			spaceId: 's1',
			type: 'consume' as const,
			item: first,
			locations: [],
			...extra,
		},
		global: {
			plugins: [[VueQueryPlugin, { queryClient }], i18n],
		},
		attachTo: document.body,
	});
	await flushPromises();
	return wrapper;
}
// As the WireLayer fields report it (jsdom typing does not reach Ark).
async function set(wrapper: Dialog, what: unknown, value: unknown) {
	(wrapper.findComponent(what as Component) as VueWrapper).vm.$emit(
		'update:modelValue',
		value
	);
	await flushPromises();
}
const amount = (wrapper: Dialog, value: number | null) =>
	set(wrapper, NumberInput, value);
/// Past the typing pause.
async function pause() {
	vi.advanceTimersByTime(300);
	await flushPromises();
}
async function submit() {
	await field('book-submit').trigger('click');
	await flushPromises();
}

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
	vi.setSystemTime(new Date('2026-12-22T10:00:00'));
	api.books = [];
	api.asked = [];
	api.plans = [];
	api.stock = [first, second];
	api.taken = [];
	api.plan = () =>
		Promise.resolve({
			withdrawalPlan: [
				{ lot: L1, quantity: '4.2' },
				{ lot: L2, quantity: '0.8' },
			],
		});
	vi.mocked(toast).mockClear();
});
afterEach(() => {
	vi.useRealTimers();
	document.body.innerHTML = '';
});

it('oldest first shows the plan, books no single row and tells what was taken', async () => {
	const wrapper = await open({ take: 'oldest' });
	expect(api.asked).toMatchObject([
		{ productId: 'p1', locationId: 'l1', includeSublocations: false },
	]);
	expect(text()).toContain('Salmon, 10.2 kg in 2 batches');
	expect(text()).toContain('Available: 10.2 kg');
	await amount(wrapper, 5);
	await pause();
	expect(text()).toContain('L1: 4.2 kg, then L2: 0.8 kg');
	expect(text()).toContain('L1 expires on 12/27/2026 and is used up here');
	expect(text()).not.toContain('L2 expires');
	// Somebody else took from L1 meanwhile.
	api.taken = [
		{ lot: L1, quantity: '1' },
		{ lot: L2, quantity: '4' },
	];
	await submit();
	expect(api.books[0]).toMatchObject({ quantity: '5', locationId: 'l1' });
	expect(api.books[0]).not.toHaveProperty('stockItemId');
	expect(api.books[0]).not.toHaveProperty('lotId');
	expect(toast).toHaveBeenCalledWith(
		expect.objectContaining({
			title: 'Taken out',
			description: 'L1: 1 kg, then L2: 4 kg',
		})
	);
});

it('asks for the plan after a pause, and an old answer never shows', async () => {
	const answers = new Map<string, (parts: unknown) => void>();
	api.plan = (quantity) =>
		new Promise((resolve) => answers.set(quantity, resolve));
	const answer = async (quantity: string) => {
		answers.get(quantity)!({
			withdrawalPlan: [{ lot: L1, quantity }],
		});
		await flushPromises();
	};
	const wrapper = await open({ take: 'oldest' });
	await amount(wrapper, 2);
	await pause();
	api.plans = [];
	await amount(wrapper, 3);
	await amount(wrapper, 31);
	await amount(wrapper, 4);
	expect(api.plans).toEqual([]);
	await pause();
	expect(api.plans.map((p) => p.quantity)).toEqual(['4']);
	await answer('4');
	expect(text()).toContain('L1: 4 kg');
	await answer('2');
	expect(text()).toContain('L1: 4 kg');
	// Typed on: the plan of the amount before is no plan for this one.
	await amount(wrapper, 5);
	expect(text()).not.toContain('L1: 4 kg');
	await amount(wrapper, null);
	await pause();
	expect(api.plans).toHaveLength(1);
});

it('the plan follows the unit', async () => {
	const box = {
		...first,
		product: {
			...first.product,
			units: [{ id: 'u', name: 'Box', factor: '2.5' }],
		},
	};
	const wrapper = await open({ take: 'oldest', item: box, units: true });
	await amount(wrapper, 2);
	await field('quantity-unit').setValue('u');
	await pause();
	expect(api.plans.at(-1)).toMatchObject({ quantity: '5' });
});

it('from a row that row is taken, another batch can be chosen', async () => {
	api.stock = [first, second, plain];
	const wrapper = await open();
	expect(text()).toContain('Available: 4.2 kg');
	expect(api.plans).toEqual([]);
	await submit();
	expect(api.books[0]).toMatchObject({ stockItemId: 'r1' });
	const choice = field('pick-lot');
	expect(choice.findAll('option').map((o) => o.text())).toEqual([
		'Batch L1, best before 12/27/2026, 4.2 kg',
		'Batch L2, best before 01/04/2027, 6 kg',
		'without a batch, 2 kg',
	]);
	await choice.setValue('lot:lotL2');
	expect(text()).toContain('Available: 6 kg');
	await submit();
	expect(api.books[1]).toMatchObject({ lotId: 'lotL2' });
	expect(api.books[1]).not.toHaveProperty('stockItemId');
	await choice.setValue('row:r3');
	await submit();
	expect(api.books[2]).toMatchObject({ stockItemId: 'r3' });
	await set(wrapper, RadioGroup, 'oldest');
	await pause();
	await submit();
	expect(api.books[3]).not.toHaveProperty('stockItemId');
});

it('from the list of batches the whole batch at the place is taken', async () => {
	const opened = row('r4', {
		lot: L1,
		openedOn: '2026-12-20',
		quantity: '0.8',
	});
	api.stock = [first, opened];
	await open({ take: 'lot' });
	expect(text()).toContain('Available: 5 kg');
	await submit();
	expect(api.books[0]).toMatchObject({ lotId: 'lotL1' });
	expect(api.books[0]).not.toHaveProperty('stockItemId');
});

it('a single row needs no choice, and move works the same', async () => {
	api.stock = [first];
	const single = await open();
	expect(has('pick-lot')).toBe(false);
	expect(text()).toContain('Salmon, Batch L1, best before 12/27/2026');
	single.unmount();
	api.stock = [first, second];
	const wrapper = await open({
		type: 'move',
		take: 'oldest',
		locations: [
			{
				id: 'l2',
				name: 'Van',
				type: 'room',
				movable: false,
				revision: 1,
			},
		],
	});
	await amount(wrapper, 5);
	await pause();
	expect(text()).toContain('L1: 4.2 kg, then L2: 0.8 kg');
	await field('to-location').setValue('l2');
	api.taken = [{ lot: L1, quantity: '5' }];
	await submit();
	expect(api.books[0]).toMatchObject({ type: 'move', toLocationId: 'l2' });
	expect(toast).toHaveBeenCalledWith(
		expect.objectContaining({ title: 'Moved' })
	);
});

it('counting and emptying always name the row; untracked stays as it was', async () => {
	for (const type of ['adjust', 'empty'] as const) {
		const wrapper = await open({ type });
		expect(has('pick-lot')).toBe(false);
		await submit();
		expect(api.books.at(-1)).toMatchObject({ stockItemId: 'r1' });
		wrapper.unmount();
	}
	const milk = { ...first.product, tracking: 'none' as const };
	await open({ item: { ...first, lot: null, product: milk } });
	expect(api.asked).toEqual([]);
	await submit();
	expect(api.books.at(-1)).toMatchObject({ stockItemId: 'r1' });
	expect(toast).not.toHaveBeenCalled();
});

/// The stock as somebody else left it, as after a window focus.
async function refetch(...stock: StockRow[]) {
	api.stock = stock;
	await queryClient.invalidateQueries();
	await flushPromises();
}
const gone = (name: string) => i18n.global.t('lots.gone', { name });
const van = {
	id: 'l2',
	name: 'Van',
	type: 'room',
	movable: false,
	revision: 1,
};
/// Neither the button nor the Enter key books.
async function booksNothing() {
	const before = api.books.length;
	expect(field('book-submit').attributes('disabled')).toBeDefined();
	await submit();
	await body.get('form').trigger('submit');
	await flushPromises();
	expect(api.books).toHaveLength(before);
}

it.each(['consume', 'move'] as const)(
	'%s: a chosen row that is gone is never replaced by another batch',
	async (type) => {
		api.stock = [second];
		const wrapper = await open({ type, locations: [van] });
		await amount(wrapper, 1);
		if (type === 'move') await field('to-location').setValue('l2');
		expect(text()).toContain(gone('Batch L1'));
		expect(text()).not.toContain('Salmon, Batch L1');
		expect((field('pick-lot').element as HTMLSelectElement).value).toBe('');
		await booksNothing();
		await field('pick-lot').setValue('lot:lotL2');
		expect(text()).not.toContain(gone('Batch L1'));
		await submit();
		expect(api.books).toMatchObject([{ type, lotId: 'lotL2' }]);
	}
);

it('a batch from the list that is gone asks for a new choice', async () => {
	api.stock = [second, plain];
	await open({ take: 'lot' });
	expect(text()).toContain(gone('Batch L1'));
	await booksNothing();
	await field('pick-lot').setValue('row:r3');
	await submit();
	expect(api.books).toMatchObject([{ stockItemId: 'r3' }]);
});

it('nothing left at the place books nothing', async () => {
	api.stock = [];
	await open();
	expect(text()).toContain(gone('Batch L1'));
	await booksNothing();
});

it('a refetch keeps the choice, or says that it is gone', async () => {
	const opened = row('r4', { lot: L1, openedOn: '2026-12-20' });
	api.stock = [first, opened, second];
	const wrapper = await open();
	await field('pick-lot').setValue('lot:lotL1');
	// Only one row of the batch is left: it is still the batch.
	await refetch(first, second);
	expect(text()).not.toContain('no longer');
	await submit();
	expect(api.books[0]).toMatchObject({ lotId: 'lotL1' });
	await field('pick-lot').setValue('lot:lotL2');
	await refetch(first);
	expect(text()).toContain(gone('Batch L2'));
	await booksNothing();
	// Back again, still what the person chose.
	await refetch(first, second);
	expect(text()).not.toContain(gone('Batch L2'));
	// "Oldest first" is no batch: it stays, and names none that is gone.
	await set(wrapper, RadioGroup, 'oldest');
	await refetch(second);
	await pause();
	expect(text()).toContain('Salmon, 6 kg');
	expect(text()).not.toContain('Salmon, Batch L1');
	await submit();
	expect(api.books[1]).not.toHaveProperty('stockItemId');
	expect(api.books[1]).not.toHaveProperty('lotId');
});

it('booking waits for the plan of the typed amount, which is announced', async () => {
	let answer!: (parts: unknown) => void;
	api.plan = () => new Promise((resolve) => (answer = resolve));
	const wrapper = await open({ take: 'oldest' });
	await amount(wrapper, 5);
	// Before the pause is over, and while the server works it out.
	await booksNothing();
	await pause();
	await booksNothing();
	const live = body.get('[data-testid="plan-live"]');
	expect(live.attributes('aria-live')).toBe('polite');
	expect(live.text()).toBe('');
	answer({ withdrawalPlan: [{ lot: L1, quantity: '4' }] });
	await flushPromises();
	expect(live.text()).toBe('L1: 4 kg');
	expect(field('book-submit').attributes('disabled')).toBeUndefined();
	// Without a plan the booking still works, the toast tells what was taken.
	api.plan = () => Promise.reject(new Error('x'));
	await amount(wrapper, 6);
	await pause();
	await submit();
	expect(api.books).toHaveLength(1);
});

it('goods without a serial number are named so', async () => {
	const product = { ...first.product, tracking: 'serial' as const };
	const drill = { ...plain, product };
	api.stock = [drill, { ...drill, id: 'r5', openedOn: '2026-12-20' }];
	api.plan = () =>
		Promise.resolve({ withdrawalPlan: [{ lot: null, quantity: '1' }] });
	await open({ take: 'oldest', item: drill });
	await pause();
	expect(text()).toContain('without a serial number: 1 kg');
	expect(text()).not.toContain('without a batch');
});
