import { flushPromises, mount } from '@vue/test-utils';
import { VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { i18n } from '../../i18n';
import { operationName } from '../../lib/testGql';
import ShoppingList from './ShoppingList.vue';

type Vars = Record<string, unknown>;
const state = vi.hoisted(() => ({
	ops: [] as { name: string; vars: Record<string, unknown> }[],
	low: [] as unknown[],
	rows: [] as unknown[],
	setting: { defaultLocationId: null as string | null },
	fails: false,
}));
vi.mock('../../lib/graphql', () => ({
	gql: vi.fn((document: TypedDocumentNode, vars: Vars) => {
		const name = operationName(document);
		state.ops.push({ name, vars });
		if (state.fails && name === 'AddShoppingItem')
			return Promise.reject(
				Object.assign(new Error('x'), { code: 'VALIDATION' })
			);
		return Promise.resolve({
			shoppingList: state.rows,
			lowStock: state.low,
			productSetting: state.setting,
			products: [],
		});
	}),
}));

const pack = { id: 'u1', name: 'Packung', factor: '12' };
const switches = {
	product: { id: 'p1', name: 'Switch', baseUnit: 'Stück' },
	onHand: '8',
	minQuantity: '30',
	suggestedQuantity: '2',
	suggestedUnit: pack,
	location: { id: 'l1', name: 'Shelf 2' },
};
const cable = {
	product: { id: 'p2', name: '=Cable', baseUnit: 'm' },
	onHand: '120.5',
	minQuantity: '200',
	suggestedQuantity: '79.5',
	suggestedUnit: null,
	location: null,
};
/// The automatic line of the switches, as the server writes it.
const line = {
	id: 'i1',
	name: 'Switch',
	quantity: '24',
	source: 'minStock',
	onHand: '8',
	minQuantity: '30',
	checkedAt: null,
	revision: 3,
	product: {
		id: 'p1',
		name: 'Switch',
		baseUnit: 'Stück',
		units: [pack],
	},
};
const locations = [
	{
		id: 'l1',
		name: 'Shelf 2',
		parent: null,
		path: [],
		movable: false,
		type: 'shelf',
		revision: 1,
	},
];

async function open(props: Record<string, unknown> = {}) {
	const wrapper = mount(ShoppingList, {
		props: {
			spaceId: 's1',
			spaceName: 'North & Co',
			role: 'member',
			units: true,
			minStock: true,
			locations,
			...props,
		},
		global: {
			plugins: [VueQueryPlugin, i18n],
			stubs: {
				RouterLink: {
					props: ['to'],
					template: '<a :data-to="JSON.stringify(to)"><slot /></a>',
				},
			},
		},
	});
	await flushPromises();
	return wrapper;
}
type List = Awaited<ReturnType<typeof open>>;
const all = (w: List, id: string) => w.findAll(`[data-testid="${id}"]`);
const get = (w: List, id: string) => w.get(`[data-testid="${id}"]`);
const tidy = (text: string) => text.replace(/\s+/g, ' ');
const calls = (name: string) => state.ops.filter((o) => o.name === name);

beforeEach(() => {
	state.ops.length = 0;
	state.low = [switches, cable];
	state.rows = [line];
	state.setting = { defaultLocationId: null };
	state.fails = false;
});
afterEach(() => {
	i18n.global.locale.value = 'en';
	vi.restoreAllMocks();
});

it('automatic lines carry a badge and their reason', async () => {
	i18n.global.locale.value = 'de';
	state.rows = [
		{
			...line,
			onHand: '2',
			minQuantity: '4',
			product: { id: 'm', name: 'Milch', baseUnit: 'Liter' },
		},
		{
			...line,
			id: 'i2',
			onHand: '0',
			minQuantity: '500',
			product: { id: 'k', name: 'Kaffee', baseUnit: 'g' },
		},
		{ ...line, id: 'i3', source: 'almostEmpty', minQuantity: null },
		{ ...line, id: 'i4', source: 'manual' },
	];
	const texts = all(await open(), 'shopping-item').map((i) => tidy(i.text()));
	expect(texts[0]).toContain('2 Liter da, mindestens 4');
	expect(texts[1]).toContain('Leer, mindestens 500 g');
	expect(texts[2]).toContain('Als fast leer markiert');
	for (const text of texts.slice(0, 3)) expect(text).toContain('automatisch');
	expect(texts[3]).not.toContain('automatisch');
	expect(texts[3]).not.toContain('mindestens');
});

it('the box explains both ways; only managers get the link', async () => {
	const box = get(await open(), 'auto-box');
	expect(box.text()).toContain(i18n.global.t('shopping.autoMin'));
	expect(box.text()).toContain(i18n.global.t('shopping.autoEmpty'));
	expect(box.find('[data-testid="auto-settings"]').exists()).toBe(false);
	const manager = await open({ role: 'manager' });
	expect(get(manager, 'auto-settings').attributes('data-to')).toContain(
		'space-settings'
	);
});

it('without the module nothing new shows and nothing is asked', async () => {
	state.rows = [{ ...line, source: 'manual' }];
	const w = await open({ minStock: false, units: false });
	expect(all(w, 'reorder')).toHaveLength(0);
	expect(all(w, 'auto-box')).toHaveLength(0);
	await get(w, 'check-off').trigger('click');
	await flushPromises();
	expect(all(w, 'check-unit')).toHaveLength(0);
	expect(new Set(state.ops.map((o) => o.name))).toEqual(
		new Set(['ShoppingList'])
	);
});

it('nothing below the minimum: no table', async () => {
	state.low = [];
	expect(all(await open(), 'reorder')).toHaveLength(0);
});

it('the table shows stock, amount and what is on the list already', async () => {
	const w = await open();
	expect(get(w, 'reorder').text()).toContain('2 items are below');
	const [first, second] = get(w, 'reorder').findAll('tbody tr');
	expect(tidy(first!.text())).toContain('8 of at least 30 Stück');
	expect(first!.text()).toContain('Shelf 2');
	expect(first!.text()).toContain('Already on the shopping list: 24 Stück');
	expect(second!.text()).not.toContain('Already');
	expect(
		all(w, 'reorder-amount').map(
			(i) => (i.element as HTMLInputElement).value
		)
	).toEqual(['2', '79.5']);
	// Only the one that is missing would be added.
	expect(get(w, 'reorder-add').text()).toBe('Add 1 to the shopping list');
});

it('without the module units the amount is in the base unit', async () => {
	const w = await open({ units: false });
	expect(
		(all(w, 'reorder-amount')[0]!.element as HTMLInputElement).value
	).toBe('24');
});

it('adds the ticked products in base units; a changed line is updated', async () => {
	const w = await open();
	await all(w, 'reorder-amount')[0]!.setValue('3');
	expect(get(w, 'reorder-add').text()).toBe('Add 2 to the shopping list');
	await get(w, 'reorder-add').trigger('click');
	await flushPromises();
	expect(calls('UpdateShoppingItem')[0]!.vars).toEqual({
		id: 'i1',
		input: { quantity: '36', revision: 3 },
	});
	expect(calls('AddShoppingItem')).toHaveLength(1);
	expect(calls('AddShoppingItem')[0]!.vars.input).toMatchObject({
		spaceId: 's1',
		productId: 'p2',
		quantity: '79.5',
	});
});

it('an unticked product is left out, an invalid amount blocks', async () => {
	const w = await open();
	await all(w, 'reorder-amount')[1]!.setValue('1,2345');
	expect(get(w, 'reorder-add').attributes('disabled')).toBeDefined();
	expect(get(w, 'reorder-csv').attributes('disabled')).toBeDefined();
	expect(w.text()).toContain(i18n.global.t('stock.quantityInvalid'));
	await all(w, 'reorder-tick')[1]!.trigger('click');
	await flushPromises();
	expect(get(w, 'reorder-csv').attributes('disabled')).toBeUndefined();
	expect(get(w, 'reorder-add').attributes('disabled')).toBeDefined();
});

it('a refused line shows the error', async () => {
	state.fails = true;
	const w = await open();
	await get(w, 'reorder-add').trigger('click');
	await flushPromises();
	expect(get(w, 'reorder').text()).toContain(
		i18n.global.t('errors.VALIDATION')
	);
});

it('exports the ticked rows as CSV like the server does', async () => {
	i18n.global.locale.value = 'de';
	const links: HTMLAnchorElement[] = [];
	vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
		this: HTMLAnchorElement
	) {
		links.push(this);
	});
	const w = await open();
	await get(w, 'reorder-csv').trigger('click');
	expect(links[0]!.download).toMatch(
		/^North-Co-Bestellvorschlag-\d{4}-\d\d-\d\d\.csv$/
	);
	expect(
		decodeURIComponent(links[0]!.href.split(',').slice(1).join(','))
	).toBe(
		'\uFEFFArtikel;Ort;Bestand;Mindestbestand;Einheit;Bestellen;Bestelleinheit\r\n' +
			'Switch;Shelf 2;8;30;Stück;2;Packung\r\n' +
			"'=Cable;;120,5;200;m;79,5;m\r\n"
	);
});

