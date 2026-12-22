import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils';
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

function mountTree(role: string, selected: string | null = null) {
	return mount(LocationTree, {
		props: { spaceId: 's', locations, role, selected },
		global: {
			plugins: [VueQueryPlugin, i18n],
			stubs: { RouterLink: RouterLinkStub },
		},
	});
}

it('location tree links nested locations and moves a container', async () => {
	const wrapper = mountTree('member', 's1');
	const links = wrapper.findAllComponents(RouterLinkStub);
	expect(links.map((l) => l.text())).toEqual([
		'House',
		'Kitchen',
		'Box',
		'Garage',
	]);
	expect(links[1]!.props('to')).toEqual({
		name: 'space',
		params: { id: 's' },
		query: { location: 's1' },
	});
	expect(links[1]!.attributes('aria-current')).toBe('page');
	expect(links[0]!.attributes('aria-current')).toBeUndefined();
	// Indented 16 px per level below the space row.
	expect(links[2]!.attributes('style')).toContain(
		'padding-inline-start: 68px'
	);
	// Only movable containers get the move button, with the design's name.
	expect(wrapper.findAll('[data-testid^="move-"]')).toHaveLength(1);
	const move = wrapper.get('[data-testid="move-c1"]');
	expect(move.attributes('aria-label')).toBe('Move Box with its contents');
	await move.trigger('click');
	await wrapper.find('[data-testid="move-target"]').setValue('r2');
	await wrapper.find('[data-testid="move-confirm"]').trigger('click');
	await flushPromises();
	expect(calls.moves[0]).toMatchObject({ id: 'c1', toParentId: 'r2' });
	expect(calls.moves[0]!.movementId as string).toMatch(/^[0-9a-f-]{36}$/);
});

it('only managers get "New location" and edit buttons', () => {
	const member = mountTree('member');
	expect(member.find('[data-testid="new-location"]').exists()).toBe(false);
	expect(member.find('[data-testid^="edit-"]').exists()).toBe(false);
	const manager = mountTree('manager');
	expect(manager.get('[data-testid="new-location"]').text()).toBe(
		'New location'
	);
	expect(manager.findAll('[data-testid^="edit-"]')).toHaveLength(4);
});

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
