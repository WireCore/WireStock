import {
	DOMWrapper,
	flushPromises,
	mount,
	type VueWrapper,
} from '@vue/test-utils';
import type { Component } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { createMemoryHistory, createRouter, RouterView } from 'vue-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatePicker } from '@wirecore/wirelayer-vue';
import { i18n } from '../../i18n';
import { operationName } from '../../lib/testGql';
import CatalogView from '../CatalogView.vue';
import ProjectsTab from './ProjectsTab.vue';
import ProjectView from './ProjectView.vue';
import SpaceLayout from './SpaceLayout.vue';
import ValueTab from './ValueTab.vue';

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
			? Promise.resolve().then(() => structuredClone(answer(vars)))
			: new Promise(() => undefined);
	}),
}));

const t = i18n.global.t;
const body = new DOMWrapper(document.body);
const all = (id: string) => body.findAll(`[data-testid="${id}"]`);
const get = (id: string) => {
	const [found] = all(id);
	if (!found) throw new Error(`no ${id}`);
	return found;
};
const has = (id: string) => all(id).length > 0;
const tidy = (s: string) => s.replace(/\s+/g, ' ').trim();
const text = (id: string) => tidy(get(id).text());
const sent = (name: string) =>
	state.calls.filter((c) => c.name === name).map((c) => c.vars);
async function click(id: string) {
	await get(id).trigger('click');
	await flushPromises();
}
async function set(id: string, value: string) {
	await get(id).setValue(value);
	await flushPromises();
}
async function save() {
	await get('price-form').trigger('submit');
	await flushPromises();
}

const cable = {
	productId: 'c',
	name: 'Cable',
	baseUnit: 'm',
	category: 'Wires',
	quantity: '120',
	averagePrice: '0.72' as string | null,
	value: '86.40' as string | null,
};
const clamp = {
	...cable,
	productId: 'k',
	name: 'Clamp',
	category: null,
	averagePrice: null,
	value: null,
};
const step = (kind: string, more: object = {}) => ({
	id: `${kind}-1`,
	kind,
	at: '2026-12-20T09:00:00Z',
	user: { id: 'u1', name: 'Kim' },
	quantity: null as string | null,
	price: null as string | null,
	averagePrice: '0.72',
	stock: '120',
	order: null as object | null,
	project: null,
	note: null,
	mergedName: null,
	...more,
});

let modules: string[];
let role: string;
let canSeePrices: boolean;
let prices: {
	averagePrice: string | null;
	stock: string;
	steps: object[];
	gone?: string;
	keptName?: string;
};
let valueFails: boolean;
let today: string;
let materialValue: object | null;
let hasMore: boolean;
let wrapper: VueWrapper;
const newClient = () =>
	new QueryClient({ defaultOptions: { queries: { retry: false } } });
async function open(path: string, queryClient = newClient()) {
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
						['history', 'space-history'],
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
						path: 'catalog',
						name: 'catalog',
						component: CatalogView,
					},
					{ path: 'value', name: 'space-value', component: ValueTab },
					{
						path: 'projects',
						name: 'space-projects',
						component: ProjectsTab,
					},
					{
						path: 'projects/:projectId',
						name: 'space-project',
						component: ProjectView,
					},
				],
			},
		],
	});
	await router.push(path);
	wrapper = mount(RouterView, {
		attachTo: document.body,
		global: {
			plugins: [
				[
					VueQueryPlugin,
					{
						queryClient,
					},
				] as never,
				i18n,
				router,
			],
		},
	});
	await flushPromises();
}

