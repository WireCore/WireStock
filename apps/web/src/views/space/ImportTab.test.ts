import {
	DOMWrapper,
	flushPromises,
	mount,
	type VueWrapper,
} from '@vue/test-utils';
import { VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { createMemoryHistory, createRouter, RouterView } from 'vue-router';
import { computed, h, provide, type Component } from 'vue';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FileUpload } from '@wirecore/wirelayer-vue';
import { i18n } from '../../i18n';
import type { ImportDraft } from '../../lib/importDraft';
import { operationName } from '../../lib/testGql';
import { spaceKey } from './context';
import ImportTab from './ImportTab.vue';

type Vars = Record<string, unknown>;
type Sent = {
	line: number;
	name?: string;
	quantity?: string;
	mode: string;
	removes?: string[];
};
const state = vi.hoisted(() => ({
	previews: [] as Record<string, unknown>[],
	batches: [] as Record<string, unknown>[],
	/// The stock of every product.
	stock: 5,
	/// What the preview says beside the lines, and more of each line by name.
	beside: null as Record<string, unknown> | null,
	more: null as Record<string, object> | null,
	/// More of each line by its number, by the lines that are left out.
	byLeftOut: null as Map<string, Record<number, object>> | null,
	fail: 0,
	down: false,
	gate: null as Promise<void> | null,
	drafts: new Map<string, unknown>(),
	storeFails: false,
	confirm: vi.fn(() => Promise.resolve(false)),
	files: [] as { name: string; csv: string }[],
}));
vi.mock('@wirecore/wirelayer-vue', async (importOriginal) => ({
	...(await importOriginal<object>()),
	confirm: state.confirm,
}));
// jsdom has no IndexedDB.
vi.mock('../../lib/importDraft', () => ({
	loadDraft: (key: string) => Promise.resolve(state.drafts.get(key)),
	saveDraft: (key: string, draft: unknown) => {
		if (state.storeFails) return Promise.reject(new Error('blocked'));
		state.drafts.set(key, structuredClone(draft));
		return Promise.resolve();
	},
	dropDraft: (key: string) => Promise.resolve(state.drafts.delete(key)),
}));
vi.mock('../../lib/imports', async (importOriginal) => ({
	...(await importOriginal<object>()),
	download: (name: string, csv: string) => state.files.push({ name, csv }),
}));
vi.mock('../../lib/graphql', () => ({
	gql: vi.fn(async (document: TypedDocumentNode, vars: Vars) => {
		const name = operationName(document);
		if (name === 'ImportPreview') {
			state.previews.push(vars);
			const leftOut = (vars.rows as Sent[])
				.filter((r) => r.mode === 'skip')
				.map((r) => r.line)
				.join();
			return {
				importPreview: {
					productsLeft: null,
					pricesIgnored: null,
					leftover: [],
					needs: [],
					...state.beside,
					rows: (vars.rows as Sent[]).map((r) => {
						const bad = r.quantity === 'ca. 12';
						return {
							line: r.line,
							action: bad
								? 'error'
								: r.name === 'New'
									? 'create'
									: 'update',
							reason: bad ? 'QUANTITY' : null,
							field: bad ? 'quantity' : null,
							productName: r.name,
							baseUnit: 'pc',
							locationPath: 'Shelf',
							newLocation: false,
							expiresOn: null,
							openedOn: null,
							quantity: bad ? null : (r.quantity ?? null),
							stockNow: r.name === 'New' ? '0' : `${state.stock}`,
							stockKey: r.quantity && !bad ? r.name : null,
							otherStock: null,
							kept: [],
							unchanged: false,
							...state.more?.[r.name ?? ''],
							...state.byLeftOut?.get(leftOut)?.[r.line],
						};
					}),
				},
			};
		}
		if (name === 'ImportRows') {
			const input = vars.input as { rows: Sent[] };
			state.batches.push(input);
			await state.gate;
			if (
				state.fail &&
				(state.batches.length === state.fail ||
					(state.down && state.batches.length > state.fail))
			)
				throw Object.assign(new Error('x'), { code: 'INTERNAL' });
			return {
				importRows: input.rows.map((r) => ({
					line: r.line,
					outcome: r.mode === 'set' ? 'set' : 'added',
					reason: null,
					field: null,
					booked: r.mode === 'set' ? '-3' : r.quantity,
				})),
			};
		}
		return { me: { id: 'u1' } };
	}),
}));

