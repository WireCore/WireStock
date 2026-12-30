import { flushPromises, mount } from '@vue/test-utils';
import { VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { computed } from 'vue';
import { beforeEach, expect, it, vi } from 'vitest';
import { i18n } from '../../i18n';
import type { LabelChoice } from '../../lib/labels';
import { operationName } from '../../lib/testGql';
import { spaceKey } from './context';
import LabelsTab from './LabelsTab.vue';

type Vars = { ids: string[]; first: number; kind: string };
const state = vi.hoisted(() => ({
	asked: [] as Vars[],
	files: [] as { name: string; content: unknown }[],
}));
vi.mock('../../lib/graphql', () => ({
	gql: vi.fn((document: TypedDocumentNode, vars: Vars) => {
		if (operationName(document) === 'LabelProducts')
			return Promise.resolve({
				products: [
					{ id: 'p1', name: 'Milk' },
					{ id: 'p2', name: 'Tea' },
				],
			});
		state.asked.push(vars);
		return Promise.resolve({
			labels: vars.ids.slice(0, vars.first).map((id) => ({
				id,
				name: `Label ${id}`,
				detail: 'Hall',
				url: `https://stock.example.com/q/l/${id}`,
			})),
		});
	}),
}));
vi.mock('../../lib/imports', () => ({
	download: (name: string, content: unknown) =>
		state.files.push({ name, content }),
}));
vi.mock('qrcode', () => ({
	default: { toDataURL: (text: string) => Promise.resolve(`data:${text}`) },
}));

const place = (id: string, parent?: string) => ({
	id,
	name: id,
	type: 'shelf',
	movable: false,
	revision: 1,
	parent: parent ? { id: parent } : null,
});
const places = [
	place('hall'),
	place('van'),
	place('shelf 1', 'hall'),
	place('box', 'shelf 1'),
	place('shelf 2', 'hall'),
];

async function open(labels?: LabelChoice, locations = places) {
	history.replaceState({ labels }, '');
	const wrapper = mount(LabelsTab, {
		global: {
			plugins: [VueQueryPlugin, i18n],
			provide: {
				[spaceKey as symbol]: {
					id: 's1',
					name: computed(() => 'Kitchen'),
					locations: computed(() => locations),
				},
			},
		},
	});
	await flushPromises();
	return wrapper;
}
type Page = Awaited<ReturnType<typeof open>>;
const at = (w: Page, id: string) => w.get(`[data-testid="labels-${id}"]`);
const ticked = (w: Page) =>
	w
		.findAll('[data-testid="labels-list"] label')
		.filter((l) => l.attributes('data-state') === 'checked')
		.map((l) => l.text());
const click = async (w: Page, name: string) => {
	const label = w
		.findAll('[data-testid="labels-list"] label')
		.find((l) => l.text() === name)!;
	await label.get('input').trigger('click');
	await flushPromises();
};

beforeEach(() => {
	state.asked.length = state.files.length = 0;
	vi.unstubAllGlobals();
});

it('a location ticks what is in it, and the preview shows its QR codes', async () => {
	const w = await open();
	expect(at(w, 'print').attributes('disabled')).toBeDefined();
	expect(state.asked).toEqual([]);
	await click(w, 'hall');
	expect(ticked(w)).toEqual(['hall', 'shelf 1', 'box', 'shelf 2']);
	await click(w, 'shelf 1');
	expect(ticked(w)).toEqual(['hall', 'shelf 2']);
	await click(w, 'van');
	expect(at(w, 'count').text()).toBe('3 labels on 1 sheet');
	// In the order of the tree, whatever was ticked first.
	expect(state.asked.at(-1)).toMatchObject({
		kind: 'location',
		ids: ['hall', 'shelf 2', 'van'],
		first: 14,
	});
	expect(
		at(w, 'preview')
			.findAll('img')
			.map((i) => i.attributes('src'))
	).toEqual(
		['hall', 'shelf 2', 'van'].map(
			(id) => `data:https://stock.example.com/q/l/${id}`
		)
	);
});

it('starts with what it was opened for and prints that', async () => {
	const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
		() => Promise.resolve(new Response('%PDF', { status: 200 }))
	);
	vi.stubGlobal('fetch', fetch);
	const w = await open({ kind: 'product', ids: ['p2', 'p9'] });
	expect(ticked(w)).toEqual(['Tea']);
	expect(at(w, 'count').text()).toBe('2 labels on 1 sheet');
	await at(w, 'format').setValue('roll62');
	await flushPromises();
	expect(at(w, 'count').text()).toBe('2 labels');
	expect(at(w, 'preview').findAll('img')).toHaveLength(1);
	await at(w, 'print').trigger('click');
	await vi.waitFor(() => expect(state.files).toHaveLength(1));
	expect(state.files[0]!.name).toBe('Labels Kitchen.pdf');
	const [url, init] = fetch.mock.calls[0]!;
	expect(url).toBe('/api/v1/spaces/s1/labels.pdf');
	expect(JSON.parse(init.body as string)).toEqual({
		kind: 'product',
		ids: ['p2', 'p9'],
		format: 'roll62',
		locale: 'en',
	});
	// The other kind keeps its own choice.
	await at(w, 'locations').trigger('click');
	await flushPromises();
	expect(ticked(w)).toEqual([]);
});

it('says why a PDF failed, and stops above 500', async () => {
	vi.stubGlobal('fetch', () =>
		Promise.resolve(Response.json({ code: 'RATE_LIMIT' }, { status: 429 }))
	);
	const w = await open({ kind: 'location', ids: ['van', 'deleted'] });
	expect(at(w, 'count').text()).toBe('1 label on 1 sheet');
	await at(w, 'print').trigger('click');
	await flushPromises();
	expect(w.text()).toContain(i18n.global.t('errors.RATE_LIMIT'));
	const many = Array.from({ length: 501 }, (_, i) => place(`bin ${i}`));
	const full = await open(
		{ kind: 'location', ids: many.map((l) => l.id) },
		many
	);
	expect(full.text()).toContain('At most 500 labels');
	expect(at(full, 'print').attributes('disabled')).toBeDefined();
});
