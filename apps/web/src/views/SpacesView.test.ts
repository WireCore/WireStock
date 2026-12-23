import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { createMemoryHistory, createRouter } from 'vue-router';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { beforeEach, expect, it, vi } from 'vitest';
import { i18n } from '../i18n';
import { operationName } from '../lib/testGql';
import { useContextStore } from '../stores/context';
import SpacesView from './SpacesView.vue';

const space = (
	id: string,
	name: string,
	owner: { kind: string; id: string; name: string },
	myRole = 'manager'
) => ({
	id,
	name,
	mode: 'household',
	modules: [],
	timezone: 'UTC',
	owner,
	myRole,
	readOnlyReason: null,
});
const ada = { kind: 'user', id: 'u1', name: 'Ada' };
let createError: Error | null = null;
const gql = vi.fn(
	(document: TypedDocumentNode, variables?: Record<string, unknown>) => {
		switch (operationName(document)) {
			case 'Me':
				return Promise.resolve({
					me: {
						id: 'u1',
						privateAccess: true,
						organizations: [
							{ role: 'admin', organization: { id: 'o1' } },
						],
					},
				});
			case 'Spaces':
				return Promise.resolve({
					spaces: variables?.organizationId
						? [
								space('s3', 'Depot', {
									kind: 'organization',
									id: 'o1',
									name: 'Acme',
								}),
							]
						: [
								space('s1', 'Kitchen', ada),
								space(
									's2',
									'Flat share',
									{ kind: 'user', id: 'u2', name: 'Mira' },
									'viewer'
								),
							],
				});
			case 'CreateSpace':
				return createError
					? Promise.reject(createError)
					: Promise.resolve({ createSpace: { id: 'new' } });
		}
		return Promise.resolve({});
	}
);
vi.mock('../lib/graphql', () => ({
	gql: (...a: Parameters<typeof gql>) => gql(...a),
}));

async function mountView() {
	const pinia = createPinia();
	setActivePinia(pinia);
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [
			{ path: '/', name: 'home', component: { template: '<i />' } },
			{ path: '/orgs', name: 'orgs', component: { template: '<i />' } },
			{
				path: '/spaces/:id',
				name: 'space',
				component: { template: '<i />' },
			},
			{
				path: '/spaces/:id/settings',
				name: 'space-settings',
				component: { template: '<i />' },
			},
			{
				path: '/spaces/:id/members',
				name: 'space-members',
				component: { template: '<i />' },
			},
		],
	});
	const wrapper = mount(SpacesView, {
		global: { plugins: [pinia, router, VueQueryPlugin, i18n] },
	});
	await flushPromises();
	return { wrapper, pinia };
}

beforeEach(() => {
	gql.mockClear();
	createError = null;
});

const group = (
	wrapper: Awaited<ReturnType<typeof mountView>>['wrapper'],
	key: string
) => wrapper.find(`[data-testid="spaces-${key}"]`);

it('groups own spaces and spaces shared with the user', async () => {
	const { wrapper } = await mountView();
	const mine = group(wrapper, 'mine');
	expect(mine.find('h2').text()).toBe('Your spaces');
	expect(mine.text()).toContain('Kitchen');
	expect(mine.text()).toContain('Household');
	expect(mine.text()).toContain('Manager');
	expect(mine.text()).not.toContain('Ada');
	const shared = group(wrapper, 'shared');
	expect(shared.find('h2').text()).toBe('Shared with you');
	expect(shared.text()).toContain('Flat share');
	expect(shared.text()).toContain('Household, by Mira');
	expect(shared.text()).toContain('Viewer');
	// The whole card opens the space.
	expect(mine.find('a').attributes('href')).toBe('/spaces/s1');
});

it('an organisation admin owns the spaces of the organisation', async () => {
	const { wrapper } = await mountView();
	useContextStore().select({
		kind: 'organization',
		id: 'o1',
		name: 'Acme',
		role: 'admin',
	});
	await flushPromises();
	expect(group(wrapper, 'mine').text()).toContain('Depot');
	expect(group(wrapper, 'shared').exists()).toBe(false);
	expect(gql).toHaveBeenLastCalledWith(expect.anything(), {
		organizationId: 'o1',
	});
});

it('the create form is always there, with the modes as radio cards', async () => {
	const { wrapper } = await mountView();
	const form = wrapper.find('[data-testid="space-form"]');
	const cards = form.findAll('[role="radio"], input[type="radio"]');
	expect(cards.length).toBeGreaterThanOrEqual(2);
	expect(form.text()).toContain('Household');
	expect(form.text()).toContain('Name, quantity, location and shelf life');
	expect(form.text()).toContain('Business');
	expect(form.text()).toContain('Storage places, vehicles and modules');
	await form.find('input').setValue('Garage');
	await form.trigger('submit');
	await flushPromises();
	const create = gql.mock.calls.find(
		([d]) => operationName(d) === 'CreateSpace'
	);
	expect(create?.[1]).toEqual({
		input: { name: 'Garage', mode: 'household', organizationId: undefined },
	});
	// Cleared for the next one.
	expect((form.find('input').element as HTMLInputElement).value).toBe('');
});

it('a full WireCloud plan shows a titled warning in the form', async () => {
	createError = Object.assign(new Error('x'), {
		code: 'WC-LIM',
		limit: 'spaces',
		max: 2,
	});
	const { wrapper } = await mountView();
	const form = wrapper.find('[data-testid="space-form"]');
	await form.find('input').setValue('Garage');
	await form.trigger('submit');
	await flushPromises();
	const alert = wrapper.find('[data-testid="space-form-error"]');
	expect(alert.text()).toContain('Limit reached');
	expect(alert.text()).toContain(
		'Your WireCloud plan allows at most 2 spaces.'
	);
});

it('a plain organisation member gets no create form', async () => {
	const { wrapper } = await mountView();
	useContextStore().select({
		kind: 'organization',
		id: 'o2',
		name: 'Other',
		role: 'member',
	});
	await flushPromises();
	expect(wrapper.find('[data-testid="new-space"]').exists()).toBe(false);
});
