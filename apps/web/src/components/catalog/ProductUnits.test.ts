import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import type { Component } from 'vue';
import { NumberInput } from '@wirecore/wirelayer-vue';
import { VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { beforeEach, expect, it, vi } from 'vitest';
import { i18n } from '../../i18n';
import { operationName } from '../../lib/testGql';
import ProductEditor from './ProductEditor.vue';
import ProductSetting from './ProductSetting.vue';

type Vars = Record<string, unknown>;
const state = vi.hoisted(() => ({
	ops: [] as { name: string; vars: Record<string, unknown> }[],
	/// Errors by operation, each thrown once.
	fail: new Map<string, object>(),
	setting: {},
	confirmed: true,
}));
vi.mock('@wirecore/wirelayer-vue', async (importOriginal) => ({
	...(await importOriginal<typeof import('@wirecore/wirelayer-vue')>()),
	confirm: vi.fn(() => Promise.resolve(state.confirmed)),
}));

const pack = { id: 'u1', name: 'Packung', factor: '12', codes: ['222'] };
const box = { id: 'u2', name: 'Karton', factor: '120', codes: [] as string[] };
const product = {
	id: 'p',
	name: 'Switch',
	baseUnit: 'Stück',
	codes: ['111', '222'],
	units: [pack, box],
	revision: 1,
};
vi.mock('../../lib/graphql', () => ({
	gql: vi.fn((document: TypedDocumentNode, vars: Vars) => {
		const name = operationName(document);
		if (name === 'CustomFields')
			return Promise.resolve({ customFields: [] });
		state.ops.push({ name, vars });
		const failure = state.fail.get(name);
		if (state.fail.delete(name))
			return Promise.reject(Object.assign(new Error('x'), failure));
		const added = { id: 'u3', name: 'Palette', factor: '1200', codes: [] };
		return Promise.resolve({
			productSetting: state.setting,
			setProductSetting: { ...state.setting, revision: 9 },
			updateProduct: { ...product, revision: 2 },
			addProductUnit: { ...product, units: [pack, box, added] },
			addProductCode: product,
			removeProductUnit: { ...product, units: [box], codes: ['111'] },
		});
	}),
}));

const location = {
	id: 'l1',
	name: 'Shelf 2',
	parent: null,
	path: [{ id: 'l0', name: 'Hall' }],
	movable: false,
	type: 'shelf',
	revision: 1,
};
async function open(
	modules: string[],
	canEdit = true,
	props: Record<string, unknown> = {},
	attachTo?: HTMLElement
) {
	const wrapper = mount(ProductEditor, {
		props: {
			spaceId: 's',
			product,
			canEdit,
			spaceName: 'North',
			modules,
			locations: [location],
			...props,
		},
		global: { plugins: [VueQueryPlugin, i18n] },
		attachTo,
	});
	await flushPromises();
	return wrapper;
}
type Editor = Awaited<ReturnType<typeof open>>;
const get = (w: Editor, id: string) => w.get(`[data-testid="${id}"]`);
const has = (w: Editor, id: string) => w.find(`[data-testid="${id}"]`).exists();
const value = (w: Editor, id: string) =>
	(get(w, id).element as HTMLInputElement).value;
const last = (name: string) =>
	state.ops.filter((o) => o.name === name).at(-1)?.vars;
const rows = (w: Editor) =>
	get(w, 'product-units')
		.findAll('tbody tr')
		.map((tr) => tr.findAll('td').map((td) => td.text()));
async function save(w: Editor) {
	await w.get('form').trigger('submit');
	await flushPromises();
}

beforeEach(() => {
	state.ops.length = 0;
	state.fail.clear();
	state.confirmed = true;
	state.setting = {
		productId: 'p',
		minQuantity: '30',
		reorderQuantity: '2',
		reorderUnitId: 'u1',
		defaultLocationId: 'l1',
		revision: 4,
	};
});

it('without the modules the editor shows neither section and asks nothing', async () => {
	const w = await open([]);
	expect(has(w, 'product-units')).toBe(false);
	expect(has(w, 'product-setting')).toBe(false);
	expect(has(w, 'code-unit')).toBe(false);
	expect(state.ops).toEqual([]);
	await save(w);
	expect(state.ops.map((o) => o.name)).toEqual(['UpdateProduct']);
	expect(w.emitted('done')).toHaveLength(1);
});

it('lists the units with what they hold and their codes', async () => {
	const w = await open(['units']);
	expect(rows(w).map((r) => r.slice(0, 3))).toEqual([
		['Stück', 'Base unit', '111'],
		['Packung', '12 Stück', '222'],
		['Karton', '10 Packungen, 120 Stück', ''],
	]);
});

it('a product without units shows only the base unit and no unit select', async () => {
	const w = await open(['units'], true, {
		product: { ...product, units: [], codes: ['111'] },
	});
	expect(rows(w)).toEqual([['Stück', 'Base unit', '111']]);
	expect(has(w, 'unit-inner')).toBe(false);
	expect(has(w, 'code-unit')).toBe(false);
});

it('adds a unit as a multiple of another one, with its code', async () => {
	const w = await open(['units']);
	await get(w, 'unit-name').setValue(' Palette ');
	await get(w, 'unit-contains').setValue('10');
	await get(w, 'unit-inner').setValue('u2');
	expect(get(w, 'unit-sum').text()).toContain('1,200 Stück');
	await get(w, 'unit-code').setValue('333');
	await get(w, 'unit-code').trigger('keydown', { key: 'Enter' });
	await flushPromises();
	expect(last('AddProductUnit')).toMatchObject({
		spaceId: 's',
		productId: 'p',
		input: { name: 'Palette', factor: '1200', code: '333' },
	});
	expect(last('AddProductCode')).toBeUndefined();
	expect(rows(w).map((r) => r[0])).toContain('Palette');
	expect(value(w, 'unit-name')).toBe('');
});

it('a code the product already has moves to the new unit', async () => {
	const w = await open(['units']);
	await get(w, 'unit-name').setValue('Palette');
	await get(w, 'unit-contains').setValue('1200');
	await get(w, 'unit-code').setValue('111');
	await get(w, 'unit-add').trigger('click');
	await flushPromises();
	expect(last('AddProductUnit')!.input).not.toHaveProperty('code');
	expect(last('AddProductCode')).toMatchObject({ code: '111', unitId: 'u3' });
});

it('a code that does not move: the unit is added, and it says so', async () => {
	const w = await open(['units']);
	state.fail.set('AddProductCode', { code: 'VALIDATION' });
	await get(w, 'unit-name').setValue('Palette');
	await get(w, 'unit-contains').setValue('1200');
	await get(w, 'unit-code').setValue('111');
	await get(w, 'unit-add').trigger('click');
	await flushPromises();
	expect(rows(w).map((r) => r[0])).toContain('Palette');
	expect(w.text()).toContain('Palette was added, but the code 111');
	expect(w.text()).not.toContain(i18n.global.t('catalog.unitRefused'));
	expect(value(w, 'unit-name')).toBe('');
});

it('refuses a unit without a name or amount, and says why the server did', async () => {
	const w = await open(['units']);
	await get(w, 'unit-name').setValue('Palette');
	await get(w, 'unit-contains').setValue('0');
	await get(w, 'unit-add').trigger('click');
	expect(w.text()).toContain(i18n.global.t('catalog.unitInvalid'));
	expect(last('AddProductUnit')).toBeUndefined();
	state.fail.set('AddProductUnit', { code: 'VALIDATION' });
	await get(w, 'unit-contains').setValue('5');
	await get(w, 'unit-add').trigger('click');
	await flushPromises();
	expect(w.text()).toContain(i18n.global.t('catalog.unitRefused'));
	expect(value(w, 'unit-name')).toBe('Palette');
});

it('removes a unit after a confirmation', async () => {
	const w = await open(['units'], true, {}, document.body);
	const button = () => w.get('button[aria-label="Remove Packung"]');
	state.confirmed = false;
	await button().trigger('click');
	await flushPromises();
	expect(last('RemoveProductUnit')).toBeUndefined();
	state.confirmed = true;
	(button().element as HTMLElement).focus();
	await button().trigger('click');
	await flushPromises();
	expect(last('RemoveProductUnit')).toMatchObject({ unitId: 'u1' });
	expect(rows(w).map((r) => r[0])).toEqual(['Stück', 'Karton']);
	// The focused button is gone; the next field takes over.
	expect(document.activeElement).toBe(get(w, 'unit-name').element);
	w.unmount();
});

it('a new code can stand for a unit', async () => {
	const w = await open(['units']);
	await get(w, 'code-unit').setValue('u2');
	await get(w, 'new-code').setValue('444');
	await get(w, 'add-code').trigger('click');
	await flushPromises();
	expect(last('AddProductCode')).toMatchObject({ code: '444', unitId: 'u2' });
});

it('members and viewers read the units and values', async () => {
	const w = await open(['units', 'minStock'], false);
	expect(rows(w)).toHaveLength(3);
	expect(has(w, 'unit-add')).toBe(false);
	expect(w.find('button[aria-label="Remove Packung"]').exists()).toBe(false);
	expect(value(w, 'min-quantity')).toBe('30');
	for (const id of [
		'min-quantity',
		'reorder-quantity',
		'reorder-unit',
		'default-location',
	])
		expect(get(w, id).attributes('disabled')).toBeDefined();
});

it('shows the values of the space and saves only a change', async () => {
	const w = await open(['units', 'minStock']);
	const section = get(w, 'product-setting');
	expect(section.text()).toContain('In North');
	expect(section.text()).toContain('Equals 24 Stück.');
	expect(section.text()).toContain('Hall / Shelf 2');
	await save(w);
	expect(last('SetProductSetting')).toBeUndefined();

	const w2 = await open(['units', 'minStock']);
	await get(w2, 'reorder-unit').setValue('u2');
	expect(get(w2, 'product-setting').text()).toContain('Equals 240 Stück.');
	await get(w2, 'default-location').setValue('');
	await save(w2);
	expect(last('SetProductSetting')).toMatchObject({
		spaceId: 's',
		productId: 'p',
		input: {
			minQuantity: '30',
			reorderQuantity: '2',
			reorderUnitId: 'u2',
			defaultLocationId: null,
			revision: 4,
		},
	});
	expect(w2.emitted('done')).toHaveLength(1);
});

it('without the module units the reorder unit stays and cannot be chosen', async () => {
	const w = await open(['minStock']);
	expect(has(w, 'reorder-unit')).toBe(false);
	expect(get(w, 'product-setting').text()).toContain('Packung');
	await get(w, 'default-location').setValue('');
	await save(w);
	expect(last('SetProductSetting')!.input).toMatchObject({
		reorderQuantity: '2',
		reorderUnitId: 'u1',
	});
});

it('a conflict of the values shows the current ones; the next save uses them', async () => {
	state.fail.set('SetProductSetting', {
		code: 'CONFLICT',
		current: { ...state.setting, minQuantity: '50', revision: 5 },
	});
	const w = await open(['units', 'minStock']);
	await get(w, 'default-location').setValue('');
	await save(w);
	expect(w.text()).toContain(i18n.global.t('catalog.conflictTitle'));
	expect(w.emitted('done')).toBeUndefined();
	expect(value(w, 'min-quantity')).toBe('50');
	expect(value(w, 'default-location')).toBe('l1');
	await get(w, 'default-location').setValue('');
	await save(w);
	// The product was saved the first time already.
	expect(last('UpdateProduct')!.input).toMatchObject({ revision: 2 });
	expect(last('SetProductSetting')!.input).toMatchObject({
		minQuantity: '50',
		defaultLocationId: null,
		revision: 5,
	});
	expect(w.emitted('done')).toHaveLength(1);
});

it('removing the reorder unit loads the converted amount', async () => {
	const w = await open(['units', 'minStock']);
	state.setting = {
		...state.setting,
		reorderQuantity: '24',
		reorderUnitId: null,
		revision: 5,
	};
	await w.get('button[aria-label="Remove Packung"]').trigger('click');
	await flushPromises();
	expect(value(w, 'reorder-quantity')).toBe('24');
	expect(value(w, 'reorder-unit')).toBe('');
});

it('removing the reorder unit keeps unsaved values and saves on the new revision', async () => {
	const w = await open(['units', 'minStock']);
	(
		w
			.getComponent(ProductSetting)
			.findAllComponents(NumberInput as Component)[0] as VueWrapper
	).vm.$emit('update:modelValue', 50);
	// Someone else changed the location; nothing was typed there.
	state.setting = {
		...state.setting,
		reorderQuantity: '24',
		reorderUnitId: null,
		defaultLocationId: null,
		revision: 6,
	};
	await w.get('button[aria-label="Remove Packung"]').trigger('click');
	await flushPromises();
	expect(value(w, 'min-quantity')).toBe('50');
	expect(value(w, 'reorder-quantity')).toBe('24');
	expect(value(w, 'default-location')).toBe('');
	await save(w);
	expect(last('SetProductSetting')!.input).toEqual({
		minQuantity: '50',
		reorderQuantity: '24',
		reorderUnitId: null,
		defaultLocationId: null,
		revision: 6,
	});
});

it('an unsaved reorder amount in a removed unit becomes base units', async () => {
	state.setting = { ...state.setting, reorderUnitId: 'u2' };
	const w = await open(['units', 'minStock']);
	await get(w, 'reorder-unit').setValue('u1');
	await w.get('button[aria-label="Remove Packung"]').trigger('click');
	await flushPromises();
	expect(value(w, 'reorder-quantity')).toBe('24');
	expect(value(w, 'reorder-unit')).toBe('');
});
