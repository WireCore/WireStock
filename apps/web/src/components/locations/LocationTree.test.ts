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
