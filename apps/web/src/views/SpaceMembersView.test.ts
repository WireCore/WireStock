import { flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { createMemoryHistory, createRouter } from 'vue-router';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { expect, it, vi } from 'vitest';
import { i18n } from '../i18n';
import { operationName } from '../lib/testGql';
import SpaceMembersView from './SpaceMembersView.vue';

let role = 'manager';
let ownerKind = 'user';
let readOnlyReason: string | null = null;
let grants: unknown[] = [];
const gql = vi.fn<(d: TypedDocumentNode, v?: unknown) => Promise<unknown>>(
	(document) => {
		switch (operationName(document)) {
			case 'Space':
				return Promise.resolve({
					space: {
						id: 's1',
						name: 'Kitchen',
						mode: 'household',
						modules: [],
						timezone: 'UTC',
						owner: { kind: ownerKind, id: 'u1', name: 'Ada' },
						myRole: role,
						readOnlyReason,
					},
				});
			case 'SpaceGrants':
				return Promise.resolve({ spaceGrants: grants });
			case 'SpaceInvites':
				return Promise.resolve({
					spaceInvites: [
						{
							id: 'i1',
							email: 'bob@example.org',
							role: 'member',
							expiresAt: '2030-01-01T00:00:00.000Z',
							link: 'http://localhost/register?invite=abc',
						},
					],
				});
			default:
				return Promise.resolve({});
		}
	}
);
vi.mock('../lib/graphql', () => ({
	gql: (...a: Parameters<typeof gql>) => gql(...a),
}));
const listTeams = vi.fn(() =>
	Promise.resolve({ data: [{ id: 't1', name: 'Crew' }], error: null })
);
vi.mock('../lib/authClient', () => ({
	authClient: {
		organization: {
			listTeams: (...a: unknown[]) => listTeams(...(a as [])),
		},
	},
}));

async function mountView(queryClient?: QueryClient) {
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [
			{
				path: '/spaces/:id/members',
				component: SpaceMembersView,
			},
		],
	});
	await router.push('/spaces/s1/members');
	const wrapper = mount(SpaceMembersView, {
		global: {
			plugins: [
				createPinia(),
				router,
				[VueQueryPlugin, { queryClient }],
				i18n,
			],
		},
	});
	await flushPromises();
	return wrapper;
}

// "Share with" is a segmented control: E-mail address | Team.
async function chooseTeam(wrapper: Awaited<ReturnType<typeof mountView>>) {
	await wrapper.find('input[value="team"]').trigger('click');
	await flushPromises();
}

it('lists people with avatar, e-mail and a named role select, and teams with a tile', async () => {
	role = 'manager';
	grants = [
		{
			id: 'g1',
			role: 'member',
			user: { id: 'u2', name: 'Paul Brandt', email: 'paul@example.org' },
			team: null,
		},
		{
			id: 'g2',
			role: 'viewer',
			user: null,
			team: { id: 't1', name: 'Crew' },
		},
	];
	const wrapper = await mountView();
	const [paul, crew] = wrapper.findAll('[data-testid="grant"]');
	expect(paul!.text()).toContain('PB');
	expect(paul!.text()).toContain('Paul Brandt');
	expect(paul!.text()).toContain('paul@example.org');
	expect(paul!.find('select').attributes('aria-label')).toBe(
		'Role of Paul Brandt'
	);
	expect(crew!.text()).toContain('Crew');
	expect(crew!.text()).toContain('Team');
	gql.mockClear();
	await paul!.find('select').setValue('manager');
	await flushPromises();
	expect(
		gql.mock.calls.find(
			([d]) => operationName(d) === 'UpdateSpaceGrant'
		)?.[1]
	).toEqual({ id: 'g1', role: 'manager' });
	await crew!.find('button').trigger('click');
	await flushPromises();
	expect(
		gql.mock.calls.find(
			([d]) => operationName(d) === 'RevokeSpaceGrant'
		)?.[1]
	).toEqual({ id: 'g2' });
	grants = [];
});