beforeEach(() => {
	state.calls.length = 0;
	state.errors = [];
	modules = ['valuation', 'projects'];
	role = 'manager';
	canSeePrices = true;
	hasMore = false;
	valueFails = false;
	today = '2026-12-31';
	prices = { averagePrice: null, stock: '120', steps: [] };
	materialValue = { value: '14.40', incomplete: true };
	state.answers = {
		Space: () => ({
			space: {
				id: 's1',
				name: 'Store',
				mode: 'business',
				modules,
				timezone: 'Europe/Berlin',
				owner: { kind: 'user', id: 'u1', name: 'Kim' },
				myRole: role,
				readOnlyReason: null,
				canSeePrices,
				hasSuppliers: false,
				hasOrders: false,
				hasProjects: false,
			},
		}),
		Locations: () => ({
			locations: [{ id: 'h1', name: 'Hall', path: [] }],
		}),
		AssignmentCounts: () => ({ assignments: { open: 0, overdue: 0 } }),
		StockValue: ({ unpriced, locationId }) => {
			if (valueFails) throw new Error('down');
			return {
				stockValue: {
					day: '2026-12-31',
					today,
					total: '86.40',
					articles: 2,
					unpriced: 1,
					byCategory: [
						{ category: 'Wires', articles: 1, value: '86.40' },
						{ category: null, articles: 1, value: null },
					],
					categories: locationId ? [null] : [null, 'Wires'],
					lines: unpriced ? [clamp] : [cable, clamp],
					hasMore,
				},
			};
		},
		ProductPrices: () => ({
			productPrices: {
				gone: null,
				keptName: null,
				...prices,
				lastPurchase: null,
				hasMore: false,
			},
		}),
		SetStartingPrice: ({ price }) => {
			prices.averagePrice = String(price);
			prices.steps = [step('start', { price })];
			return { setStartingPrice: { averagePrice: price } };
		},
		CorrectPrice: ({ price }) => ({
			correctPrice: { averagePrice: price },
		}),
		Project: () => ({
			project: {
				id: 'p1',
				name: 'Lime Court',
				number: null,
				customer: null,
				note: null,
				status: 'running',
				revision: 1,
				lastWithdrawalAt: '2026-12-20T09:00:00Z',
				materialValue,
			},
		}),
		Projects: () => ({
			projects: {
				projects: [
					{
						id: 'p1',
						name: 'Lime Court',
						number: null,
						customer: null,
						note: null,
						status: 'running',
						revision: 1,
						lastWithdrawalAt: null,
						materialValue: canSeePrices
							? { value: null, incomplete: true }
							: null,
					},
				],
				hasMore: false,
				lastUsed: null,
			},
		}),
		ProjectMaterial: () => ({
			projectMaterial: {
				material: [
					{
						product: {
							id: 'c',
							name: 'Cable',
							baseUnit: 'm',
							tracking: 'none',
						},
						gone: false,
						quantity: '20',
						averagePrice: materialValue && '0.72',
						value: materialValue && '14.40',
						valueIncomplete: materialValue && false,
						lastWithdrawal: {
							at: '2026-12-20T09:00:00Z',
							user: { id: 'u1', name: 'Kim' },
						},
					},
					{
						product: {
							id: 'k',
							name: 'Clamp',
							baseUnit: 'pcs',
							tracking: 'none',
						},
						gone: false,
						quantity: '3',
						averagePrice: null,
						value: null,
						valueIncomplete: materialValue && true,
						lastWithdrawal: {
							at: '2026-12-20T09:00:00Z',
							user: { id: 'u1', name: 'Kim' },
						},
					},
				],
				hasMore: false,
				elsewhere: false,
			},
		}),
	};
});
afterEach(() => {
	wrapper.unmount();
	document.body.innerHTML = '';
});

const tab = () =>
	wrapper.findAll('nav a').some((a) => tidy(a.text()) === t('valuation.tab'));