beforeEach(() => {
	Object.assign(state, {
		stock: 5,
		beside: null,
		more: null,
		byLeftOut: null,
		fail: 0,
		down: false,
		gate: null,
		storeFails: false,
	});
	state.previews.length = state.batches.length = state.files.length = 0;
	state.drafts.clear();
	state.confirm.mockClear();
});
afterEach(() => (document.body.innerHTML = ''));

async function open(role = 'manager', modules = ['units', 'minStock']) {
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [
			{ path: '/:id?', name: 'space', component: { template: 'stock' } },
			{ path: '/import', component: ImportTab },
		],
	});
	await router.push('/import');
	const wrapper = mount(
		{
			setup() {
				provide(spaceKey, {
					id: 's1',
					name: computed(() => 'Kitchen'),
					role: computed(() => role),
					manager: computed(() => role === 'manager'),
					modules: computed(() => modules),
					prices: computed(() => false),
					locations: computed(() => []),
					projects: computed(() => false),
					book: () => {},
					issue: () => {},
					giveBack: () => {},
					printLabels: () => {},
				});
				return () => h(RouterView);
			},
		},
		{
			attachTo: document.body,
			global: { plugins: [router, VueQueryPlugin, i18n] },
		}
	);
	await flushPromises();
	return { wrapper, router };
}
type W = Awaited<ReturnType<typeof open>>['wrapper'];
const get = (w: W, id: string) => w.get(`[data-testid="${id}"]`);
const all = (w: W, id: string) => w.findAll(`[data-testid="${id}"]`);
const has = (w: W, id: string) => w.find(`[data-testid="${id}"]`).exists();
const tidy = (text: string) => text.replace(/\s+/g, ' ').trim();
async function click(w: W, id: string) {
	await get(w, id).trigger('click');
	await flushPromises();
}
async function choose(w: W, csv: string) {
	// As FileUpload reports a pick (jsdom file inputs do not reach Ark).
	const upload = w.findComponent(FileUpload as Component) as VueWrapper;
	upload.vm.$emit('filesChange', [new File([csv], 'list.csv')]);
	await vi.waitFor(() => {
		if (!has(w, 'import-next') && !w.text().includes('cannot be read'))
			throw new Error('not read yet');
	});
}
async function next(w: W) {
	await w.get('form').trigger('submit');
	await flushPromises();
}
const draft: ImportDraft = {
	importId: 'i',
	startedAt: Date.now(),
	fileName: 'old.csv',
	header: [],
	rows: [],
	skipped: 0,
	createLocations: false,
	locationId: null,
	numberFormat: null,
};
const CSV = [
	'Name;Menge;Lieferant',
	'Milk;1;x',
	'Milk;10;x',
	'New;4;x',
	'Duct;ca. 12;x',
	'=Milk;2;x',
].join('\n');
const changes = (w: W) => all(w, 'import-change').map((c) => tidy(c.text()));