it('the share form explains the roles', async () => {
	role = 'manager';
	const wrapper = await mountView();
	const text = wrapper.find('form').text();
	expect(text).toContain('Sees the stock.');
	expect(text).toContain('Books and keeps the shopping list.');
	expect(text).toContain('Maintains locations, catalog, modules and access.');
});

it('a member of the space gets neither the list nor role or revoke controls', async () => {
	role = 'member';
	grants = [
		{
			id: 'g1',
			role: 'member',
			user: { id: 'u2', name: 'Paul', email: 'paul@example.org' },
			team: null,
		},
	];
	gql.mockClear();
	const wrapper = await mountView();
	expect(wrapper.find('[data-testid="grant"]').exists()).toBe(false);
	expect(wrapper.find('select').exists()).toBe(false);
	expect(wrapper.text()).toContain('Only managers');
	expect(
		gql.mock.calls.some(([d]) => operationName(d) === 'SpaceGrants')
	).toBe(false);
	grants = [];
});

it('shows a copy link for an invite without SMTP', async () => {
	role = 'manager';
	const wrapper = await mountView();
	const link = wrapper.find<HTMLInputElement>('[data-testid="invite-link"]');
	expect(link.element.value).toBe('http://localhost/register?invite=abc');
});

it('a manager of a read-only space gets no share, role or revoke controls', async () => {
	role = 'manager';
	readOnlyReason = 'SUSPENDED';
	const wrapper = await mountView();
	expect(wrapper.find('form').exists()).toBe(false);
	expect(wrapper.find('select').exists()).toBe(false);
	expect(wrapper.find('button').exists()).toBe(false);
	expect(wrapper.text()).not.toContain('Only managers');
	readOnlyReason = null;
});

it('viewer sees no share button', async () => {
	role = 'viewer';
	const wrapper = await mountView();
	expect(wrapper.find('[data-testid="share"]').exists()).toBe(false);
});

it('sharing with a team sends the preselected team', async () => {
	role = 'manager';
	ownerKind = 'organization';
	const wrapper = await mountView();
	await chooseTeam(wrapper);
	gql.mockClear();
	await wrapper.find('form').trigger('submit');
	await flushPromises();
	const share = gql.mock.calls.find(
		([d]) => operationName(d) === 'ShareSpace'
	);
	expect(share?.[1]).toEqual({
		spaceId: 's1',
		input: { teamId: 't1', role: 'member' },
	});
	ownerKind = 'user';
});

it('preselects the first team when teams are already cached', async () => {
	role = 'manager';
	ownerKind = 'organization';
	const queryClient = new QueryClient();
	queryClient.setQueryData(['space', 's1'], {
		space: {
			id: 's1',
			name: 'Kitchen',
			mode: 'household',
			modules: [],
			timezone: 'UTC',
			owner: { kind: 'organization', id: 'u1', name: 'Ada' },
			myRole: 'manager',
		},
	});
	queryClient.setQueryData(
		['space-teams', 's1'],
		[{ id: 't1', name: 'Crew' }]
	);
	const wrapper = await mountView(queryClient);
	await chooseTeam(wrapper);
	gql.mockClear();
	await wrapper.find('form').trigger('submit');
	await flushPromises();
	const share = gql.mock.calls.find(
		([d]) => operationName(d) === 'ShareSpace'
	);
	expect(share?.[1]).toEqual({
		spaceId: 's1',
		input: { teamId: 't1', role: 'member' },
	});
	ownerKind = 'user';
});

it('explains that an org space is shared with org members only', async () => {
	role = 'manager';
	ownerKind = 'organization';
	const wrapper = await mountView();
	gql.mockImplementationOnce(() =>
		Promise.reject(Object.assign(new Error('x'), { code: 'VALIDATION' }))
	);
	await wrapper.find('input[type="email"]').setValue('bob@example.org');
	await wrapper.find('form').trigger('submit');
	await flushPromises();
	expect(wrapper.text()).toContain(i18n.global.t('spaces.orgMembersOnly'));
	ownerKind = 'user';
});