describe('the stock value', () => {
	it('is a page of managers with the module', async () => {
		await open('/s/s1/value');
		expect(tab()).toBe(true);
		expect(text('value-total')).toContain('86.40');
		expect(text('value-articles')).toBe('2');
		expect(text('value-categories')).toContain(t('valuation.noCategory'));
	});
	it.each([
		['a member', 'member', ['valuation']],
		['the module off', 'manager', []],
	])('with %s there is no page and no request', async (_, r, m) => {
		role = r;
		modules = m;
		await open('/s/s1/value');
		expect(tab()).toBe(false);
		expect(has('value-off')).toBe(true);
		expect(has('value-csv')).toBe(false);
		expect(sent('StockValue')).toEqual([]);
	});

	it('filters the page and both files alike', async () => {
		await open('/s/s1/value');
		expect(sent('StockValue').at(-1)).toMatchObject({
			day: null,
			locationId: null,
			category: null,
			unpriced: false,
		});
		await set('value-location', 'h1');
		// The articles without a category are a choice of their own.
		await set('value-category', '=');
		wrapper
			.findComponent(DatePicker as Component)
			.vm.$emit('update:modelValue', '2026-12-01');
		await flushPromises();
		await click('value-unpriced');
		expect(sent('StockValue').at(-1)).toMatchObject({
			day: '2026-12-01',
			locationId: 'h1',
			category: '',
			unpriced: true,
		});
		for (const type of ['csv', 'pdf']) {
			const url = new URL(
				get(`value-${type}`).attributes('href')!,
				'http://x'
			);
			expect(url.pathname).toBe(`/api/v1/spaces/s1/value.${type}`);
			expect(Object.fromEntries(url.searchParams)).toMatchObject({
				day: '2026-12-01',
				locationId: 'h1',
				category: '',
				unpriced: 'true',
			});
		}
		// Today is no fixed day: it goes on after midnight.
		wrapper
			.findComponent(DatePicker as Component)
			.vm.$emit('update:modelValue', '2026-12-31');
		await flushPromises();
		expect(sent('StockValue').at(-1)).toMatchObject({ day: null });
	});

	it('keeps a category that the chosen location has nothing of', async () => {
		await open('/s/s1/value');
		await set('value-category', '=Wires');
		await set('value-location', 'h1');
		const select = get('value-category').element as HTMLSelectElement;
		expect(select.value).toBe('=Wires');
		expect(select.options).toHaveLength(3);
	});

	it('offers the same when it is opened again from the cache', async () => {
		// The day of the space, not the one of the browser.
		today = '2026-02-03';
		const client = newClient();
		for (let i = 0; i < 2; i++) {
			await open('/s/s1/value', client);
			const { options } = get('value-category')
				.element as HTMLSelectElement;
			expect([...options].map((o) => tidy(o.text))).toEqual([
				t('valuation.allCategories'),
				t('valuation.noCategory'),
				'Wires',
			]);
			expect(
				wrapper.findComponent(DatePicker as Component).props()
			).toMatchObject({ modelValue: today, max: today });
			if (!i) wrapper.unmount();
		}
	});

	it('keeps what was chosen when the answer fails', async () => {
		await open('/s/s1/value');
		await set('value-category', '=Wires');
		valueFails = true;
		await set('value-location', 'h1');
		expect(has('value-total')).toBe(false);
		const { value, selectedOptions } = get('value-category')
			.element as HTMLSelectElement;
		expect(value).toBe('=Wires');
		expect(tidy(selectedOptions[0]!.text)).toBe('Wires');
		const field = wrapper.findComponent(DatePicker as Component);
		expect(field.props()).toMatchObject({
			modelValue: '2026-12-31',
			max: '2026-12-31',
		});
	});

	it('shows which have no price, and all again', async () => {
		await open('/s/s1/value');
		expect(text('value-lines')).toContain('Cable');
		await click('value-unpriced');
		expect(text('value-lines')).not.toContain('Cable');
		expect(text('value-lines')).toContain('Clamp');
		// No price is no price of 0.
		expect(text('value-lines')).not.toContain('0.00');
		await click('value-all');
		expect(text('value-lines')).toContain('Cable');
	});

	it('loads more', async () => {
		hasMore = true;
		await open('/s/s1/value');
		hasMore = false;
		await click('value-more');
		expect(sent('StockValue').at(-1)).toMatchObject({ skip: 50 });
		expect(has('value-more')).toBe(false);
	});
});

describe('the price of a product', () => {
	async function openClamp() {
		await open('/s/s1/value');
		await all('value-product')[1]!.trigger('click');
		await flushPromises();
	}
	it('starts with one for what is there', async () => {
		await openClamp();
		await set('price', '2,x');
		await save();
		expect(sent('SetStartingPrice')).toEqual([]);
		expect(text('price-form')).toContain(t('suppliers.priceInvalid'));
		await set('price', '2,40');
		await save();
		expect(sent('SetStartingPrice')).toEqual([
			{ spaceId: 's1', productId: 'k', price: '2.40' },
		]);
		await vi.waitFor(() => {
			expect(has('price-form')).toBe(false);
			expect(text('average-price')).toContain('2.40');
			expect(text('price-steps')).toContain(t('valuation.kinds.start'));
		});
	});
	it('is corrected with a reason, against the one that was seen', async () => {
		prices.averagePrice = '0.72';
		await openClamp();
		expect(has('price-form')).toBe(false);
		await click('price-correct');
		await set('price', '0.80');
		await save();
		expect(sent('CorrectPrice')).toEqual([]);
		expect(text('price-form')).toContain(t('valuation.reasonMissing'));
		await set('price-note', ' Typing error ');
		state.errors = [{ code: 'CONFLICT', reason: 'PRICE_CHANGED' }];
		prices.averagePrice = '0.75';
		await save();
		expect(text('price-error')).toBe(t('errors.reasons.PRICE_CHANGED'));
		// What was typed stays, and goes against the new average.
		await save();
		expect(sent('CorrectPrice')).toEqual(
			['0.72', '0.75'].map((averagePrice) => ({
				spaceId: 's1',
				productId: 'k',
				price: '0.80',
				averagePrice,
				note: 'Typing error',
			}))
		);
	});
	it.each([
		['merged', 'Cable', t('valuation.goneMerged', { name: 'Cable' })],
		['merged', undefined, t('valuation.goneMergedUnseen')],
		['deleted', undefined, t('valuation.goneDeleted')],
	])('is not set any more once it is %s', async (gone, keptName, says) => {
		// With a price to correct, and with stock to give a first one.
		for (const averagePrice of ['3', null]) {
			prices = { averagePrice, stock: '5', steps: [], gone, keptName };
			await openClamp();
			expect(text('price-gone')).toBe(says);
			expect(has('price-correct')).toBe(false);
			expect(has('price-form')).toBe(false);
			expect(has('price-none')).toBe(false);
			// The figures went to the other one.
			expect(has('average-price')).toBe(gone === 'deleted');
			wrapper.unmount();
			document.body.innerHTML = '';
		}
		await open('/s/s1');
	});
	it('needs something in stock', async () => {
		prices.stock = '0';
		await openClamp();
		expect(has('price-form')).toBe(false);
		expect(text('price-none')).toBe(t('valuation.noPrice'));
	});
	it('lists what led to it', async () => {
		prices = {
			averagePrice: '0.72',
			stock: '100',
			steps: [
				step('consume', { quantity: '-20', stock: '100' }),
				step('receive', {
					quantity: '60',
					price: '0.74',
					order: { id: 'o1', number: 'B-2026-030' },
				}),
			],
		};
		await openClamp();
		const steps = text('price-steps');
		expect(steps).toContain(
			t('valuation.receipt', { number: 'B-2026-030' })
		);
		expect(steps).toContain('+60');
		expect(steps).toContain('0.74');
		expect(steps).toContain(t('history.types.consume'));
	});
});

