import { flushPromises, mount } from '@vue/test-utils';
import { VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { expect, it, vi } from 'vitest';
import { i18n } from '../../i18n';
import { operationName } from '../../lib/testGql';
import LocationTree from './LocationTree.vue';

const calls = vi.hoisted(() => ({ moves: [] as Record<string, unknown>[] }));
vi.mock('../../lib/graphql', () => ({
	gql: vi.fn(
		(
			document: TypedDocumentNode,
			vars: { input: Record<string, unknown> }
		) => {
			if (operationName(document) === 'MoveLocation')
				calls.moves.push(vars.input);
			return Promise.resolve({ moveLocation: { id: 'c1' } });
		}
	),
}));

const loc = (
	id: string,
	name: string,
	parent: string | null,
	movable = false
) => ({
	id,
	name,
	parent: parent ? { id: parent } : null,
	path: [],
	movable,
	type: movable ? 'container' : 'room',
	revision: 1,
});
const locations = [
	loc('r1', 'House', null),
	loc('r2', 'Garage', null),
	loc('s1', 'Kitchen', 'r1'),
	loc('c1', 'Box', 's1', true),
];

it('location tree shows nested locations and moves a container', async () => {
	const wrapper = mount(LocationTree, {
		props: { spaceId: 's', locations, role: 'member', selected: null },
		global: { plugins: [VueQueryPlugin, i18n] },
	});
	const text = wrapper.text();
	for (const name of ['All places', 'House', 'Kitchen', 'Box', 'Garage'])
		expect(text).toContain(name);
	expect(wrapper.find('[data-testid="move-r1"]').exists()).toBe(false);
	await wrapper.find('[data-testid="move-c1"]').trigger('click');
	await wrapper.find('[data-testid="move-target"]').setValue('r2');
	await wrapper.find('[data-testid="move-confirm"]').trigger('click');
	await flushPromises();
	expect(calls.moves[0]).toMatchObject({ id: 'c1', toParentId: 'r2' });
	expect(calls.moves[0]!.movementId as string).toMatch(/^[0-9a-f-]{36}$/);
});

function mountTree(role: string, selected: string | null = null) {
	return mount(LocationTree, {
		props: { spaceId: 's', locations, role, selected },
		global: { plugins: [VueQueryPlugin, i18n] },
	});
}

it('a second container move sends a new movement id', async () => {
	calls.moves.length = 0;
	const wrapper = mountTree('member');
	for (let i = 0; i < 2; i++) {
		await wrapper.find('[data-testid="move-c1"]').trigger('click');
		await wrapper.find('[data-testid="move-target"]').setValue('r2');
		await wrapper.find('[data-testid="move-confirm"]').trigger('click');
		await flushPromises();
	}
	expect(calls.moves).toHaveLength(2);
	expect(calls.moves[0]!.movementId).not.toBe(calls.moves[1]!.movementId);
});

it('editing another location shows its values', async () => {
	const wrapper = mountTree('manager');
	await wrapper.find('[data-testid="edit-s1"]').trigger('click');
	expect((wrapper.find('form input').element as HTMLInputElement).value).toBe(
		'Kitchen'
	);
	await wrapper.find('[data-testid="edit-r2"]').trigger('click');
	expect((wrapper.find('form input').element as HTMLInputElement).value).toBe(
		'Garage'
	);
});

it('on a narrow screen the selected location offers edit and move', async () => {
	const wrapper = mountTree('manager', 'c1');
	expect(wrapper.find('[data-testid="sel-edit"]').exists()).toBe(true);
	expect(wrapper.find('[data-testid="sel-move"]').exists()).toBe(true);
	const plain = mountTree('manager', 'r1');
	expect(plain.find('[data-testid="sel-edit"]').exists()).toBe(true);
	expect(plain.find('[data-testid="sel-move"]').exists()).toBe(false);
	await wrapper.find('[data-testid="sel-edit"]').trigger('click');
	expect((wrapper.find('form input').element as HTMLInputElement).value).toBe(
		'Box'
	);
});
