import { DOMWrapper, flushPromises, mount } from '@vue/test-utils';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { computed, type Component } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DatePicker } from '@wirecore/wirelayer-vue';
import { i18n } from '../../i18n';
import { operationName } from '../../lib/testGql';
import NewCountDialog from '../../components/counts/NewCountDialog.vue';
import { spaceKey } from './context';
import CountsTab from './CountsTab.vue';
import CountView from './CountView.vue';

type Vars = Record<string, unknown>;
type State = {
	calls: { name: string; vars: Vars }[];
	session: Vars;
	sessions: unknown[];
	/// Answers the next mutation with this error.
	error: object | null;
	confirmed: boolean;
	modules: string[];
	/// Answers mutations only then.
	wait: Promise<void> | null;
	/// The known batches of every product.
	lots: unknown[];
	tracking: string;
};
const state = vi.hoisted((): State => ({
	calls: [],
	session: {},
	sessions: [],
	error: null,
	confirmed: true,
	modules: [],
	wait: null,
	lots: [],
	tracking: 'none',
}));
const confirm = vi.hoisted(() => vi.fn());
vi.mock('@wirecore/wirelayer-vue', async (importOriginal) => ({
	...(await importOriginal<object>()),
	confirm,
}));
vi.mock('../../lib/graphql', () => ({
	gql: vi.fn((document: TypedDocumentNode, vars: Vars) => {
		const name = operationName(document);
		if (name === 'CountSession')
			return Promise.resolve({
				countSession: structuredClone(state.session),
			});
		if (name === 'CountSessions')
			return Promise.resolve({ countSessions: state.sessions });
		if (name === 'Products')
			return Promise.resolve({
				products: [
					{
						id: 'p9',
						name: 'Washers',
						baseUnit: 'pcs',
						units: [],
						tracking: state.tracking,
					},
				],
			});
		if (name === 'Lots') return Promise.resolve({ lots: state.lots });
		state.calls.push({ name, vars });
		if (state.error) {
			const failure = Object.assign(new Error('x'), state.error);
			state.error = null;
			return Promise.reject(failure);
		}
		return (state.wait ?? Promise.resolve()).then(() => ({}));
	}),
}));

const ann = { id: 'u1', name: 'Ann' };
const bob = { id: 'u2', name: 'Bob' };
const entry = (quantity: string, user = ann, more: object = {}) => ({
	id: `e${quantity}${user.id}`,
	quantity,
	unitName: null,
	unitQuantity: null,
	countedAt: '2026-12-01T10:00:00Z',
	user,
	...more,
});
const row = (
	expected: string,
	counted: string | null = null,
	day?: string,
	correction = '0'
) => ({
	expiresOn: day ?? null,
	openedOn: null,
	expected,
	counted,
	correction,
});
const line = (id: string, name: string, more: object = {}) => ({
	id,
	product: { id: `p${id}`, name, baseUnit: 'pcs', units: [] as object[] },
	location: { id: 'l1', name: 'Shelf' },
	expected: '10',
	counted: null,
	difference: null,
	correction: null,
	skipped: null,
	withheld: false,
	rows: [row('10')],
	entries: [],
	...more,
});
const counted = (quantity: string, difference: string, more: object = {}) => ({
	counted: quantity,
	difference,
	correction: difference,
	entries: [entry(quantity)],
	...more,
});

let queryClient: QueryClient;
async function open(component: typeof CountView, role = 'manager') {
	queryClient = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	const stub = { template: '<i />' };
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [
			{ path: '/s/:id', name: 'space-counts', component: stub },
			{ path: '/s/:id/:countId', name: 'space-count', component: stub },
		],
	});
	await router.push('/s/s1/c1');
	const wrapper = mount(component, {
		attachTo: document.body,
		global: {
			plugins: [[VueQueryPlugin, { queryClient }], i18n, router],
			provide: {
				[spaceKey as symbol]: {
					id: 's1',
					role: computed(() => role),
					manager: computed(() => role === 'manager'),
					modules: computed(() => state.modules),
					locations: computed(() => [
						{ id: 'l1', name: 'Shelf', path: [] },
						{ id: 'l2', name: 'Cellar', path: [] },
					]),
				},
			},
		},
	});
	await flushPromises();
	return { wrapper, router };
}
type Page = Awaited<ReturnType<typeof open>>['wrapper'];
const get = (w: Page, id: string) => w.get(`[data-testid="${id}"]`);
const has = (w: Page, id: string) => w.find(`[data-testid="${id}"]`).exists();
const rowFields = (w: Page) =>
	w
		.findAll<HTMLInputElement>('[data-testid="count-row"]')
		.map((f) => f.element.value);
const tidy = (text: string) => text.replace(/\s+/g, ' ');
const input = (name: string) =>
	state.calls.filter((c) => c.name === name).map((c) => c.vars.input as Vars);
const body = new DOMWrapper(document.body);
async function type(w: Page, id: string, value: string, i = 0) {
	const field = w.findAll<HTMLInputElement>(`[data-testid="${id}"]`).at(i)!;
	await field.setValue(value);
	await field.trigger('focusout');
	await flushPromises();
}