it('matches the columns, asks for a name or code and sends only those', async () => {
	const { wrapper: w } = await open();
	await choose(w, CSV);
	const fields = () =>
		all(w, 'import-field').map(
			(f) => (f.element as HTMLSelectElement).value
		);
	expect(fields()).toEqual(['name', 'quantity', '']);
	expect(w.text()).toContain('list.csv, 5 lines');
	// Each field once: the taken ones are not offered to other columns.
	const offered = get(w, 'import-field')
		.findAll('option')
		.map((o) => o.element.value);
	expect(offered).toContain('name');
	expect(offered).not.toContain('quantity');
	// Without the module for best-before dates there is no such field.
	expect(offered).not.toContain('expiresOn');
	await get(w, 'import-field').setValue('');
	expect(get(w, 'import-next').attributes('disabled')).toBeDefined();
	expect(w.text()).toContain('Match a column to the name or the code.');
	await get(w, 'import-field').setValue('name');
	await next(w);
	expect(state.previews[0]).toMatchObject({
		spaceId: 's1',
		createLocations: true,
		locationId: null,
	});
	expect((state.previews[0]!.rows as Sent[])[0]).toEqual({
		line: 2,
		name: 'Milk',
		quantity: '1',
		mode: null,
	});
});

it('says why a file cannot be read', async () => {
	const { wrapper: w } = await open();
	await choose(w, 'Name;Menge\n');
	expect(w.text()).toContain('There is no line below the column names.');
	await choose(w, CSV);
	expect(w.text()).not.toContain('cannot be read');
});

it('follows the choices line by line and for all shown lines', async () => {
	const { wrapper: w } = await open();
	await choose(w, CSV);
	await next(w);
	expect(tidy(get(w, 'import-counts').text())).toBe(
		'Will be created1Will be added to3With errors1'
	);
	expect(changes(w)).toEqual([
		'from 5 → to 6 pc',
		'from 6 → to 16 pc',
		'from 0 → to 4 pc',
		'from 5 → to 7 pc',
	]);
	expect(w.text()).toContain(
		'Quantity is not a number in the chosen format with at most 3 decimals: ca. 12'
	);
	const modes = all(w, 'import-mode');
	expect(modes).toHaveLength(4);
	await modes[0]!.setValue('skip');
	await modes[1]!.setValue('set');
	expect(changes(w).slice(0, 2)).toEqual([
		'from 5 → to 5 pc',
		'from 5 → to 10 pc',
	]);
	expect(get(w, 'import-start').text()).toBe('Import 3 lines');

	// Only the shown lines take the common choice.
	await get(w, 'import-filter').setValue('create');
	expect(all(w, 'import-mode')).toHaveLength(1);
	await get(w, 'import-all').trigger('click');
	await flushPromises();
	const item = [...document.querySelectorAll('[role="menuitem"]')].find((i) =>
		i.textContent?.includes('Skip')
	)!;
	await new DOMWrapper(item).trigger('click');
	await flushPromises();
	expect(get(w, 'import-start').text()).toBe('Import 2 lines');
	expect(tidy(get(w, 'import-counts').text())).toContain('Will be created0');
});

it('hands out the lines with errors, guarded against formulas', async () => {
	const { wrapper: w } = await open();
	await choose(w, CSV.replace('Duct', '=Duct'));
	await next(w);
	await click(w, 'import-errors');
	expect(state.files).toEqual([
		{
			name: 'list-errors.csv',
			csv: "\uFEFFName,Menge,Lieferant,Problem\r\n'=Duct,ca. 12,x,Quantity is not a number in the chosen format with at most 3 decimals: ca. 12\r\n",
		},
	]);
});

it('stops when the stock changed since the check, then imports', async () => {
	const { wrapper: w } = await open();
	await choose(w, CSV);
	await next(w);
	await all(w, 'import-mode')[1]!.setValue('set');
	state.stock = 7;
	await click(w, 'import-start');
	expect(has(w, 'import-changed')).toBe(true);
	expect(state.batches).toHaveLength(0);
	expect(changes(w)[0]).toBe('from 7 → to 8 pc');
	// The person is led to the warning, and the button asks again.
	expect(document.activeElement?.textContent).toContain(
		'Nothing has been imported yet'
	);
	expect(get(w, 'import-start').text()).toBe(
		'Import 4 lines with the new stock'
	);
	await click(w, 'import-start');
	expect(state.batches).toHaveLength(1);
	expect(
		(state.batches[0]!.rows as Sent[]).map((r) => [r.line, r.mode])
	).toEqual([
		[2, 'add'],
		[3, 'set'],
		[4, 'add'],
		[6, 'add'],
	]);
	expect(tidy(get(w, 'import-counts').text())).toBe(
		'Created0Added to3Set1Skipped1Failed0'
	);
	// What was really booked for the line that was set.
	expect(tidy(w.text())).toContain('−3 pc');
	expect(state.drafts.size).toBe(0);
});