it('a viewer reads and exports, but cannot tick, edit or add', async () => {
	const w = await open({ role: 'viewer' });
	expect(get(w, 'reorder').text()).toContain('2 Packung');
	for (const id of ['reorder-tick', 'reorder-amount', 'reorder-add'])
		expect(all(w, id)).toHaveLength(0);
	expect(get(w, 'reorder-csv').attributes('disabled')).toBeUndefined();
});

it('checking off takes the default location and a unit', async () => {
	state.setting = { defaultLocationId: 'l1' };
	const w = await open();
	await get(w, 'check-off').trigger('click');
	await flushPromises();
	expect((get(w, 'check-location').element as HTMLSelectElement).value).toBe(
		'l1'
	);
	// The untouched amount follows the unit: 24 pieces are 2 packs.
	await get(w, 'check-unit').setValue('u1');
	const quantity = get(w, 'check-quantity').element as HTMLInputElement;
	expect(quantity.value).toBe('2');
	expect(get(w, 'check-form').text()).toContain('2 Packungen make 24 Stück.');
	await get(w, 'check-form').trigger('submit');
	await flushPromises();
	expect(calls('CheckShoppingItem')[0]!.vars.input).toMatchObject({
		id: 'i1',
		receive: {
			locationId: 'l1',
			quantity: '2',
			unitId: 'u1',
			unitFactor: '12',
		},
	});
});

it('a typed amount stays when the unit changes', async () => {
	const w = await open();
	await get(w, 'check-off').trigger('click');
	await get(w, 'check-quantity').setValue('5');
	await get(w, 'check-unit').setValue('u1');
	expect((get(w, 'check-quantity').element as HTMLInputElement).value).toBe(
		'5'
	);
});
