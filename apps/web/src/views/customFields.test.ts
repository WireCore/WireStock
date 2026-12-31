import {
	DOMWrapper,
	flushPromises,
	mount,
	type VueWrapper,
} from '@vue/test-utils';
import { computed, h, provide, type Component } from 'vue';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { createPinia } from 'pinia';
import { createMemoryHistory, createRouter, RouterView } from 'vue-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	choose as chooseWay,
	confirm,
	DatePicker,
	FileUpload,
	NumberInput,
	Switch,
} from '@wirecore/wirelayer-vue';
import { i18n } from '../i18n';
import type { CustomField } from '../lib/customFields';
import { operationName } from '../lib/testGql';
import CatalogView from './CatalogView.vue';
import FieldsView from './FieldsView.vue';
import SettingsView from './SettingsView.vue';
import ImportTab from './space/ImportTab.vue';
import { spaceKey } from './space/context';

type Vars = Record<string, unknown>;
type State = {
	calls: { name: string; vars: Vars }[];
	answers: Record<string, (vars: Vars) => unknown>;
	/// Refuse the operation once with this.
	errors: Map<string, object>;
	confirmed: boolean;
};
const state = vi.hoisted((): State => ({
	calls: [],
	answers: {},
	errors: new Map(),
	confirmed: true,
}));
vi.mock('@wirecore/wirelayer-vue', async (importOriginal) => ({
	...(await importOriginal<object>()),
	toast: vi.fn(),
	confirm: vi.fn(() => Promise.resolve(state.confirmed)),
	choose: vi.fn(() => Promise.resolve('confirm')),
}));
vi.mock('../lib/importDraft', () => ({
	loadDraft: () => Promise.resolve(undefined),
	saveDraft: () => Promise.resolve(),
	dropDraft: () => Promise.resolve(),
}));
vi.mock('../lib/graphql', () => ({
	gql: vi.fn((document: TypedDocumentNode, vars: Vars = {}) => {
		const name = operationName(document);
		state.calls.push({ name, vars });
		const failure = state.errors.get(name);
		if (failure) {
			state.errors.delete(name);
			return Promise.reject(Object.assign(new Error('x'), failure));
		}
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
const texts = (id: string) => all(id).map((e) => tidy(e.text()));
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
const valueOf = (id: string) => (get(id).element as HTMLInputElement).value;
const labels = (id: string) =>
	get(id)
		.findAll('option')
		.map((o) => o.text());

const field = (
	id: string,
	name: string,
	type: CustomField['type'],
	more: Partial<CustomField> = {}
): CustomField => ({
	id,
	name,
	type,
	choices: [],
	categories: [],
	required: false,
	revision: 1,
	...more,
});
let fields: CustomField[];
let products: object[];
let role: string;
let wrapper: VueWrapper;
const newClient = () =>
	new QueryClient({ defaultOptions: { queries: { retry: false } } });

async function open(path: string, client = newClient()) {
	const inSpace = (view: Component) => ({
		setup() {
			provide(spaceKey, {
				id: 's1',
				name: computed(() => 'Shop'),
				role: computed(() => role),
				manager: computed(() => role === 'manager'),
				modules: computed(() => []),
				prices: computed(() => false),
				locations: computed(() => []),
				projects: computed(() => false),
				book: () => {},
				issue: () => {},
				giveBack: () => {},
				printLabels: () => {},
			});
			return () => h(view);
		},
	});
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [
			{
				path: '/spaces/:id/fields',
				name: 'space-fields',
				component: FieldsView,
			},
			{ path: '/catalog', component: inSpace(CatalogView) },
			{ path: '/import', component: inSpace(ImportTab) },
			{ path: '/settings', component: SettingsView },
			{ path: '/:id?', name: 'space', component: { template: 'x' } },
		],
	});
	await router.push(path);
	wrapper = mount(RouterView, {
		attachTo: document.body,
		global: {
			plugins: [
				createPinia(),
				router,
				i18n,
				[VueQueryPlugin, { queryClient: client }],
			],
		},
	});
	await flushPromises();
	return router;
}

beforeEach(() => {
	i18n.global.locale.value = 'en';
	role = 'manager';
	state.confirmed = true;
	state.calls = [];
	state.errors.clear();
	vi.mocked(confirm).mockClear();
	vi.mocked(chooseWay).mockClear();
	fields = [
		field('ip', 'Rating', 'choice', {
			choices: [
				{ id: 'a', name: 'IP20', removed: false },
				{ id: 'b', name: 'IP44', removed: false },
				{ id: 'c', name: 'IP54', removed: true },
			],
			categories: ['Boxes'],
		}),
		field('amps', 'Current', 'number', { required: true }),
		field('day', 'Inspected', 'date'),
		field('lent', 'For loan', 'boolean'),
		field('sheet', 'Data sheet', 'text'),
	];
	const box = {
		id: 'p1',
		name: 'Box',
		category: 'Boxes',
		baseUnit: 'pc',
		codes: [],
		customFields: [
			{ fieldId: 'ip', value: 'c' },
			{ fieldId: 'amps', value: '16.5' },
		],
		revision: 1,
	};
	products = [
		box,
		{ ...box, id: 'p2', name: 'Drill', category: 'Tools' },
		{ ...box, id: 'p3', name: 'Empty', category: null, customFields: [] },
	];
	const owner = { kind: 'organization', id: 'o1', name: 'Brandt' };
	state.answers = {
		Me: () => ({
			me: {
				id: 'u1',
				locale: 'en',
				organizations: [
					{
						role: 'owner',
						organization: { id: 'o1', name: 'Brandt' },
					},
				],
			},
		}),
		MySettings: () => ({
			mySettings: { expiryDigest: true, expiryDays: 3 },
		}),
		Space: () => ({
			space: { id: 's1', name: 'Shop', owner, myRole: role, modules: [] },
		}),
		Spaces: () => ({ spaces: [] }),
		CustomFields: () => ({ customFields: fields }),
		CustomFieldUsage: () => ({
			customFieldUsage: {
				products: 3,
				choices: [
					{ id: 'a', products: 0 },
					{ id: 'b', products: 2 },
				],
			},
		}),
		ProductCategories: () => ({ productCategories: ['Boxes', 'Tools'] }),
		CreateCustomField: () => ({ createCustomField: fields[0] }),
		UpdateCustomField: () => ({ updateCustomField: fields[0] }),
		DeleteCustomField: () => ({ deleteCustomField: true }),
		MoveCustomField: ({ id, down }) => {
			const from = fields.findIndex((f) => f.id === id);
			const [moved] = fields.splice(from, 1);
			fields.splice(from + (down ? 1 : -1), 0, moved!);
			return { moveCustomField: fields };
		},
		Catalog: () => ({ products }),
		UpdateProduct: ({ input }) => ({
			updateProduct: { ...box, ...(input as object), revision: 2 },
		}),
	};
});
afterEach(() => {
	wrapper.unmount();
	document.body.innerHTML = '';
});

describe('the page', () => {
	it('lists the fields with owner, type and categories, also from the cache', async () => {
		const client = newClient();
		for (let i = 0; i < 2; i++) {
			await open('/spaces/s1/fields', client);
			expect(get('field-row').text()).toBe('Rating');
			const page = tidy(document.body.textContent);
			expect(page).toContain(
				t('customFields.scope', { owner: 'Brandt' })
			);
			expect(page).toContain(t('orgRoles.owner'));
			expect(texts('field-row')).toEqual(fields.map((f) => f.name));
			const rows = body.findAll('tbody tr').map((r) => tidy(r.text()));
			expect(rows[0]).toContain('Boxes');
			expect(rows[0]).toContain(t('customFields.types.choice'));
			expect(rows[1]).toContain(t('customFields.all'));
			if (!i) wrapper.unmount();
		}
	});

	it('moves by buttons that keep the focus, and says where to', async () => {
		await open('/spaces/s1/fields');
		expect(get('field-up-ip').attributes('disabled')).toBeDefined();
		await click('field-up-amps');
		expect(sent('MoveCustomField')).toEqual([
			{ spaceId: 's1', id: 'amps', down: false },
		]);
		expect(texts('field-row').slice(0, 2)).toEqual(['Current', 'Rating']);
		// "Up" is off at the top now.
		expect(document.activeElement).toBe(get('field-down-amps').element);
		expect(document.body.textContent).toContain(
			t('customFields.movedTo', { name: 'Current', n: 1, of: 5 })
		);
	});

	it('names the articles before a field is deleted', async () => {
		await open('/spaces/s1/fields');
		state.confirmed = false;
		await click('field-delete-ip');
		expect(vi.mocked(confirm).mock.calls[0]![0]).toMatchObject({
			description: t('customFields.deleteText', 3),
		});
		expect(sent('DeleteCustomField')).toEqual([]);
		state.confirmed = true;
		state.errors.set('DeleteCustomField', { code: 'CONFLICT' });
		await click('field-delete-ip');
		expect(get('field-failure').text()).toBe(t('customFields.changed'));
		await click('field-delete-ip');
		expect(sent('DeleteCustomField').at(-1)).toEqual({
			spaceId: 's1',
			id: 'ip',
			revision: 1,
		});
		expect(has('field-failure')).toBe(false);
	});

	it('keeps list and dialog when a reload fails', async () => {
		const client = newClient();
		await open('/spaces/s1/fields', client);
		await click('field-new');
		await set('field-name', 'Typed');
		state.errors.set('CustomFields', { code: 'INTERNAL' });
		await client.invalidateQueries({ queryKey: ['customFields'] });
		await flushPromises();
		expect(has('fields-error')).toBe(true);
		expect(all('field-row')).toHaveLength(5);
		expect(valueOf('field-name')).toBe('Typed');
	});

	it('is for managers', async () => {
		role = 'member';
		await open('/spaces/s1/fields');
		expect(document.body.textContent).toContain(
			t('customFields.managersOnly')
		);
		expect(sent('CustomFields')).toEqual([]);
	});

	it('starts empty', async () => {
		fields = [];
		await open('/spaces/s1/fields');
		expect(document.body.textContent).toContain(t('customFields.empty'));
		await click('field-new');
		expect(has('field-form')).toBe(true);
	});
});

describe('the dialog', () => {
	const submit = async () => {
		await get('field-form').trigger('submit');
		await flushPromises();
	};
	const setNth = async (id: string, i: number, value: string) => {
		await all(id).at(i)!.setValue(value);
		await flushPromises();
	};
	const names = () =>
		all('field-choice').map((e) => (e.element as HTMLInputElement).value);

	it('creates a field, and says what is missing', async () => {
		await open('/spaces/s1/fields');
		await click('field-new');
		await submit();
		const form = () => get('field-form').text();
		expect(form()).toContain(t('stock.nameMissing'));
		expect(form()).toContain(t('customFields.choicesMissing'));
		await set('field-name', ' Rating ');
		await setNth('field-choice', 0, 'IP20');
		// Enter adds the next one.
		await get('field-choice').trigger('keydown', { key: 'Enter' });
		await flushPromises();
		expect(document.activeElement).toBe(all('field-choice').at(1)!.element);
		await setNth('field-choice', 1, 'ip20');
		await submit();
		expect(form()).toContain(t('customFields.choiceTwice'));
		await setNth('field-choice', 1, 'IP44');
		await all('choice-up').at(1)!.trigger('click');
		await flushPromises();
		expect(names()).toEqual(['IP44', 'IP20']);
		await set('field-scope', 'some');
		await submit();
		expect(form()).toContain(t('customFields.categoriesMissing'));
		await get('field-category').trigger('click');
		await flushPromises();
		wrapper
			.findComponent(Switch as Component)
			.vm.$emit('update:checked', true);
		await flushPromises();
		expect(sent('CreateCustomField')).toEqual([]);
		// Refused: everything typed is still there.
		state.errors.set('CreateCustomField', { reason: 'FIELD_TAKEN' });
		await submit();
		expect(form()).toContain(t('errors.reasons.FIELD_TAKEN'));
		expect(names()).toEqual(['IP44', 'IP20']);
		await submit();
		expect(sent('CreateCustomField').at(-1)).toEqual({
			spaceId: 's1',
			input: {
				name: 'Rating',
				type: 'choice',
				choices: [{ name: 'IP44' }, { name: 'IP20' }],
				categories: ['Boxes'],
				required: true,
			},
		});
		expect(has('field-form')).toBe(false);
	});

	it('renames a choice by its id and asks before used ones go', async () => {
		await open('/spaces/s1/fields');
		await click('field-edit-ip');
		expect(get('field-type').attributes('disabled')).toBeDefined();
		// The one removed before is only named.
		expect(names()).toEqual(['IP20', 'IP44']);
		expect(get('choices-removed').text()).toContain('IP54');
		await setNth('field-choice', 0, '');
		await submit();
		expect(get('choices-error').text()).toBe(t('customFields.choiceEmpty'));
		await setNth('field-choice', 0, 'IP 20');
		await all('choice-remove').at(1)!.trigger('click');
		await flushPromises();
		state.confirmed = false;
		await submit();
		expect(vi.mocked(confirm).mock.calls[0]![0]).toMatchObject({
			title: t('customFields.removeChoiceTitle', { names: 'IP44' }),
			description: t('customFields.removeChoiceText', 2),
		});
		expect(sent('UpdateCustomField')).toEqual([]);
		expect(names()).toEqual(['IP 20']);
		state.confirmed = true;
		await submit();
		expect(sent('UpdateCustomField')).toEqual([
			{
				spaceId: 's1',
				id: 'ip',
				input: {
					name: 'Rating',
					choices: [{ id: 'a', name: 'IP 20' }],
					categories: ['Boxes'],
					required: false,
					revision: 1,
				},
			},
		]);
	});

	it('does not ask about a choice that is typed again', async () => {
		await open('/spaces/s1/fields');
		await click('field-edit-ip');
		await all('choice-remove').at(1)!.trigger('click');
		await click('choice-add');
		await setNth('field-choice', 1, ' ip44 ');
		await submit();
		expect(confirm).not.toHaveBeenCalled();
		expect(sent('UpdateCustomField').at(-1)).toMatchObject({
			input: { choices: [{ id: 'a', name: 'IP20' }, { name: 'ip44' }] },
		});
	});

	it('shows what somebody else saved, and saves against it', async () => {
		await open('/spaces/s1/fields');
		await click('field-edit-sheet');
		await set('field-name', 'Mine');
		state.errors.set('UpdateCustomField', {
			code: 'CONFLICT',
			current: { name: 'Theirs', revision: 4 },
		});
		await submit();
		expect(has('field-conflict')).toBe(true);
		expect(valueOf('field-name')).toBe('Theirs');
		await submit();
		expect(sent('UpdateCustomField').at(-1)).toMatchObject({
			input: { name: 'Theirs', revision: 4 },
		});
	});
});

describe('the article', () => {
	const choose = async (i: number) => {
		await body.findAll('li button[aria-pressed]').at(i)!.trigger('click');
		await flushPromises();
	};
	const save = async () => {
		await body.get('[data-testid="product-data"] form').trigger('submit');
		await flushPromises();
	};
	const input = () =>
		(sent('UpdateProduct').at(-1) as { input: Vars } | undefined)?.input;

	it('has the fields of its category and sends what was changed', async () => {
		const client = newClient();
		for (let i = 0; i < 2; i++) {
			await open('/catalog', client);
			await choose(0);
			// A removed choice only where the article has it.
			expect(labels('custom-ip')).toEqual([
				'–',
				'IP20',
				'IP44',
				t('customFields.removedChoice', { name: 'IP54' }),
			]);
			expect(valueOf('custom-ip')).toBe('c');
			expect(has('manage-fields')).toBe(true);
			if (!i) wrapper.unmount();
		}
		await save();
		expect(input()).not.toHaveProperty('customFields');
		await choose(0);
		await set('custom-ip', 'a');
		await set('custom-lent', 'false');
		wrapper
			.getComponent(DatePicker as Component)
			.vm.$emit('update:modelValue', '2026-12-03');
		wrapper
			.findAllComponents(NumberInput as Component)
			.at(-1)!
			.vm.$emit('update:modelValue', -2.5);
		await flushPromises();
		await save();
		expect(input()!.customFields).toEqual([
			{ fieldId: 'ip', value: 'a' },
			{ fieldId: 'amps', value: '-2.5' },
			{ fieldId: 'day', value: '2026-12-03' },
			{ fieldId: 'lent', value: 'false' },
		]);
	});

	it('follows the category as it is typed and leaves hidden values alone', async () => {
		await open('/catalog');
		await choose(1);
		expect(has('custom-ip')).toBe(false);
		const category = body
			.findAll('[data-testid="product-data"] input')
			.find((e) => (e.element as HTMLInputElement).value === 'Tools')!;
		await category.setValue('boxes');
		expect(valueOf('custom-ip')).toBe('c');
		await set('custom-ip', '');
		await category.setValue('Tools');
		await save();
		expect(input()).not.toHaveProperty('customFields');
	});

	it('shows that a required value is missing, and saves the rest without asking', async () => {
		const shown = () => get('product-fields').text();
		await open('/catalog');
		await choose(2);
		expect(shown()).toContain(t('customFields.missingHint'));
		await set('custom-sheet', 'DB-1');
		// Leaving for another dialog saves in the same way.
		await click('merge');
		expect(chooseWay).toHaveBeenCalledTimes(1);
		expect(input()!.customFields).toEqual([
			{ fieldId: 'sheet', value: 'DB-1' },
		]);
		wrapper.unmount();
		document.body.innerHTML = '';
		state.calls = [];
		await open('/catalog');
		await choose(2);
		await save();
		expect(sent('UpdateProduct')).toHaveLength(1);
		expect(document.body.textContent).not.toContain(
			t('customFields.missing')
		);
		role = 'viewer';
		wrapper.unmount();
		await open('/catalog');
		await choose(2);
		expect(get('product-fields').text()).toContain(
			t('customFields.missingHint')
		);
		expect(get('custom-sheet').attributes('disabled')).toBeDefined();
		expect(has('manage-fields')).toBe(false);
	});

	it('does not let a required value be cleared, on no way out', async () => {
		await open('/catalog');
		await choose(0);
		const amps = wrapper
			.findAllComponents(NumberInput as Component)
			.at(-1)!;
		amps.vm.$emit('update:modelValue', null);
		await flushPromises();
		await save();
		await click('merge');
		expect(sent('UpdateProduct')).toEqual([]);
		expect(get('product-fields').text()).toContain(
			t('customFields.missing')
		);
		expect(document.activeElement).toBe(get('custom-amps').element);
		amps.vm.$emit('update:modelValue', 6);
		await flushPromises();
		await save();
		expect(input()!.customFields).toEqual([
			{ fieldId: 'amps', value: '6' },
		]);
	});

	it('does not ask for a field that another category brings', async () => {
		fields[4] = field('sheet', 'Data sheet', 'text', {
			categories: ['New'],
			required: true,
		});
		await open('/catalog');
		await choose(0);
		const category = body
			.findAll('[data-testid="product-data"] input')
			.find((e) => (e.element as HTMLInputElement).value === 'Boxes')!;
		await category.setValue('New');
		expect(get('product-fields').text()).toContain(
			t('customFields.missingHint')
		);
		await save();
		expect(input()).toMatchObject({ category: 'New' });
	});

	it('keeps what was typed when a value or a field is refused', async () => {
		await open('/catalog');
		await choose(0);
		await set('custom-ip', 'b');
		await set('custom-sheet', 'DB-1');
		// Somebody removed that choice meanwhile.
		fields[0]!.choices[1]!.removed = true;
		state.errors.set('UpdateProduct', {
			code: 'VALIDATION',
			reason: 'FIELD_VALUE',
			fieldId: 'ip',
		});
		await save();
		expect(get('product-fields').text()).toContain(
			t('customFields.invalid.choice')
		);
		expect(valueOf('custom-ip')).toBe('b');
		expect(document.activeElement).toBe(get('custom-ip').element);
		await set('custom-ip', 'a');
		expect(get('product-fields').text()).not.toContain(
			t('customFields.invalid.choice')
		);
		fields = fields.slice(1);
		state.errors.set('UpdateProduct', {
			code: 'VALIDATION',
			reason: 'FIELD_GONE',
			fieldId: 'ip',
		});
		await save();
		expect(document.body.textContent).toContain(t('customFields.gone'));
		expect(valueOf('custom-sheet')).toBe('DB-1');
		await save();
		expect(input()!.customFields).toEqual([
			{ fieldId: 'sheet', value: 'DB-1' },
		]);
	});

	it('shows the saved values after a conflict, and asks before it is left', async () => {
		await open('/catalog');
		await choose(0);
		await set('custom-sheet', 'mine');
		state.confirmed = false;
		await choose(1);
		expect(confirm).toHaveBeenCalledTimes(1);
		expect(valueOf('custom-sheet')).toBe('mine');
		state.errors.set('UpdateProduct', {
			code: 'CONFLICT',
			current: {
				...products[0],
				customFields: [
					{ fieldId: 'amps', value: '1' },
					{ fieldId: 'sheet', value: 'theirs' },
				],
				revision: 7,
			},
		});
		await save();
		expect(valueOf('custom-sheet')).toBe('theirs');
		expect(document.body.textContent).toContain(t('catalog.conflictTitle'));
	});

	it('keeps the form when the fields cannot be reloaded', async () => {
		const client = newClient();
		await open('/catalog', client);
		await choose(0);
		await set('custom-sheet', 'typed');
		state.errors.set('CustomFields', { code: 'INTERNAL' });
		await client.invalidateQueries({ queryKey: ['customFields'] });
		await flushPromises();
		expect(has('product-fields-error')).toBe(true);
		expect(valueOf('custom-sheet')).toBe('typed');
	});
});

describe('the filter', () => {
	const asked = () => sent('Catalog').at(-1)!.customField;

	it('has conditions by type', async () => {
		await open('/catalog');
		expect(asked()).toBeUndefined();
		await set('filter-field', 'ip');
		expect(labels('filter-value')).toEqual([
			t('customFields.withValue'),
			'IP20',
			'IP44',
			t('customFields.removedChoice', { name: 'IP54' }),
			t('customFields.withoutValue'),
		]);
		await set('filter-value', 'b');
		expect(asked()).toEqual({ fieldId: 'ip', equals: 'b' });
		await set('filter-value', 'empty');
		expect(asked()).toEqual({ fieldId: 'ip', empty: true });
		// The condition of one field is none of another.
		await set('filter-field', 'lent');
		expect(asked()).toEqual({ fieldId: 'lent', equals: null });
		await set('filter-value', 'true');
		expect(asked()).toEqual({ fieldId: 'lent', equals: 'true' });
		await set('filter-field', 'amps');
		wrapper
			.getComponent(NumberInput as Component)
			.vm.$emit('update:modelValue', 1.5);
		await flushPromises();
		expect(asked()).toEqual({ fieldId: 'amps', from: '1.5', to: null });
		await set('filter-field', 'day');
		wrapper
			.findAllComponents(DatePicker as Component)
			.at(1)!
			.vm.$emit('update:modelValue', '2026-12-31');
		await flushPromises();
		expect(asked()).toEqual({
			fieldId: 'day',
			from: null,
			to: '2026-12-31',
		});
		await set('filter-field', 'sheet');
		await set('filter-text', ' DB ');
		await vi.waitFor(() =>
			expect(asked()).toEqual({ fieldId: 'sheet', contains: 'DB' })
		);
		await set('filter-field', '');
		expect(has('filter-value')).toBe(false);
	});

	it('without a match is no empty catalog', async () => {
		await open('/catalog');
		products = [];
		await set('filter-field', 'ip');
		expect(document.body.textContent).toContain(t('stock.noMatch'));
		expect(has('filter-field')).toBe(true);
	});

	it('is off when its field was deleted', async () => {
		await open('/catalog');
		state.errors.set('Catalog', {
			code: 'VALIDATION',
			reason: 'FIELD_GONE',
		});
		fields = fields.slice(1);
		await set('filter-field', 'ip');
		expect(valueOf('filter-field')).toBe('');
		expect(all('product-data')).toEqual([]);
		expect(body.findAll('li button[aria-pressed]')).toHaveLength(3);
	});

	it('says when there are more matches than the list shows', async () => {
		const many = (n: number) =>
			Array.from({ length: n }, (_, i) => ({
				...products[0],
				id: `m${i}`,
			}));
		const one = products[0];
		products = many(50);
		await open('/catalog');
		expect(body.findAll('li button[aria-pressed]')).toHaveLength(50);
		expect(has('catalog-more')).toBe(false);
		products = [...many(50), one!];
		await set('filter-field', 'ip');
		expect(sent('Catalog').at(-1)!.take).toBe(51);
		expect(body.findAll('li button[aria-pressed]')).toHaveLength(50);
		expect(get('catalog-more').text()).toBe(t('catalog.more', { n: 50 }));
	});

	it('is not there without fields', async () => {
		fields = [];
		await open('/catalog');
		expect(has('filter-field')).toBe(false);
	});
});

it('the import maps, checks and names custom fields, also from the cache', async () => {
	state.answers.ImportPreview = ({ rows }) => ({
		importPreview: {
			productsLeft: null,
			rows: (rows as { line: number; name: string }[]).map((r) => ({
				line: r.line,
				action: r.line === 2 ? 'error' : 'update',
				reason: r.line === 2 ? 'FIELD_CHOICE' : null,
				field: r.line === 2 ? 'custom:ip' : null,
				productName: r.name,
				baseUnit: 'pc',
				kept: r.line === 2 ? [] : ['custom:amps'],
				unchanged: false,
			})),
		},
	});
	const client = newClient();
	for (let i = 0; i < 2; i++) {
		await open('/import', client);
		wrapper
			.findComponent(FileUpload as Component)
			.vm.$emit('filesChange', [
				new File(
					['Name;Rating;Current;Other\nBox;IP99;-1,5;x\nBox;;2;x'],
					'a.csv'
				),
			]);
		await vi.waitFor(() => expect(has('import-next')).toBe(true));
		expect(
			all('import-field').map(
				(e) => (e.element as HTMLSelectElement).value
			)
		).toEqual(['name', 'custom:ip', 'custom:amps', '']);
		expect(all('import-field').at(3)!.text()).toContain(
			t('customFields.importTitle', { name: 'Data sheet' })
		);
		if (!i) wrapper.unmount();
	}
	await body.get('form').trigger('submit');
	await flushPromises();
	expect(sent('ImportPreview').at(-1)).toMatchObject({
		numberFormat: 'comma',
		rows: [
			{
				name: 'Box',
				customFields: [
					{ fieldId: 'ip', value: 'IP99' },
					{ fieldId: 'amps', value: '-1,5' },
				],
			},
			{ customFields: [{ fieldId: 'amps', value: '2' }] },
		],
	});
	expect(document.body.textContent).toContain(
		`Rating: ${t('import.reasons.FIELD_CHOICE')}: IP99`
	);
	expect(get('import-kept').text()).toContain('Current');
});

it('the import has a word for a field that was deleted meanwhile', async () => {
	state.answers.ImportPreview = () => ({
		importPreview: {
			productsLeft: null,
			rows: [
				{
					line: 2,
					action: 'update',
					reason: null,
					field: null,
					productName: 'Box',
					baseUnit: 'pc',
					kept: ['custom:amps'],
					unchanged: false,
				},
			],
		},
	});
	const client = newClient();
	await open('/import', client);
	wrapper
		.findComponent(FileUpload as Component)
		.vm.$emit('filesChange', [new File(['Name;Current\nBox;2'], 'a.csv')]);
	await vi.waitFor(() => expect(has('import-next')).toBe(true));
	await body.get('form').trigger('submit');
	await flushPromises();
	expect(get('import-kept').text()).toContain('Current');
	fields = [];
	await client.invalidateQueries({ queryKey: ['customFields'] });
	await flushPromises();
	expect(get('import-kept').text()).not.toContain('custom:');
	expect(get('import-kept').text()).toContain(t('customFields.deletedField'));
});

it('the personal settings lead to the fields of the own catalog', async () => {
	const space = (id: string, owner: string) => ({
		id,
		name: id,
		modules: [],
		myRole: 'manager',
		owner: { kind: 'user', id: owner, name: owner },
	});
	state.answers.Spaces = () => ({ spaces: [space('shared', 'u2')] });
	await open('/settings');
	// Only a space of somebody else.
	expect(has('custom-fields')).toBe(false);
	wrapper.unmount();
	state.answers.Spaces = () => ({
		spaces: [space('shared', 'u2'), space('mine', 'u1')],
	});
	await open('/settings');
	expect(get('custom-fields').attributes('href')).toBe('/spaces/mine/fields');
});