/// Starts an import whose second batch fails for good.
async function startAndFail(w: W) {
	Object.assign(state, { fail: 2, down: true });
	vi.useFakeTimers({ toFake: ['setTimeout'] });
	await click(w, 'import-start');
	await vi.advanceTimersByTimeAsync(10_000);
	vi.useRealTimers();
	await flushPromises();
	Object.assign(state, { fail: 0, down: false });
	expect(has(w, 'import-resume')).toBe(true);
	// The first, and the second with three repeats.
	expect(state.batches.splice(2)).toHaveLength(3);
}
const many = ['Name;Menge', ...Array.from({ length: 120 }, () => 'Milk;1')];

it('repeats a batch the server gave up on by itself', async () => {
	const { wrapper: w } = await open();
	await choose(w, CSV);
	await next(w);
	state.fail = 1;
	vi.useFakeTimers({ toFake: ['setTimeout'] });
	await click(w, 'import-start');
	expect(state.batches).toHaveLength(1);
	expect(has(w, 'import-resume')).toBe(false);
	await vi.advanceTimersByTimeAsync(500);
	vi.useRealTimers();
	await flushPromises();
	expect(state.batches[1]).toEqual(state.batches[0]);
	expect(has(w, 'import-done')).toBe(true);
});

it('marks a second count of the same stock until it is chosen otherwise', async () => {
	const { wrapper: w } = await open();
	await choose(w, 'Name;Menge\nMilk;5\nMilk;1');
	await next(w);
	await click(w, 'import-all');
	const set = [...document.querySelectorAll('[role="menuitem"]')].find((i) =>
		i.textContent?.includes('Set')
	)!;
	await new DOMWrapper(set).trigger('click');
	await flushPromises();
	expect(w.text()).toContain('Lines 2 and 3 set the same stock');
	// Neither books, or the stock would be the one of the first.
	expect(tidy(get(w, 'import-counts').text())).toContain('With errors2');
	expect(changes(w)).toEqual([]);
	expect(get(w, 'import-start').text()).toBe('Import 0 lines');
	expect(get(w, 'import-start').attributes('disabled')).toBeDefined();
	await all(w, 'import-mode')[1]!.setValue('add');
	expect(changes(w)).toEqual(['from 5 → to 5 pc', 'from 5 → to 6 pc']);
	await all(w, 'import-mode')[1]!.setValue('skip');
	await click(w, 'import-start');
	expect((state.batches[0]!.rows as Sent[]).map((r) => r.line)).toEqual([2]);
});

it('checks again without the lines it refuses, and stops when that changes another one', async () => {
	const { wrapper: w } = await open();
	await choose(w, 'Name;Menge\nMilk;5\nMilk;1\nTea;2');
	await next(w);
	for (const i of [0, 1]) await all(w, 'import-mode').at(i)!.setValue('set');
	state.more = { Tea: { stockNow: '9' } };
	await click(w, 'import-start');
	expect((state.previews[1]!.rows as Sent[]).map((r) => r.mode)).toEqual([
		'skip',
		'skip',
		null,
	]);
	expect(has(w, 'import-changed')).toBe(true);
	expect(state.batches).toHaveLength(0);
	// The two are still refused, only the third one goes.
	await click(w, 'import-start');
	expect((state.batches[0]!.rows as Sent[]).map((r) => r.line)).toEqual([4]);
});