beforeEach(() => {
	state.calls.length = 0;
	state.error = null;
	state.confirmed = true;
	state.modules = ['inventory', 'units'];
	state.wait = null;
	state.lots = [];
	state.tracking = 'none';
	confirm.mockReset();
	confirm.mockImplementation(() => Promise.resolve(state.confirmed));
	state.session = {
		id: 'c1',
		name: 'Shelf',
		status: 'running',
		revision: 3,
		locationIds: ['l1'],
		startedAt: '2026-12-01T09:00:00Z',
		submittedAt: null,
		closedAt: null,
		closedBy: null,
		countedBy: [ann],
		countedLines: 2,
		totalLines: 3,
		differences: 1,
		lines: [
			line('1', 'Bolts'),
			line('2', 'Nuts', counted('10', '0')),
			line('3', 'Pins', {
				...counted('8', '-2'),
				entries: [entry('8'), entry('7'), entry('5', bob)],
			}),
		],
	};
});
afterEach(() => {
	document.body.innerHTML = '';
});

it('while counting, a line says open, correct or the expected amount', async () => {
	const { wrapper } = await open(CountView);
	const rows = wrapper.findAll('tbody tr').map((r) => tidy(r.text()));
	expect(rows[0]).toContain('open');
	// Not told before somebody counted.
	expect(rows[0]).not.toContain('10');
	expect(rows[1]).toContain('correct');
	expect(rows[2]).toContain('Expected 10 pcs');
	// The other person's amount stays, not the own typing error.
	expect(rows[2]).toContain('Before: 5 pcs by Bob');
	expect(rows[2]).not.toContain('7 pcs');
	expect(tidy(get(wrapper, 'count-progress').text())).toBe('2 of 3 counted');
});

it('stores a count when the field is left, and again with the same id', async () => {
	const { wrapper } = await open(CountView);
	state.error = { code: 'INTERNAL' };
	await type(wrapper, 'count-quantity', '1,5');
	await get(wrapper, 'count-retry').trigger('click');
	await flushPromises();
	expect(input('CountLine')).toHaveLength(2);
	const [first, second] = input('CountLine');
	expect(first).toEqual({
		id: expect.any(String) as string,
		countId: 'c1',
		productId: 'p1',
		locationId: 'l1',
		quantity: '1.5',
	});
	expect(second).toEqual(first);
	expect(has(wrapper, 'count-retry')).toBe(false);

	// Unchanged, emptied or not a number: nothing is sent.
	await type(wrapper, 'count-quantity', '10', 1);
	await type(wrapper, 'count-quantity', '', 1);
	await type(wrapper, 'count-quantity', 'x', 1);
	expect(input('CountLine')).toHaveLength(2);
	expect(wrapper.text()).toContain(i18n.global.t('counts.invalid'));
	await type(wrapper, 'count-quantity', '0', 1);
	expect(input('CountLine')[2]).toMatchObject({ quantity: '0' });
	expect(input('CountLine')[2]!.id).not.toBe(first!.id);
});

it('counts in a unit, with the factor on the screen', async () => {
	const unit = { id: 'b', name: 'Box', factor: '100' };
	const bolts = line('1', 'Bolts');
	bolts.product.units = [unit];
	state.session.lines = [
		bolts,
		{
			...bolts,
			id: '2',
			...counted('200', '0'),
			entries: [
				entry('200', ann, { unitName: 'Box', unitQuantity: '2' }),
			],
		},
	];
	const { wrapper } = await open(CountView);
	const fields = wrapper.findAll<HTMLInputElement>(
		'[data-testid="count-quantity"]'
	);
	expect(fields[1]!.element.value).toBe('2');
	await wrapper.findAll('[data-testid="count-unit"]')[0]!.setValue('b');
	await flushPromises();
	// Amount and unit are stored together, once the line is left.
	const amount = fields[0]!;
	const unitField = wrapper.findAll('[data-testid="count-unit"]')[0]!;
	await amount.setValue('240');
	await amount.trigger('focusout', { relatedTarget: unitField.element });
	await unitField.trigger('focusout', { relatedTarget: amount.element });
	await flushPromises();
	expect(input('CountLine')).toEqual([]);
	await type(wrapper, 'count-quantity', '3');
	expect(input('CountLine')).toMatchObject([
		{ quantity: '3', unitId: 'b', unitFactor: '100' },
	]);
});

it('another unit alone stores nothing, it needs an amount', async () => {
	const unit = { id: 'b', name: 'Box', factor: '12' };
	const nuts = line('1', 'Nuts', counted('24', '14'));
	nuts.product.units = [unit];
	state.session.lines = [nuts];
	const { wrapper } = await open(CountView);
	const amount = get(wrapper, 'count-quantity');
	const unitField = get(wrapper, 'count-unit');
	const shown = () => (amount.element as HTMLInputElement).value;
	expect(shown()).toBe('24');
	await unitField.setValue('b');
	await unitField.trigger('focusout');
	await flushPromises();
	// Not 24 boxes.
	expect(input('CountLine')).toEqual([]);
	expect(shown()).toBe('');
	expect(tidy(wrapper.text())).toContain('Last counted: 24 pcs');
	// Nor when it is handed in.
	await get(wrapper, 'count-submit').trigger('click');
	await flushPromises();
	expect(input('CountLine')).toEqual([]);
	await type(wrapper, 'count-quantity', '3');
	expect(input('CountLine')).toMatchObject([{ quantity: '3', unitId: 'b' }]);
	// Stored just now, and the unit changed again.
	await unitField.setValue('');
	await unitField.trigger('focusout');
	await flushPromises();
	expect(input('CountLine')).toHaveLength(1);
	// Typed first: the amount is meant in the unit chosen after it.
	await amount.setValue('5');
	await unitField.setValue('b');
	await unitField.trigger('focusout');
	await flushPromises();
	expect(input('CountLine')[1]).toMatchObject({ quantity: '5', unitId: 'b' });
});

