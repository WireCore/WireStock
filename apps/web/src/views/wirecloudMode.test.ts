import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import type { Component } from 'vue';
import { createMemoryHistory, createRouter, RouterView } from 'vue-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '../i18n';
import { operationName } from '../lib/testGql';
import { useSessionStore } from '../stores/session';
import LoginView from './LoginView.vue';
import OrgsView from './OrgsView.vue';
import OrgView from './OrgView.vue';
import SpacesView from './SpacesView.vue';
import SpaceLayout from './space/SpaceLayout.vue';

const sso = vi.hoisted(() => vi.fn(() => Promise.resolve({ data: {} })));
const done = (data: unknown) => Promise.resolve({ data, error: null });
vi.mock('../lib/authClient', () => ({
	authClient: {
		getSession: vi.fn(async () => ({ data: null })),
		signIn: { sso },
		organization: {
			listMembers: vi.fn(() =>
				done({
					members: [
						{
							id: 'm1',
							userId: 'u2',
							role: 'member',
							user: { name: 'Bob', email: 'bob@example.org' },
						},
					],
				})
			),
			listInvitations: vi.fn(() => done([])),
			listTeams: vi.fn(() =>
				done([{ id: 't1', name: 'Cellar', organizationId: 'o1' }])
			),
			listTeamMembers: vi.fn(() => done([])),
		},
	},
}));

let privateAccess = true;
let readOnlyReason: string | null = null;
vi.mock('../lib/graphql', () => ({
	gql: vi.fn((document: TypedDocumentNode) => {
		const name = operationName(document);
		if (name === 'Me')
			return Promise.resolve({
				me: {
					id: 'u1',
					name: 'Ada',
					email: 'ada@example.org',
					isInstanceAdmin: false,
					twoFactorEnabled: false,
					privateAccess,
					locale: 'en',
					organizations: [
						{
							role: 'owner',
							organization: {
								id: 'o1',
								name: 'Acme',
								slug: 'acme',
							},
						},
					],
				},
			});
		const space = {
			id: 's1',
			name: 'Kitchen',
			mode: 'household',
			modules: [],
			timezone: 'UTC',
			owner: { kind: 'user', id: 'u1', name: 'Ada' },
			myRole: 'manager',
			readOnlyReason,
		};
		if (name === 'Space') return Promise.resolve({ space });
		if (name === 'Spaces') return Promise.resolve({ spaces: [space] });
		if (name === 'Locations') return Promise.resolve({ locations: [] });
		return Promise.resolve({
			stock: [],
			movements: [],
			movementUsers: [],
			shoppingList: [],
		});
	}),
}));

const stub = { template: '<i />' };
async function mountView(view: Component, path: string, wirecloud = true) {
	const pinia = createPinia();
	setActivePinia(pinia);
	useSessionStore().instance = {
		registration: 'invite',
		smtp: false,
		require2fa: false,
		locale: 'en',
		...(wirecloud && {
			authMode: 'wirecloud' as const,
			wirecloudUrl: 'https://wirecloud.test',
		}),
	};
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [
			{ path: '/', name: 'home', component: stub },
			{ path: '/login', name: 'login', component: view },
			{ path: '/orgs', name: 'orgs', component: view },
			{ path: '/orgs/:id', name: 'org', component: view },
			{
				path: '/spaces/:id/fields',
				name: 'space-fields',
				component: stub,
			},
			{
				path: '/spaces/:id',
				component: view,
				children: [
					{ path: '', name: 'space', component: stub },
					{ path: 'history', name: 'space-history', component: stub },
					{ path: 'labels', name: 'space-labels', component: stub },
					{ path: 'catalog', name: 'catalog', component: stub },
					{ path: 'members', name: 'space-members', component: stub },
					{
						path: 'settings',
						name: 'space-settings',
						component: stub,
					},
				],
			},
		],
	});
	await router.push(path);
	// The space layout renders its tab in a nested RouterView: mount it from the top one.
	const wrapper = mount(view === SpaceLayout ? RouterView : view, {
		global: { plugins: [pinia, router, VueQueryPlugin, i18n] },
	});
	await flushPromises();
	return wrapper;
}

beforeEach(() => {
	sso.mockClear();
	privateAccess = true;
	readOnlyReason = null;
});

