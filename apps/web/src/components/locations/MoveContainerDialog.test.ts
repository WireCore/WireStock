import { DOMWrapper, flushPromises, mount } from '@vue/test-utils';
import { VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { i18n } from '../../i18n';
import { operationName } from '../../lib/testGql';
import type { LocationRow } from '../../lib/stock';
import MoveContainerDialog from './MoveContainerDialog.vue';

type Call = { name: string; vars: Record<string, unknown> };
const calls = vi.hoisted(() => [] as Call[]);
let failFirst = false;
vi.mock('../../lib/graphql', () => ({
	gql: vi.fn((document: TypedDocumentNode, vars: Record<string, unknown>) => {
		const name = operationName(document);
		calls.push({ name, vars });
		if (name === 'Stock')
			// Three stock rows of two products.
			return Promise.resolve({
				stock: [
					{ id: '1', product: { id: 'p1' } },
					{ id: '2', product: { id: 'p1' } },
					{ id: '3', product: { id: 'p2' } },
				],
			});
		if (
			name === 'MoveLocation' &&
			failFirst &&
			calls.filter((c) => c.name === name).length === 1
		)
			return Promise.reject(
				Object.assign(new Error('x'), { code: 'INTERNAL' })
			);
		return Promise.resolve({ moveLocation: { id: 'b', revision: 2 } });
	}),
}));

const loc = (
	id: string,
	name: string,
	path: { id: string; name: string }[],
	movable = false
): LocationRow => ({
	id,
	name,
	type: movable ? 'container' : 'room',
	movable,
	revision: 1,
	parent: path.length ? { id: path[path.length - 1]!.id } : null,
	path,
});
const hall = loc('h', 'Hall', []);
const shelf = loc('s', 'Shelf 1', [{ id: 'h', name: 'Hall' }]);
const box = loc('b', 'Toolbox 3', [{ id: 'h', name: 'Hall' }], true);
const inBox = loc('i', 'Tray', [
	{ id: 'h', name: 'Hall' },
	{ id: 'b', name: 'Toolbox 3' },
]);
const locations = [hall, shelf, box, inBox];

const body = new DOMWrapper(document.body);
const field = (testId: string) => body.get(`[data-testid="${testId}"]`);
const moves = () => calls.filter((c) => c.name === 'MoveLocation');

async function open() {
	const wrapper = mount(MoveContainerDialog, {
		props: { spaceId: 's', locations, container: box },
		global: { plugins: [VueQueryPlugin, i18n] },
		attachTo: document.body,
	});
	await flushPromises();
	return wrapper;
}

beforeEach(() => {
	calls.length = 0;
	failFirst = false;
});
afterEach(() => {
	document.body.innerHTML = '';
});

it('names the container and how many products move along', async () => {
	await open();
	const dialog = body.get('[role="dialog"]');
	expect(dialog.text()).toContain('Move Toolbox 3');
	expect(dialog.text()).toContain(
		'The container moves with all its contents: 2 items.'
	);
	expect(calls.find((c) => c.name === 'Stock')!.vars).toEqual({
		spaceId: 's',
		locationId: 'b',
	});
	expect((field('move-from').element as HTMLInputElement).value).toBe('Hall');
	expect((field('move-from').element as HTMLInputElement).disabled).toBe(
		true
	);
});

it('offers every target except the container and what is inside it', async () => {
	const wrapper = await open();
	expect(
		field('move-target')
			.findAll('option')
			.map((o) => o.text())
	).toEqual(['Top level', 'Hall', 'Hall / Shelf 1']);
	await field('move-target').setValue('s');
	await field('move-confirm').trigger('click');
	await flushPromises();
	expect(moves()[0]!.vars.input).toMatchObject({ id: 'b', toParentId: 's' });
	expect(moves()[0]!.vars.input).toHaveProperty(
		'movementId',
		expect.stringMatching(/^[0-9a-f-]{36}$/)
	);
	expect(wrapper.emitted('done')).toHaveLength(1);
});

it('a failed move shows a titled alert; the retry sends the same movement id', async () => {
	failFirst = true;
	await open();
	await field('move-target').setValue('');
	await field('move-confirm').trigger('click');
	await flushPromises();
	expect(body.text()).toContain('Moving failed');
	await field('move-confirm').trigger('click');
	await flushPromises();
	expect(moves()).toHaveLength(2);
	expect(moves()[1]!.vars.input).toMatchObject({ toParentId: null });
	expect((moves()[0]!.vars.input as { movementId: string }).movementId).toBe(
		(moves()[1]!.vars.input as { movementId: string }).movementId
	);
});