it('keeps refused lines out until another choice, and does not blame the stock', async () => {
	// What the server says of 5 of a batch without a date: which amounts are the
	// same one depends on the lines that are left out.
	const keys = (...all: string[]) =>
		Object.fromEntries(
			all.map((stockKey, i) => [
				i + 2,
				{ stockKey, stockNow: stockKey === 'a' ? '5' : '0' },
			])
		);
	state.byLeftOut = new Map([
		['', keys('a', 'b', 'a', 'b')],
		['2,3,4,5', keys('a', 'b', 'a', 'c')],
		['2,4', keys('a', 'b', 'c', 'd')],
	]);
	const { wrapper: w } = await open();
	await choose(w, 'Name;Menge\nGlue;4\nGlue;1\nGlue;6\nGlue;1\nTea;2');
	await next(w);
	for (const i of [0, 1, 2, 3])
		await all(w, 'import-mode').at(i)!.setValue('set');
	const counts = () => tidy(get(w, 'import-counts').text());
	expect(counts()).toContain('With errors4');
	await click(w, 'import-start');
	expect(state.batches).toHaveLength(0);
	expect(get(w, 'import-changed').text()).toContain(
		'Skipped lines do not count'
	);
	expect(get(w, 'import-start').text()).toBe('Import 1 line');
	expect(counts()).toContain('With errors4');
	expect(w.text()).toContain('Lines 2 and 4 set the same stock');
	// Another choice looks at all of them again.
	await all(w, 'import-mode').at(0)!.setValue('skip');
	expect(counts()).toContain('With errors0');
	await all(w, 'import-mode').at(0)!.setValue('set');
	expect(counts()).toContain('With errors2');
	for (let i = 0; i < 4 && !state.batches.length; i++)
		await click(w, 'import-start');
	expect((state.batches[0]!.rows as Sent[]).map((r) => r.line)).toEqual([
		3, 5, 6,
	]);
});

it('sends lines without a batch last, and shows all as in the file', async () => {
	state.beside = {
		needs: [
			{
				key: 'n',
				reason: 'LOT_NEEDED',
				field: 'batch',
				named: [[3], [4]],
				leftover: null,
			},
		],
	};
	state.more = {
		Loose: { needs: 'n' },
		One: { batch: 'L1' },
		Two: { batch: 'L2' },
	};
	const { wrapper: w } = await open('manager', TRACKED);
	await choose(w, 'Name;Menge;Charge\nLoose;6;\nOne;4;L1\nTwo;6;L2');
	await next(w);
	const lines = (rows: unknown) => (rows as Sent[]).map((r) => r.line);
	expect(lines(state.previews[0]!.rows)).toEqual([3, 4, 2]);
	const names = () =>
		w
			.findAll('tbody tr')
			.map((row) => /Loose|One|Two/.exec(row.text())?.[0]);
	expect(names()).toEqual(['Loose', 'One', 'Two']);
	const mode = (i: number, to: string) =>
		all(w, 'import-mode').at(i)!.setValue(to);
	for (const i of [0, 1, 2]) await mode(i, 'set');
	expect(w.text()).not.toContain('There is stock with numbers here');
	// Left out, the batch would stay beside the count.
	await mode(1, 'skip');
	expect(w.text()).toContain('There is stock with numbers here');
	await mode(1, 'set');
	await click(w, 'import-start');
	expect(lines(state.batches[0]!.rows)).toEqual([3, 4, 2]);
	expect(names()).toEqual(['Loose', 'One', 'Two']);
});

it('asks for the number format when the file leaves it open', async () => {
	const { wrapper: w } = await open();
	await choose(w, 'Name\tMenge\nMilk\t1.234');
	const format = get(w, 'import-format');
	const texts = () => format.findAll('option').map((o) => o.text());
	expect(texts()).toEqual([
		'Please choose',
		'1.234,5 – 1.234 becomes 1234',
		'1,234.5 – 1.234 becomes 1.234',
	]);
	expect(get(w, 'import-next').attributes('disabled')).toBeDefined();
	await format.setValue('comma');
	expect(texts()).toHaveLength(2);
	await next(w);
	expect(state.previews[0]).toMatchObject({ numberFormat: 'comma' });
	await click(w, 'import-start');
	expect(state.batches[0]).toMatchObject({ numberFormat: 'comma' });
});