it('a unit changed after a count row by row stores nothing either', async () => {
	const milk = line('1', 'Milk', { rows: [row('4'), row('6', null, DAY)] });
	milk.product.units = [{ id: 'b', name: 'Box', factor: '12' }];
	state.session.lines = [milk];
	const { wrapper } = await open(CountView);
	await get(wrapper, 'count-single').trigger('click');
	await flushPromises();
	await type(wrapper, 'count-row', '4');
	const unitField = get(wrapper, 'count-unit');
	await unitField.setValue('b');
	await unitField.trigger('focusout');
	await flushPromises();
	expect(input('CountLine')).toHaveLength(1);
	expect(rowFields(wrapper)).toEqual(['', '']);
});

const DAY = '2027-01-05';
// As the WireLayer field reports it (jsdom typing does not reach Ark).
async function pickDate(w: Page, date: string) {
	w.findComponent(DatePicker as Component).vm.$emit(
		'update:modelValue',
		date
	);
	await get(w, 'count-add-date').trigger('click');
	await flushPromises();
}

it('counts a date that is not in stock', async () => {
	state.modules.push('expiry');
	state.session.lines = [line('1', 'Milk', { rows: [row('10', null, DAY)] })];
	const { wrapper } = await open(CountView);
	await get(wrapper, 'count-single').trigger('click');
	await flushPromises();
	await pickDate(wrapper, DAY);
	expect(rowFields(wrapper)).toEqual(['']);
	expect(wrapper.text()).toContain(i18n.global.t('counts.dateThere'));
	await pickDate(wrapper, '2027-02-01');
	expect(wrapper.text()).not.toContain(i18n.global.t('counts.dateThere'));
	expect(rowFields(wrapper)).toEqual(['', '']);

	// Left empty it is named, not dropped, also when nothing else was typed.
	await get(wrapper, 'count-submit').trigger('click');
	await flushPromises();
	expect(get(wrapper, 'count-unstored').text()).toContain('Milk');
	await type(wrapper, 'count-row', '9');
	expect(state.calls).toEqual([]);
	expect(tidy(wrapper.text())).toContain(
		'has no quantity yet (0 means there is nothing): Best before 02/01/2027'
	);
	await type(wrapper, 'count-row', '1', 1);
	expect(input('CountLine').map((i) => i.rows)).toEqual([
		[
			{ expiresOn: DAY, openedOn: null, lotId: null, quantity: '9' },
			{
				expiresOn: '2027-02-01',
				openedOn: null,
				lotId: null,
				quantity: '1',
			},
		],
	]);
});

it('a date chosen but not added is asked for when the line is left', async () => {
	state.modules.push('expiry');
	const { wrapper } = await open(CountView);
	await get(wrapper, 'count-single').trigger('click');
	await flushPromises();
	wrapper
		.findComponent(DatePicker as Component)
		.vm.$emit('update:modelValue', DAY);
	await type(wrapper, 'count-row', '4');
	expect(input('CountLine')).toEqual([]);
	expect(rowFields(wrapper)).toEqual(['4', '']);
	expect(wrapper.get('[role="alert"]').text()).toContain('no quantity yet');
});

it('an added date can be taken away again', async () => {
	state.modules.push('expiry');
	const { wrapper } = await open(CountView);
	await get(wrapper, 'count-single').trigger('click');
	await flushPromises();
	await pickDate(wrapper, DAY);
	await get(wrapper, 'count-remove-date').trigger('click');
	await type(wrapper, 'count-row', '4');
	expect(input('CountLine')).toMatchObject([
		{ rows: [{ expiresOn: null, quantity: '4' }] },
	]);
});

it('without best-before dates no other date is offered', async () => {
	const { wrapper } = await open(CountView);
	expect(has(wrapper, 'count-single')).toBe(false);
	expect(wrapper.findComponent(DatePicker as Component).exists()).toBe(false);
});

it('counts each date for itself', async () => {
	state.session.lines = [
		line('1', 'Milk', {
			rows: [row('4', null, '2027-01-05'), row('6')],
		}),
	];
	const { wrapper } = await open(CountView);
	await get(wrapper, 'count-single').trigger('click');
	await flushPromises();
	await type(wrapper, 'count-row', '4');
	await type(wrapper, 'count-row', '5', 1);
	expect(input('CountLine').map((i) => i.rows)).toEqual([
		[
			{
				expiresOn: '2027-01-05',
				openedOn: null,
				lotId: null,
				quantity: '4',
			},
		],
		[
			{
				expiresOn: '2027-01-05',
				openedOn: null,
				lotId: null,
				quantity: '4',
			},
			{ expiresOn: null, openedOn: null, lotId: null, quantity: '5' },
		],
	]);
	expect(input('CountLine')[0]).not.toHaveProperty('quantity');
});

it('adds a product that is not on the list', async () => {
	const { wrapper } = await open(CountView);
	await get(wrapper, 'count-add').trigger('click');
	await flushPromises();
	vi.useFakeTimers({ toFake: ['setTimeout'] });
	await body.get('[data-testid="add-search"]').setValue('wash');
	vi.runAllTimers();
	vi.useRealTimers();
	await flushPromises();
	await body.get('[data-testid="pick-option"]').trigger('click');
	await body.get('[data-testid="add-quantity"]').setValue('4');
	const submit = async () => {
		await body.get('form').trigger('submit');
		await flushPromises();
	};
	state.error = { code: 'INTERNAL' };
	await submit();
	state.error = { code: 'INTERNAL' };
	await submit();
	await body.get('[data-testid="add-quantity"]').setValue('5');
	await submit();
	const [first, again, other] = input('CountLine');
	expect(first).toMatchObject({
		productId: 'p9',
		locationId: 'l1',
		quantity: '4',
	});
	expect(again).toEqual(first);
	// The first one may have arrived: another amount is another count.
	expect(other).toMatchObject({ quantity: '5' });
	expect(other!.id).not.toBe(first!.id);
	expect(body.find('[data-testid="add-search"]').exists()).toBe(false);
});

