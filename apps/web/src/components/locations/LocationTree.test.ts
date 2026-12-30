import {
	DOMWrapper,
	flushPromises,
	mount,
	RouterLinkStub,
} from '@vue/test-utils';
import { VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { afterEach, expect, it, vi } from 'vitest';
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
			if (operationName(document) === 'Stock')
				return Promise.resolve({ stock: [] });
			return Promise.resolve({ moveLocation: { id: 'c1', revision: 2 } });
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
		props: { spaceId: 's', spaceName: 'Home', locations, role, selected },
		global: {
			plugins: [VueQueryPlugin, i18n],
			stubs: { RouterLink: RouterLinkStub },
		},
		attachTo: document.body,
	});
}

const body = new DOMWrapper(document.body);
afterEach(() => {
	document.body.innerHTML = '';
});

it('location tree links nested locations and moves a container in a dialog', async () => {
	const wrapper = mountTree('member', 's1');
	const links = wrapper.findAllComponents(RouterLinkStub);
	expect(links.map((l) => l.text())).toEqual([
		'House',
		'Kitchen',
		'Box',
		'Garage',
	]);
	expect(links[1]!.props('to')).toEqual({
		name: 'space-location',
		params: { id: 's', locationId: 's1' },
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
	await flushPromises();
	expect(body.get('[role="dialog"]').text()).toContain('Move Box');
	await body.get('[data-testid="move-target"]').setValue('r2');
	await body.get('[data-testid="move-confirm"]').trigger('click');
	await flushPromises();
	expect(calls.moves[0]).toMatchObject({ id: 'c1', toParentId: 'r2' });
	await vi.waitFor(() =>
		expect(body.find('[role="dialog"]').exists()).toBe(false)
	);
});

it('only managers get "New location"; no row has an edit button', () => {
	const member = mountTree('member');
	expect(member.find('[data-testid="new-location"]').exists()).toBe(false);
	const manager = mountTree('manager');
	expect(manager.get('[data-testid="new-location"]').text()).toBe(
		'New location'
	);
	expect(manager.find('[data-testid^="edit-"]').exists()).toBe(false);
});

it('viewers cannot move containers', () => {
	expect(mountTree('viewer').find('[data-testid^="move-"]').exists()).toBe(
		false
	);
});

it('"New location" opens the create dialog below the selected location', async () => {
	const wrapper = mountTree('manager', 's1');
	await wrapper.get('[data-testid="new-location"]').trigger('click');
	await flushPromises();
	expect(body.get('[role="dialog"]').text()).toContain(
		'New location in Home'
	);
	expect(
		(
			body.get('[data-testid="location-parent"]')
				.element as HTMLSelectElement
		).value
	).toBe('s1');
});