it('asks before an unfinished import is replaced', async () => {
	state.drafts.set('u1:s1', draft);
	const { wrapper: w } = await open();
	await choose(w, CSV);
	await next(w);
	await click(w, 'import-start');
	expect(state.confirm).toHaveBeenCalledOnce();
	expect(state.batches).toHaveLength(0);
	state.confirm.mockResolvedValueOnce(true);
	await click(w, 'import-start');
	expect(state.batches).toHaveLength(1);
});

it('goes on after a failed batch with the same import id', async () => {
	const { wrapper: w } = await open();
	await choose(w, many.join('\n'));
	await next(w);
	await startAndFail(w);
	expect(w.text()).toContain('The import has stopped');
	expect(tidy(w.text())).toContain('50 of 120 lines');
	expect(state.drafts.size).toBe(1);
	await click(w, 'import-resume');
	expect(state.batches[2]).toEqual(state.batches[1]);
	expect(has(w, 'import-done')).toBe(true);
	expect(state.batches.map((b) => (b.rows as Sent[]).length)).toEqual([
		50, 50, 50, 20,
	]);
});

it('offers to go on after a reload and sends every line again', async () => {
	const first = await open();
	await choose(first.wrapper, many.join('\n'));
	await next(first.wrapper);
	await startAndFail(first.wrapper);
	first.wrapper.unmount();
	const before = [...state.batches];
	state.batches.length = 0;

	const { wrapper: w } = await open();
	expect(get(w, 'import-draft').text()).toContain('list.csv');
	await click(w, 'import-continue');
	expect(state.batches.slice(0, 2)).toEqual(before);
	expect(state.batches).toHaveLength(3);
	expect(has(w, 'import-done')).toBe(true);
	expect(state.drafts.size).toBe(0);
});

it('asks before the page is left while it runs', async () => {
	const { wrapper: w, router } = await open();
	await choose(w, CSV);
	await next(w);
	let release = () => {};
	state.gate = new Promise((resolve) => (release = resolve));
	await click(w, 'import-start');
	const unload = () => {
		const event = new Event('beforeunload', { cancelable: true });
		window.dispatchEvent(event);
		return event.defaultPrevented;
	};
	expect(unload()).toBe(true);
	await router.push('/');
	expect(state.confirm).toHaveBeenCalledOnce();
	expect(router.currentRoute.value.path).toBe('/import');
	release();
	await flushPromises();
	expect(unload()).toBe(false);
	await router.push('/');
	expect(state.confirm).toHaveBeenCalledOnce();
	expect(router.currentRoute.value.path).toBe('/');
});

it('says so when the browser cannot remember the import', async () => {
	state.storeFails = true;
	const { wrapper: w } = await open();
	await choose(w, CSV);
	await next(w);
	let release = () => {};
	state.gate = new Promise((resolve) => (release = resolve));
	await click(w, 'import-start');
	expect(w.text()).toContain('Your browser does not remember this import');
	release();
	await flushPromises();
	expect(has(w, 'import-done')).toBe(true);
});

it('offers a member no new locations and a viewer nothing', async () => {
	const member = await open('member');
	await choose(member.wrapper, CSV);
	expect(has(member.wrapper, 'import-create-locations')).toBe(false);
	await next(member.wrapper);
	expect(state.previews[0]).toMatchObject({ createLocations: false });
	const { wrapper: w } = await open('viewer');
	expect(w.text()).toContain('you need to be allowed to book');
	expect(w.find('input[type="file"]').exists()).toBe(false);
});