it('names what is not counted before the submit', async () => {
	const { wrapper } = await open(CountView, 'member');
	expect(has(wrapper, 'count-cancel')).toBe(false);
	state.confirmed = false;
	await get(wrapper, 'count-submit').trigger('click');
	await flushPromises();
	expect(confirm).toHaveBeenCalledWith(
		expect.objectContaining({
			description: '1 product is not counted and stays as it is.',
		})
	);
	expect(state.calls).toEqual([]);
	state.confirmed = true;
	await get(wrapper, 'count-submit').trigger('click');
	await flushPromises();
	expect(state.calls).toEqual([
		{ name: 'SubmitCount', vars: { id: 'c1', revision: 3 } },
	]);
});

it('the check shows differences and what cannot be booked, and closes', async () => {
	Object.assign(state.session, { status: 'submitted' });
	(state.session.lines as unknown[])[2] = line('3', 'Pins', {
		...counted('2', '-8'),
		correction: '-5',
		skipped: 'NEGATIVE',
		rows: [row('10', null, undefined, '-5')],
	});
	const { wrapper } = await open(CountView);
	expect(has(wrapper, 'count-quantity')).toBe(false);
	expect(get(wrapper, 'count-differences').text()).toContain('1 difference');
	const rows = wrapper.findAll('tbody tr').map((r) => tidy(r.text()));
	expect(rows[0]).toContain('not counted');
	expect(rows[2]).toContain('\u22128');
	expect(rows[2]).toContain('\u22125 is booked, there is no more left.');
	expect(get(wrapper, 'count-pdf').attributes('href')).toBe(
		'/api/v1/counts/c1/protocol.pdf?locale=en'
	);
	await get(wrapper, 'count-close').trigger('click');
	await flushPromises();
	expect(confirm).toHaveBeenCalledWith(
		expect.objectContaining({
			description:
				'1 difference is booked as a correction. 1 product is not counted and stays as it is. After that the count can no longer be changed.',
		})
	);
	await get(wrapper, 'count-reopen').trigger('click');
	await flushPromises();
	expect(state.calls.map((c) => c.name)).toEqual([
		'CloseCount',
		'ReopenCount',
	]);
});

/// Counted by hand after the count, so its difference is only reported.
const reported = (correction: string) =>
	line('3', 'Pins', {
		...counted('8', '-2'),
		correction,
		skipped: 'COUNTED_LATER',
		withheld: true,
		rows: [row('10', '8', undefined, correction)],
	});
const NOT_BOOKED =
	'For 1 product the stock still differs from the count, as it was changed by hand afterwards. The count does not book that: count the product there again.';

it.each([
	['nothing', '0', 'Nothing is booked.', 'Close', 'Not booked: the stock'],
	[
		'a part',
		'-1',
		'1 difference is booked as a correction.',
		'Book differences and close',
		'Not all of it is booked (\u22121): the stock',
	],
])(
	'closing says that %s is booked where the stock was counted later',
	async (_, correction, booked, button, why) => {
		Object.assign(state.session, { status: 'submitted' });
		(state.session.lines as unknown[])[2] = reported(correction);
		const { wrapper } = await open(CountView);
		const alert = tidy(get(wrapper, 'count-differences').text());
		expect(alert).toContain('1 difference');
		if (correction === '0') expect(alert).toContain(booked);
		expect(alert).toContain(NOT_BOOKED);
		const text = tidy(get(wrapper, 'count-withheld').text());
		expect(text).toContain(why);
		expect(text).toContain('Count again here.');
		expect(has(wrapper, 'count-skipped')).toBe(false);
		expect(get(wrapper, 'count-close').text()).toBe(button);
		await get(wrapper, 'count-close').trigger('click');
		await flushPromises();
		expect(confirm).toHaveBeenCalledWith(
			expect.objectContaining({
				description: `${booked} 1 product is not counted and stays as it is. After that the count can no longer be changed. ${NOT_BOOKED}`,
			})
		);
	}
);

it('a closed count says what it did not book', async () => {
	Object.assign(state.session, {
		status: 'closed',
		closedAt: '2026-12-02T09:00:00Z',
		closedBy: ann,
	});
	(state.session.lines as unknown[])[2] = reported('0');
	const { wrapper } = await open(CountView);
	expect(tidy(wrapper.text())).toContain(NOT_BOOKED);
});

it.each([
	['submitted', 'member'],
	['running', 'viewer'],
	['closed', 'manager'],
])('a %s count is only read by a %s', async (status, role) => {
	Object.assign(state.session, {
		status,
		closedAt: '2026-12-02T09:00:00Z',
		closedBy: ann,
	});
	const { wrapper } = await open(CountView, role);
	for (const id of [
		'count-quantity',
		'count-submit',
		'count-add',
		'count-close',
		'count-reopen',
		'count-cancel',
	])
		expect([id, has(wrapper, id)]).toEqual([id, false]);
	expect(has(wrapper, 'count-pdf')).toBe(true);
	expect(wrapper.text()).toContain('Pins');
});