describe('login', () => {
	it('shows only the WireCloud button and keeps returnTo', async () => {
		const w = await mountView(LoginView, '/login?to=%2Fconnect-mobile');
		expect(w.find('input[type="password"]').exists()).toBe(false);
		await w.find('[data-testid="wirecloud-signin"]').trigger('click');
		expect(sso).toHaveBeenCalledWith({
			providerId: 'wirecloud',
			callbackURL: '/connect-mobile',
		});
	});

	it('comes back to the question of a chat client', async () => {
		const to = '/connect-chat?request=Y2xpZW50X2lkPWE';
		const w = await mountView(
			LoginView,
			`/login?to=${encodeURIComponent(to)}`
		);
		await w.find('[data-testid="wirecloud-signin"]').trigger('click');
		expect(sso).toHaveBeenCalledWith({
			providerId: 'wirecloud',
			callbackURL: to,
		});
	});

	it('goes straight on to WireCloud from the app connect link', async () => {
		const to = '/connect-mobile?challenge=c&state=s1&redirect=x';
		await mountView(LoginView, `/login?to=${encodeURIComponent(to)}`);
		expect(sso).toHaveBeenCalledWith({
			providerId: 'wirecloud',
			callbackURL: to,
		});
		expect(sessionStorage.getItem('wirestock.connectSignIn')).toBe('s1');
	});

	it('starts that sign-in only once per link and tab', async () => {
		const to = '/connect-mobile?challenge=c&state=s2&redirect=x';
		await mountView(LoginView, `/login?to=${encodeURIComponent(to)}`);
		expect(sso).toHaveBeenCalledTimes(1);
		const w = await mountView(
			LoginView,
			`/login?to=${encodeURIComponent(to)}`
		);
		expect(sso).toHaveBeenCalledTimes(1);
		expect(w.find('[data-testid="wirecloud-signin"]').exists()).toBe(true);
	});

	it('stays on the page when that sign-in failed', async () => {
		const to = '/connect-mobile?challenge=c&state=s1&redirect=x';
		const w = await mountView(
			LoginView,
			`/login?sso_error=no_grant&to=${encodeURIComponent(to)}`
		);
		expect(sso).not.toHaveBeenCalled();
		expect(w.text()).toContain('no access to WireStock');
	});

	it('shows a text per known reason and never the raw value', async () => {
		let w = await mountView(LoginView, '/login?sso_error=no_grant');
		expect(w.text()).toContain('no access to WireStock');
		w = await mountView(LoginView, '/login?sso_error=<b>evil</b>');
		expect(w.text()).toContain('sign-in failed');
		expect(w.text()).not.toContain('evil');
	});

	it('titles the error and shows no passkey or divider', async () => {
		const w = await mountView(LoginView, '/login?sso_error=mfa_required');
		expect(w.text()).toContain('Sign-in failed');
		expect(w.text()).not.toContain('Passkey');
	});

	it('local mode keeps the password form', async () => {
		vi.stubGlobal('PublicKeyCredential', class {});
		const w = await mountView(LoginView, '/login', false);
		expect(w.text()).toContain('Sign in with a passkey');
		expect(w.find('input[type="password"]').exists()).toBe(true);
		expect(w.find('[data-testid="wirecloud-signin"]').exists()).toBe(false);
	});
});

describe('organisations are read-only', () => {
	it('list: no create form, link to WireCloud', async () => {
		const w = await mountView(OrgsView, '/orgs');
		expect(w.find('form').exists()).toBe(false);
		expect(w.find('a[href="https://wirecloud.test"]').text()).toBe(
			'Manage in WireCloud'
		);
	});

	it('detail: no invite, role or remove controls', async () => {
		const w = await mountView(OrgView, '/orgs/o1');
		expect(w.text()).toContain('Bob');
		expect(w.find('form').exists()).toBe(false);
		expect(w.find('select').exists()).toBe(false);
		expect(w.text()).not.toContain('Delete team');
		expect(w.text()).not.toContain('Remove');
		expect(w.find('h1').text()).toBe('Acme');
		const managed = w.get('[data-testid="wirecloud-managed"]');
		expect(managed.text()).toContain('Managed in WireCloud');
		expect(managed.find('a[href="https://wirecloud.test"]').text()).toBe(
			'Manage in WireCloud'
		);
		// The role as text, the teams as panels without actions.
		expect(w.get('[data-testid="org-member"]').text()).toContain('Member');
		expect(w.find('[data-testid="team"]').text()).toContain('Cellar');
		expect(w.find('[data-testid="team"] button').exists()).toBe(false);
	});

	it('local mode still shows the create form', async () => {
		const w = await mountView(OrgsView, '/orgs', false);
		expect(w.find('form').exists()).toBe(true);
	});
});

describe('spaces', () => {
	it('no personal space creation without private access', async () => {
		privateAccess = false;
		const w = await mountView(SpacesView, '/');
		expect(w.find('[data-testid="new-space"]').exists()).toBe(false);
		expect(w.text()).toContain(
			'Personal spaces need private access in WireCloud'
		);
		expect(w.text()).toContain('Existing spaces stay readable');
		expect(w.find('a[href="https://wirecloud.test"]').text()).toBe(
			'Manage in WireCloud'
		);
	});

	it('creation stays with private access', async () => {
		const w = await mountView(SpacesView, '/');
		expect(w.find('[data-testid="new-space"]').exists()).toBe(true);
	});

	it('a read-only space shows a banner and no booking button', async () => {
		readOnlyReason = 'SUSPENDED';
		const w = await mountView(SpaceLayout, '/spaces/s1');
		expect(w.text()).toContain('organisation is suspended');
		expect(w.find('[data-testid="book-receive"]').exists()).toBe(false);
		readOnlyReason = 'PRIVATE_ACCESS';
		const p = await mountView(SpaceLayout, '/spaces/s1');
		expect(p.text()).toContain('no private access');
	});
});