it('drops an unfinished import on request', async () => {
	state.drafts.set('u1:s1', draft);
	const { wrapper: w } = await open();
	const discard = get(w, 'import-draft')
		.findAll('button')
		.find((b) => b.text() === 'Discard')!;
	await discard.trigger('click');
	await flushPromises();
	expect(has(w, 'import-draft')).toBe(false);
	expect(state.drafts.size).toBe(0);
});

const TRACKED = ['units', 'batches', 'serials', 'valuation'];
const DEVICES = 'Produkt;Menge;Seriennummer;Preis\nDrill;2;A1, B1;3,5';
/// The drill has A1, C1 to C6 on the shelf; the file has A1 and B1.
function drills() {
	state.stock = 7;
	state.more = {
		Drill: {
			devicesHere: 1,
			batch: null,
			tracking: null,
			addReason: 'SERIAL_IN_STOCK',
			addField: 'serials',
			price: '3.5',
			startsPrice: false,
			averagePrice: '4',
		},
	};
	state.beside = {
		leftover: [
			{
				stockKey: 'Drill',
				serials: ['C1', 'C2', 'C3', 'C4', 'C5', 'C6'],
				total: 6,
			},
		],
	};
}

it('offers batch, numbers and price with their modules, or when the file has them', async () => {
	const { wrapper: w } = await open('manager', TRACKED);
	const offered = () =>
		get(w, 'import-field')
			.findAll('option')
			.map((o) => o.element.value);
	await choose(w, CSV);
	expect(offered()).toEqual(
		expect.arrayContaining(['batch', 'serials', 'price'])
	);
	w.unmount();
	const { wrapper: off } = await open('manager', []);
	await choose(off, CSV);
	const values = get(off, 'import-field')
		.findAll('option')
		.map((o) => o.element.value);
	for (const field of ['batch', 'serials', 'price'])
		expect(values).not.toContain(field);
	off.unmount();
	// Never read as if the column were not there.
	const { wrapper: has } = await open('manager', []);
	await choose(has, DEVICES);
	expect(
		all(has, 'import-field').map(
			(f) => (f.element as HTMLSelectElement).value
		)
	).toEqual(['name', 'quantity', 'serials', 'price']);
});

it('lets a person match a column to the batch by hand', async () => {
	const { wrapper: w } = await open('manager', TRACKED);
	await choose(w, 'Name;Menge;Nr.\nGlue;2;L1\nTape;1;');
	expect(has(w, 'import-track-new')).toBe(false);
	await all(w, 'import-field')[2]!.setValue('batch');
	await next(w);
	// An empty cell is sent: this line has no batch.
	expect(state.previews[0]!.rows).toMatchObject([
		{ name: 'Glue', batch: 'L1' },
		{ name: 'Tape', batch: '' },
	]);
	expect(state.previews[0]).toMatchObject({ trackNew: false });
});

it('tracks new products only when a manager says so', async () => {
	const { wrapper: w } = await open('manager', TRACKED);
	await choose(w, DEVICES);
	const box = get(w, 'import-track-new');
	expect((box.element as HTMLInputElement).checked).toBe(false);
	await box.trigger('click');
	await next(w);
	expect(state.previews[0]).toMatchObject({ trackNew: true });
	await click(w, 'import-start');
	expect(state.batches[0]).toMatchObject({ trackNew: true });
	w.unmount();
	const { wrapper: member } = await open('member', TRACKED);
	await choose(member, DEVICES);
	expect(has(member, 'import-track-new')).toBe(false);
});