it('cancelling asks first and goes back to the list', async () => {
	const { wrapper, router } = await open(CountView);
	await get(wrapper, 'count-cancel').trigger('click');
	await flushPromises();
	expect(state.calls[0]).toMatchObject({ name: 'CancelCount' });
	expect(router.currentRoute.value.name).toBe('space-counts');
});

it('the list leaves cancelled counts out', async () => {
	const session = {
		id: 'c1',
		name: 'Hall / Shelf 1',
		status: 'running',
		startedAt: new Date().toISOString(),
		countedLines: 18,
		totalLines: 32,
		countedBy: [ann, bob],
	};
	state.sessions = [
		session,
		{ ...session, id: 'c2', name: 'Gone', status: 'cancelled' },
		{ ...session, id: 'c3', status: 'submitted', countedBy: [] },
	];
	const { wrapper } = await open(CountsTab);
	const rows = wrapper.findAll('tbody tr').map((r) => tidy(r.text()));
	expect(rows).toHaveLength(2);
	for (const text of ['Hall / Shelf 1', '18 of 32 counted', 'Ann, Bob'])
		expect(rows[0]).toContain(text);
	expect(rows[0]).toMatch(/today, \d/);
	expect(rows[1]).toContain('nobody yet');
	expect(rows[1]).toContain('ready to close');
	expect(wrapper.get('tbody a').attributes('href')).toBe('/s/s1/c1');
});

it('a new count sends the chosen places, what is below comes along', async () => {
	const wrapper = mount(NewCountDialog, {
		props: {
			spaceId: 's1',
			locations: [
				{ id: 'h', name: 'Hall', path: [] },
				{
					id: 'a',
					name: 'Shelf 1',
					parent: { id: 'h' },
					path: [{ id: 'h', name: 'Hall' }],
				},
				{ id: 'v', name: 'Van', path: [] },
			] as never,
		},
		attachTo: document.body,
		global: { plugins: [VueQueryPlugin, i18n] },
	});
	await flushPromises();
	const boxes = body.findAll<HTMLInputElement>(
		'[data-testid="count-places"] input'
	);
	const start = body.get('[data-testid="count-start"]');
	expect(start.attributes('disabled')).toBeDefined();
	boxes[1]!.element.click();
	await flushPromises();
	boxes[0]!.element.click();
	await flushPromises();
	expect(boxes[1]!.element.disabled).toBe(true);
	state.error = {
		code: 'VALIDATION',
		reason: 'COUNT_OVERLAP',
		count: { id: 'c0', name: 'Hall / Shelf 1' },
	};
	await body.get('form').trigger('submit');
	await flushPromises();
	expect(body.text()).toContain('being counted already: Hall / Shelf 1.');
	await body.get('form').trigger('submit');
	await flushPromises();
	const [first, second] = state.calls.map((c) => c.vars);
	expect(first).toMatchObject({ spaceId: 's1', locationIds: ['h'] });
	expect(second).toEqual(first);
	expect(wrapper.emitted('done')).toHaveLength(1);
});

it('submits only what is stored', async () => {
	(state.session.lines as unknown[]).splice(0, 1);
	const { wrapper } = await open(CountView);
	const amount = get(wrapper, 'count-quantity');
	const submit = async () => {
		await get(wrapper, 'count-submit').trigger('click');
		await flushPromises();
	};
	await amount.setValue('7x');
	await submit();
	expect(get(wrapper, 'count-unstored').text()).toContain('Nuts');
	await amount.setValue('7');
	state.error = { code: 'INTERNAL' };
	await submit();
	expect(get(wrapper, 'count-unstored').text()).toContain('Nuts');
	expect(state.calls.map((c) => c.name)).toEqual(['CountLine']);

	// Leaving the field by the button: the count first, then the submit.
	let answer = () => {};
	state.wait = new Promise((resolve) => (answer = resolve));
	await amount.trigger('focusout');
	await submit();
	expect(state.calls.map((c) => c.name)).toEqual(['CountLine', 'CountLine']);
	state.session.totalLines = 2;
	answer();
	await flushPromises();
	expect(state.calls.at(-1)).toMatchObject({ name: 'SubmitCount' });
	expect(has(wrapper, 'count-unstored')).toBe(false);
});

it('names what was typed when somebody else submits', async () => {
	const { wrapper } = await open(CountView);
	await get(wrapper, 'count-quantity').setValue('4');
	state.session.status = 'submitted';
	state.error = { code: 'VALIDATION', reason: 'COUNT_SUBMITTED' };
	await queryClient.invalidateQueries({ queryKey: ['counts'] });
	await flushPromises();
	expect(has(wrapper, 'count-quantity')).toBe(false);
	expect(get(wrapper, 'count-unstored').text()).toContain('Bolts');
});

it('shows the count of somebody else also after switching the fields', async () => {
	state.session.lines = [
		line('1', 'Milk', { rows: [row('4', null, '2027-01-05'), row('6')] }),
	];
	const { wrapper } = await open(CountView);
	await get(wrapper, 'count-single').trigger('click');
	await flushPromises();
	state.session.lines = [
		line('1', 'Milk', {
			...counted('9', '-1', { entries: [entry('9', bob)] }),
			rows: [row('4', '4', '2027-01-05'), row('6', '5')],
		}),
	];
	await queryClient.invalidateQueries({ queryKey: ['counts'] });
	await flushPromises();
	expect(rowFields(wrapper)).toEqual(['', '']);
	expect(tidy(wrapper.text())).toContain('Last counted: 5 pcs');
});

