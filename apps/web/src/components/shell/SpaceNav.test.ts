import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { createMemoryHistory, createRouter } from 'vue-router';
import { beforeEach, expect, it, vi } from 'vitest';
import { i18n } from '../../i18n';
import { operationName } from '../../lib/testGql';
import { useContextStore } from '../../stores/context';
import SpaceNav from './SpaceNav.vue';

const state = vi.hoisted(() => ({
	admin: false,
	role: 'member',
	readOnlyReason: null as string | null,
	spaceCalls: [] as (string | undefined)[],
}));
const space = (id: string, name: string, owner = 'personal') => ({
	id,
	name,
	mode: 'household',
	myRole: state.role,
	readOnlyReason: state.readOnlyReason,
	owner: { kind: owner, id: owner, name: owner },
});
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
vi.mock('../../lib/graphql', () => ({
	gql: vi.fn((document: TypedDocumentNode, vars?: Record<string, string>) => {
		const name = operationName(document);
		if (name === 'Me')
			return Promise.resolve({
				me: { id: 'u1', isInstanceAdmin: state.admin },
			});
		if (name === 'Spaces') {
			state.spaceCalls.push(vars?.organizationId);
			return Promise.resolve({
				spaces: vars?.organizationId
					? [space('b1', 'Warehouse', 'o1')]
					: [space('s1', 'Home'), space('s2', 'Cabin')],
			});
		}
		if (name === 'Space')
			return Promise.resolve({
				space:
					vars?.id === 'b1'
						? space('b1', 'Warehouse', 'o1')
						: space(
								vars!.id!,
								vars!.id === 's1' ? 'Home' : 'Cabin'
							),
			});
		if (name === 'Locations')
			return Promise.resolve({
				locations:
					vars?.spaceId === 's1'
						? [
								loc('k', 'Kitchen', null),
								loc('f', 'Fridge', 'k'),
								loc('bag', 'Cool bag', 'k', true),
							]
						: [loc('x', 'Attic', null)],
			});
		return Promise.reject(new Error(`unexpected ${name}`));
	}),
}));

async function mountNav(path: string) {
	const pinia = createPinia();
	setActivePinia(pinia);
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [
			{ path: '/', name: 'home', component: {} },
			{ path: '/spaces/:id', name: 'space', component: {} },
			{
				path: '/spaces/:id/locations/:locationId',
				name: 'space-location',
				component: {},
			},
			{ path: '/orgs', name: 'orgs', component: {} },
			{ path: '/settings', name: 'settings', component: {} },
			{ path: '/admin', name: 'admin', component: {} },
		],
	});
	await router.push(path);
	const wrapper = mount(SpaceNav, {
		global: { plugins: [pinia, router, VueQueryPlugin, i18n] },
	});
	await flushPromises();
	return { wrapper, router };
}

const linkTexts = (wrapper: Awaited<ReturnType<typeof mountNav>>['wrapper']) =>
	wrapper.findAll('a').map((a) => a.text());

beforeEach(() => {
	state.admin = false;
	state.role = 'member';
	state.readOnlyReason = null;
	state.spaceCalls.length = 0;
});

it('lists the spaces of the chosen context', async () => {
	const { wrapper } = await mountNav('/');
	expect(wrapper.text()).toContain('Spaces');
	// Not the name of the navbar landmark around it ("Spaces and locations").
	expect(wrapper.get('nav').attributes('aria-label')).toBe('Spaces');
	expect(linkTexts(wrapper)).toEqual([
		'Home',
		'Cabin',
		'New space',
		'Organisations',
		'Settings',
	]);

	useContextStore().select({
		kind: 'organization',
		id: 'o1',
		name: 'Acme',
		role: 'admin',
	});
	await flushPromises();
	expect(state.spaceCalls).toEqual([undefined, 'o1']);
	expect(linkTexts(wrapper).slice(0, 2)).toEqual(['Warehouse', 'New space']);
});

it('no "New space" for a plain organisation member', async () => {
	const { wrapper } = await mountNav('/');
	useContextStore().select({
		kind: 'organization',
		id: 'o1',
		name: 'Acme',
		role: 'member',
	});
	await flushPromises();
	expect(linkTexts(wrapper)).not.toContain('New space');
});

it('the current space expands into its location tree', async () => {
	const { wrapper } = await mountNav('/spaces/s1/locations/f');
	expect(linkTexts(wrapper).slice(0, 5)).toEqual([
		'Home',
		'Kitchen',
		'Fridge',
		'Cool bag',
		'Cabin',
	]);
	const home = wrapper.get('a[href="/spaces/s1"]');
	expect(home.attributes('aria-expanded')).toBe('true');
	expect(
		wrapper.get('a[href="/spaces/s2"]').attributes('aria-expanded')
	).toBe('false');
	const fridge = wrapper.get('a[href="/spaces/s1/locations/f"]');
	expect(fridge.attributes('aria-current')).toBe('page');
	expect(home.attributes('aria-current')).toBeUndefined();
	expect(wrapper.text()).not.toContain('Attic');
});

it('only movable locations get the move button', async () => {
	const { wrapper } = await mountNav('/spaces/s1');
	const moves = wrapper.findAll('[data-testid^="move-"]');
	expect(moves.map((b) => b.attributes('aria-label'))).toEqual([
		'Move Cool bag with its contents',
	]);
});

it('a space opened from another context still shows', async () => {
	const { wrapper } = await mountNav('/spaces/b1');
	expect(linkTexts(wrapper).slice(0, 3)).toEqual([
		'Home',
		'Cabin',
		'Warehouse',
	]);
});

it('administration only for instance admins', async () => {
	const { wrapper } = await mountNav('/');
	expect(linkTexts(wrapper)).not.toContain('Administration');
	state.admin = true;
	const admin = await mountNav('/');
	expect(linkTexts(admin.wrapper)).toContain('Administration');
});

it('a read-only space has no move, edit or new-place controls', async () => {
	state.role = 'manager';
	let { wrapper } = await mountNav('/spaces/s1');
	expect(wrapper.find('[data-testid="new-location"]').exists()).toBe(true);
	state.readOnlyReason = 'SUSPENDED';
	({ wrapper } = await mountNav('/spaces/s1'));
	expect(linkTexts(wrapper)).toContain('Fridge');
	expect(wrapper.find('[data-testid^="move-"]').exists()).toBe(false);
	expect(wrapper.find('[data-testid^="edit-"]').exists()).toBe(false);
	expect(wrapper.find('[data-testid="new-location"]').exists()).toBe(false);
});