describe('receiving with a price', () => {
	async function submit() {
		get('product-name').element.closest('form')!.requestSubmit();
		await flushPromises();
	}
	it.each([
		['the module off', true, ['projects']],
		['no right to prices', false, ['valuation']],
	])('has no field with %s', async (_, see, m) => {
		canSeePrices = see;
		modules = m;
		await open('/s/s1');
		await click('book-receive');
		await vi.waitFor(() => get('receive-new'));
		await click('receive-new');
		expect(has('quantity')).toBe(true);
		expect(has('price')).toBe(false);
	});
	it('sends it per base unit, and nothing without one', async () => {
		await open('/s/s1');
		await click('book-receive');
		await vi.waitFor(() => get('receive-new'));
		await click('receive-new');
		await set('product-name', 'Tape');
		await set('location', 'h1');
		await set('quantity', '3');
		await submit();
		expect(sent('Book').at(-1)!.input).not.toHaveProperty('unitPrice');
		wrapper.unmount();
		document.body.innerHTML = '';
		await open('/s/s1');
		await click('book-receive');
		await click('receive-new');
		await set('product-name', 'Tape');
		await set('location', 'h1');
		await set('quantity', '3');
		await set('price', '1.234,50');
		state.calls.length = 0;
		await submit();
		expect(sent('Book')).toEqual([]);
		await set('price', '2,40');
		await submit();
		expect(sent('Book').at(-1)!.input).toMatchObject({
			unitPrice: '2.40',
			quantity: '3',
		});
	});
});

describe('the value of a project', () => {
	it('says what is left out instead of 0', async () => {
		await open('/s/s1/projects/p1');
		expect(text('project-value')).toContain('14.40');
		expect(text('project-value')).toContain(t('valuation.incompleteText'));
		const material = text('project-material');
		expect(material).toContain(t('valuation.averagePrice'));
		expect(material).toContain('–');
		expect(material).toContain(t('valuation.without'));
		expect(material).not.toContain(t('valuation.incomplete'));
		expect(material).not.toContain('0.00');
	});
	it('is not there for the others', async () => {
		materialValue = null;
		canSeePrices = false;
		await open('/s/s1/projects/p1');
		expect(has('project-value')).toBe(false);
		expect(text('project-material')).not.toContain(
			t('valuation.averagePrice')
		);
		expect(text('project-material')).not.toContain('€');
	});
	it('is a column of the list for those who see prices', async () => {
		const heads = () => wrapper.findAll('th').map((h) => tidy(h.text()));
		await open('/s/s1/projects');
		expect(heads()).toContain(t('projects.material'));
		expect(wrapper.text()).toContain(t('valuation.without'));
		wrapper.unmount();
		canSeePrices = false;
		await open('/s/s1/projects');
		expect(heads()).toContain(t('projects.customer'));
		expect(heads()).not.toContain(t('projects.material'));
	});
});