it('a recount row by row sends only what was entered for it, all rows of it', async () => {
	state.session.lines = [
		line('1', 'Milk', {
			...counted('8', '0'),
			rows: [
				row('5', '5', '2027-01-05'),
				row('3', '3', '2027-03-01'),
				row('2'),
			],
		}),
	];
	const { wrapper } = await open(CountView);
	expect(rowFields(wrapper)).toEqual(['', '', '']);
	expect(tidy(wrapper.text())).toContain('Last counted: 5 pcs');
	// Left as it is: nothing is stored.
	await get(wrapper, 'count-row').trigger('focusout');
	await flushPromises();
	expect(input('CountLine')).toEqual([]);
	await type(wrapper, 'count-row', '4', 1);
	expect(input('CountLine')).toEqual([]);
	expect(wrapper.get('[role="alert"]').text()).toContain(
		'counted before: Best before 01/05/2027'
	);
	// Not handed in without it.
	await get(wrapper, 'count-submit').trigger('click');
	await flushPromises();
	expect(get(wrapper, 'count-unstored').text()).toContain('Milk');
	await type(wrapper, 'count-row', '3');
	expect(input('CountLine').map((i) => i.rows)).toEqual([
		[
			{
				expiresOn: '2027-01-05',
				openedOn: null,
				lotId: null,
				quantity: '3',
			},
			{
				expiresOn: '2027-03-01',
				openedOn: null,
				lotId: null,
				quantity: '4',
			},
		],
	]);
	// Stored: the next count starts anew.
	state.session.lines = [
		line('1', 'Milk', {
			...counted('7', '-1', { entries: [entry('7')] }),
			rows: [
				row('5', '3', '2027-01-05'),
				row('3', '4', '2027-03-01'),
				row('2'),
			],
		}),
	];
	await queryClient.invalidateQueries({ queryKey: ['counts'] });
	await flushPromises();
	expect(rowFields(wrapper)).toEqual(['', '', '']);
	expect(tidy(wrapper.text())).toContain('Last counted: 4 pcs');
	// The same amounts later are another count.
	const rows = wrapper.findAll<HTMLInputElement>('[data-testid="count-row"]');
	await rows[0]!.setValue('3');
	await type(wrapper, 'count-row', '4', 1);
	const [first, again] = input('CountLine');
	expect(again!.rows).toEqual(first!.rows);
	expect(again!.id).not.toBe(first!.id);
});

const lot = (code: string, expiresOn: string | null = DAY) => ({
	id: `lot${code}`,
	code,
	kind: 'batch',
	expiresOn,
});
const A = lot('A');
const B = lot('B');
const lotRow = (
	of: ReturnType<typeof lot> | null,
	expected: string,
	more: object = {}
) => ({
	...row(expected),
	expiresOn: of?.expiresOn ?? null,
	lot: of,
	...more,
});
const salmon = (rows: object[], more: object = {}) => {
	const plain = line('1', 'Salmon', { rows, ...more });
	return { ...plain, product: { ...plain.product, tracking: 'batch' } };
};
const sent = () => input('CountLine').map((i) => i.rows);
/// The unopened goods of a batch, as the server is told.
const pile = (quantity: string, lotId = 'lotA') => ({
	lotId,
	unopenedOfLot: true,
	quantity,
});

it('counts two batches of the same date each for itself', async () => {
	state.session.lines = [
		salmon([lotRow(A, '4'), lotRow(B, '6'), lotRow(null, '1')]),
	];
	const { wrapper } = await open(CountView);
	// By row from the start: a sum would not say which batch.
	expect(rowFields(wrapper)).toEqual(['', '', '']);
	const text = tidy(wrapper.text());
	expect(text).toContain('Batch A, Best before 01/05/2027');
	expect(text).toContain('Batch B, Best before 01/05/2027');
	expect(text).toContain('without a batch');

	// What was left out is named before anything is stored.
	await type(wrapper, 'count-row', '4');
	expect(state.calls).toEqual([]);
	const alert = tidy(wrapper.get('[role="alert"]').text());
	expect(alert).toContain('Batch B, Best before 01/05/2027; without a batch');
	await type(wrapper, 'count-row', '5', 1);
	expect(state.calls).toEqual([]);
	await get(wrapper, 'count-without').trigger('click');
	await flushPromises();
	expect(sent()).toEqual([[pile('4', 'lotA'), pile('5', 'lotB')]]);
});

it('an undated row shows the date of its batch', async () => {
	state.session.lines = [salmon([lotRow(A, '4', { expiresOn: null })])];
	const { wrapper } = await open(CountView);
	expect(tidy(wrapper.text())).toContain('Batch A, Best before 01/05/2027');
	await type(wrapper, 'count-row', '4');
	expect(sent()).toEqual([[pile('4', 'lotA')]]);
});

it('stock that changed meanwhile is loaded again, what was typed stays', async () => {
	state.session.lines = [salmon([lotRow(A, '4'), lotRow(B, '6')])];
	const { wrapper } = await open(CountView);
	const fields = wrapper.findAll<HTMLInputElement>(
		'[data-testid="count-row"]'
	);
	await fields[0]!.setValue('4');
	state.error = { code: 'VALIDATION', reason: 'LOT_ROWS' };
	// A pack of A was opened, B is gone.
	state.session.lines = [
		salmon([
			lotRow(A, '3'),
			lotRow(A, '1', { openedOn: '2026-12-01', expiresOn: '2026-12-04' }),
		]),
	];
	await type(wrapper, 'count-row', '6', 1);
	expect(tidy(wrapper.get('[role="alert"]').text())).toContain(
		i18n.global.t('counts.changed')
	);
	expect(rowFields(wrapper)).toEqual(['4', '', '6']);
	expect(tidy(wrapper.text())).toContain(
		'Batch A, Best before 12/04/2026, opened 12/01/2026'
	);
	// B is still named, and can be taken away.
	await get(wrapper, 'count-remove-date').trigger('click');
	await type(wrapper, 'count-row', '1', 1);
	expect(sent()[1]).toEqual([
		pile('4', 'lotA'),
		{
			expiresOn: '2026-12-04',
			openedOn: '2026-12-01',
			lotId: 'lotA',
			quantity: '1',
		},
	]);
	expect(input('CountLine')[1]!.id).not.toBe(input('CountLine')[0]!.id);
});