it('names the devices that are not in the file and books out what the person leaves chosen', async () => {
	drills();
	const { wrapper: w } = await open('manager', TRACKED);
	await choose(w, DEVICES);
	await next(w);
	// Adding is refused, with its line; setting is not.
	expect(w.text()).toContain('Serial number is in stock already: A1, B1');
	expect(has(w, 'import-leftover')).toBe(false);
	await get(w, 'import-mode').setValue('set');
	const box = () => get(w, 'import-leftover');
	expect(tidy(box().text())).toContain(
		'Book out 6 devices that are not in the file'
	);
	expect(box().text()).toContain('Will be booked out: C1, C2, C3, C4, C5');
	expect(box().text()).not.toContain('C6');
	await box().get('button').trigger('click');
	expect(box().text()).toContain('C6');
	expect(changes(w)).toEqual(['from 7 → to 2 pc']);
	// The price of a count changes no average: said, not dropped.
	expect(get(w, 'import-kept').text()).toContain('Net purchase price');

	await box().get('input').trigger('click');
	expect(changes(w)).toEqual(['from 7 → to 8 pc']);
	expect(box().text()).toContain('Stays in stock: C1');
	// Another choice and back keeps the decision.
	await get(w, 'import-mode').setValue('skip');
	await get(w, 'import-mode').setValue('set');
	expect((box().get('input').element as HTMLInputElement).checked).toBe(
		false
	);
	await box().get('input').trigger('click');
	await click(w, 'import-start');
	expect(state.batches[0]!.rows).toMatchObject([
		{ mode: 'set', removes: ['C1', 'C2', 'C3', 'C4', 'C5', 'C6'] },
	]);
});

it('sends no devices to book out when they stay', async () => {
	drills();
	const { wrapper: w } = await open('manager', TRACKED);
	await choose(w, DEVICES);
	await next(w);
	await get(w, 'import-mode').setValue('set');
	await get(w, 'import-leftover').get('input').trigger('click');
	await click(w, 'import-start');
	expect((state.batches[0]!.rows as Sent[])[0]).not.toHaveProperty('removes');
});

it('stops when another device came since the check', async () => {
	drills();
	const { wrapper: w } = await open('manager', TRACKED);
	await choose(w, DEVICES);
	await next(w);
	await get(w, 'import-mode').setValue('set');
	state.beside = {
		leftover: [{ stockKey: 'Drill', serials: ['D1'], total: 1 }],
	};
	await click(w, 'import-start');
	expect(has(w, 'import-changed')).toBe(true);
	expect(state.batches).toHaveLength(0);
	expect(get(w, 'import-leftover').text()).toContain('D1');
});

it('says what an import does not book out at once', async () => {
	drills();
	(state.beside!.leftover as { total: number }[])[0]!.total = 250;
	const { wrapper: w } = await open('manager', TRACKED);
	await choose(w, DEVICES);
	await next(w);
	await get(w, 'import-mode').setValue('set');
	expect(get(w, 'import-leftover').text()).toContain('244 more stay');
});

it.each([
	['RIGHT', 'You may not see prices in this space.'],
	['MODULE', 'The module Valuation is off in this space.'],
])('says why the prices are left out: %s', async (pricesIgnored, text) => {
	state.beside = { pricesIgnored };
	const { wrapper: w } = await open('manager', TRACKED);
	await choose(w, DEVICES);
	await next(w);
	expect(get(w, 'import-prices').text()).toContain(text);
	expect(get(w, 'import-start').attributes('disabled')).toBeUndefined();
});

it('shows batch, tracking and price of a line', async () => {
	state.more = {
		Milk: {
			batch: 'L1',
			tracking: 'batch',
			price: '3.5',
			startsPrice: true,
		},
	};
	const { wrapper: w } = await open('manager', TRACKED);
	await choose(w, 'Name;Menge;Charge;Preis\nMilk;2;L1;3,5');
	await next(w);
	const text = () => tidy(w.get('tbody').text()).replace(/\u00a0/g, ' ');
	expect(text()).toContain('L1');
	expect(get(w, 'import-tracking').text()).toBe('will be tracked by batch');
	expect(text()).toMatch(/Bought at .*3\.50/);
	await get(w, 'import-mode').setValue('set');
	expect(text()).toMatch(/Starting price .*3\.50/);
	expect(has(w, 'import-kept')).toBe(false);
});