async function addLot(w: Page, id: string, openedOn?: string) {
	if (!has(w, 'count-lot')) await get(w, 'count-add-lot').trigger('click');
	await flushPromises();
	await get(w, 'count-lot').setValue(id);
	if (openedOn)
		w.findComponent(DatePicker as Component).vm.$emit(
			'update:modelValue',
			openedOn
		);
	await flushPromises();
	await get(w, 'count-lot-submit').trigger('click');
	await flushPromises();
}

it('adds a known batch that was found, an unknown one is received first', async () => {
	state.modules.push('expiry');
	state.lots = [A, B, lot('C', null)];
	state.session.lines = [salmon([lotRow(A, '4')])];
	const { wrapper } = await open(CountView);
	await get(wrapper, 'count-add-lot').trigger('click');
	await flushPromises();
	expect(wrapper.text()).toContain(i18n.global.t('counts.addLotHint'));
	expect(wrapper.text()).not.toContain(i18n.global.t('counts.otherDate'));

	// A lies there already: no second row of it.
	await addLot(wrapper, 'lotA');
	expect(rowFields(wrapper)).toEqual(['']);
	expect(wrapper.text()).toContain(i18n.global.t('counts.lotThere'));
	await addLot(wrapper, 'lotC');
	await addLot(wrapper, 'lotA', '2026-12-02');
	expect(rowFields(wrapper)).toEqual(['', '', '']);
	await type(wrapper, 'count-row', '3');
	expect(tidy(wrapper.get('[role="alert"]').text())).toContain('Batch C');
	expect(state.calls).toEqual([]);
	await type(wrapper, 'count-row', '2', 1);
	await type(wrapper, 'count-row', '1', 2);
	expect(sent()).toEqual([
		[
			pile('3', 'lotA'),
			pile('2', 'lotC'),
			{
				expiresOn: DAY,
				openedOn: '2026-12-02',
				lotId: 'lotA',
				quantity: '1',
			},
		],
	]);
});

it('offers the opened packs that are there before another opening day', async () => {
	state.modules.push('expiry');
	state.lots = [A];
	state.session.lines = [
		salmon([lotRow(A, '1', { openedOn: '2026-12-01' })]),
	];
	const { wrapper } = await open(CountView);
	await get(wrapper, 'count-add-lot').trigger('click');
	await flushPromises();
	await get(wrapper, 'count-lot').setValue('lotA');
	expect(tidy(wrapper.text())).toContain(
		'Opened packs of it are listed above: Batch A, Best before 01/05/2027, opened 12/01/2026'
	);
	await addLot(wrapper, 'lotA', '2026-12-01');
	expect(rowFields(wrapper)).toEqual(['']);
	// Unopened ones beside it are another row.
	wrapper
		.findComponent(DatePicker as Component)
		.vm.$emit('update:modelValue', null);
	await addLot(wrapper, 'lotA');
	expect(rowFields(wrapper)).toEqual(['', '']);
});

it('a row only an earlier count found is taken back by leaving it out', async () => {
	state.session.lines = [
		salmon(
			[
				lotRow(A, '4', { counted: '4' }),
				lotRow(A, '0', { openedOn: '2026-12-01', counted: '1' }),
			],
			counted('5', '1')
		),
	];
	const { wrapper } = await open(CountView);
	await type(wrapper, 'count-row', '4');
	expect(state.calls).toEqual([]);
	await type(wrapper, 'count-row', '0', 1);
	expect(sent()).toEqual([[pile('4', 'lotA')]]);
});

it('a tracked product not on the list is added with its batch', async () => {
	state.tracking = 'batch';
	state.lots = [A];
	const { wrapper } = await open(CountView);
	await get(wrapper, 'count-add').trigger('click');
	await flushPromises();
	vi.useFakeTimers({ toFake: ['setTimeout'] });
	await body.get('[data-testid="add-search"]').setValue('wash');
	vi.runAllTimers();
	vi.useRealTimers();
	await flushPromises();
	await body.get('[data-testid="pick-option"]').trigger('click');
	await flushPromises();
	await body.get('[data-testid="add-quantity"]').setValue('4');
	const button = body.get('[data-testid="add-submit"]');
	expect(button.attributes('disabled')).toBeDefined();
	expect(body.text()).toContain(i18n.global.t('counts.addLotHint'));
	await body.get('[data-testid="add-lot"]').setValue('lotA');
	expect(button.attributes('disabled')).toBeUndefined();
	await body.get('form').trigger('submit');
	await flushPromises();
	const [first] = input('CountLine');
	expect(first).not.toHaveProperty('quantity');
	expect(first!.rows).toEqual([pile('4', 'lotA')]);
});

it('the check names the batch, also a single one', async () => {
	Object.assign(state.session, { status: 'submitted' });
	state.session.lines = [
		salmon([lotRow(A, '4', { counted: '3' })], counted('3', '-1')),
	];
	const { wrapper } = await open(CountView);
	expect(tidy(wrapper.get('tbody').text())).toContain(
		'Batch A, Best before 01/05/2027: 4 pcs'
	);
});

/// Booked before the batch had a date, and after: one pile on the shelf.
const undated = (expected: string, more: object = {}) =>
	lotRow(A, expected, { expiresOn: null, ...more });

it('a batch booked with and without its date is one field and one amount', async () => {
	state.modules.push('units');
	const both = salmon([undated('3'), lotRow(A, '5')]);
	Object.assign(both.product, {
		units: [{ id: 'u', name: 'Box', factor: '4' }],
	});
	state.session.lines = [both];
	const { wrapper } = await open(CountView);
	expect(rowFields(wrapper)).toEqual(['']);
	await get(wrapper, 'count-unit').setValue('u');
	await type(wrapper, 'count-row', '2');
	expect(sent()).toEqual([[pile('2')]]);
	// As it was typed: the server spreads it.
	expect(input('CountLine')[0]).toMatchObject({
		unitId: 'u',
		unitFactor: '4',
	});
	expect(has(wrapper, 'count-without')).toBe(false);
});

it('a pile counted as 0 is sent, also where only a count had found it', async () => {
	state.session.lines = [
		salmon([lotRow(A, '0', { counted: '4' })], counted('4', '4')),
	];
	const { wrapper } = await open(CountView);
	await type(wrapper, 'count-row', '0');
	expect(sent()).toEqual([[pile('0')]]);
});

it('opened packs of the same day are told apart', async () => {
	const openedOn = '2026-12-01';
	state.session.lines = [
		salmon([undated('1', { openedOn }), lotRow(A, '2', { openedOn })]),
	];
	const { wrapper } = await open(CountView);
	expect(rowFields(wrapper)).toEqual(['', '']);
	expect(
		tidy(wrapper.text()).match(/booked without a date of its own/g)
	).toHaveLength(1);
	await type(wrapper, 'count-row', '1');
	await type(wrapper, 'count-row', '2', 1);
	expect(sent()).toEqual([
		[
			{ expiresOn: null, openedOn, lotId: 'lotA', quantity: '1' },
			{ expiresOn: DAY, openedOn, lotId: 'lotA', quantity: '2' },
		],
	]);
});

it('the pile is named once when left out, opened packs on their own', async () => {
	const openedOn = '2026-12-01';
	state.session.lines = [
		salmon([
			lotRow(A, '1', { openedOn }),
			undated('3'),
			lotRow(A, '5'),
			lotRow(B, '2'),
		]),
	];
	const { wrapper } = await open(CountView);
	expect(rowFields(wrapper)).toEqual(['', '', '']);
	await type(wrapper, 'count-row', '2', 2);
	expect(tidy(wrapper.get('[role="alert"]').text())).toContain(
		'Not counted yet: Batch A, Best before 01/05/2027, opened 12/01/2026; Batch A, Best before 01/05/2027. What'
	);
	await type(wrapper, 'count-row', '1');
	await type(wrapper, 'count-row', '8', 1);
	expect(sent()).toEqual([
		[
			{ expiresOn: DAY, openedOn, lotId: 'lotA', quantity: '1' },
			pile('8'),
			pile('2', 'lotB'),
		],
	]);
});

it('a second row of the pile that appears meanwhile keeps what is typed', async () => {
	state.session.lines = [salmon([undated('3')])];
	const { wrapper } = await open(CountView);
	const field = wrapper.get<HTMLInputElement>('[data-testid="count-row"]');
	await field.setValue('8');
	state.session.lines = [salmon([undated('3'), lotRow(A, '5')])];
	await queryClient.invalidateQueries({ queryKey: ['counts'] });
	await flushPromises();
	expect(rowFields(wrapper)).toEqual(['8']);
	await type(wrapper, 'count-row', '8');
	expect(sent()).toEqual([[pile('8')]]);
});

it('the last count and the check show the pile as one', async () => {
	state.session.lines = [
		salmon(
			[undated('3', { counted: '3' }), lotRow(A, '5', { counted: '4' })],
			counted('7', '-1')
		),
	];
	const { wrapper } = await open(CountView);
	expect(tidy(wrapper.text())).toContain('Last counted: 7 pcs');
	Object.assign(state.session, { status: 'submitted' });
	await queryClient.invalidateQueries({ queryKey: ['counts'] });
	await flushPromises();
	const text = tidy(wrapper.get('tbody').text());
	expect(text.match(/Batch A/g)).toHaveLength(1);
	expect(text).toContain('Batch A, Best before 01/05/2027: 8 pcs');
	expect(text.match(/7 pcs/g)).toHaveLength(2);
});

it('an opening day goes when another batch is chosen', async () => {
	state.modules.push('expiry');
	state.lots = [A, B];
	state.session.lines = [salmon([lotRow(A, '4')])];
	const { wrapper } = await open(CountView);
	await get(wrapper, 'count-add-lot').trigger('click');
	await flushPromises();
	await get(wrapper, 'count-lot').setValue('lotB');
	wrapper
		.findComponent(DatePicker as Component)
		.vm.$emit('update:modelValue', '2026-12-01');
	await flushPromises();
	await addLot(wrapper, 'none');
	await type(wrapper, 'count-row', '4');
	await type(wrapper, 'count-row', '1', 1);
	expect(sent()).toEqual([
		[
			pile('4'),
			{ expiresOn: null, openedOn: null, lotId: null, quantity: '1' },
		],
	]);
});
