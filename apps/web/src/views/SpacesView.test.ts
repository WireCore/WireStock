import { DOMWrapper, flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { createMemoryHistory, createRouter } from 'vue-router';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { i18n } from '../i18n';
import { operationName } from '../lib/testGql';
import { useContextStore } from '../stores/context';
import { useSessionStore } from '../stores/session';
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
const meValue = {
	me: {
		id: 'u1',
		privateAccess: true,
		organizations: [{ role: 'admin', organization: { id: 'o1' } }],
	},
};
let meAnswer: () => Promise<unknown> = () => Promise.resolve(meValue);
const gql = vi.fn(
	(document: TypedDocumentNode, variables?: Record<string, unknown>) => {
		switch (operationName(document)) {
			case 'Me':
				return meAnswer();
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

async function mountView(wirecloud = false) {
	const pinia = createPinia();
	setActivePinia(pinia);
	if (wirecloud)
		useSessionStore().instance = {
			registration: 'invite',
			smtp: false,
			require2fa: false,
			locale: 'en',
			authMode: 'wirecloud',
		};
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
		global: {
			plugins: [
				pinia,
				router,
				[
					VueQueryPlugin,
					{
						queryClient: new QueryClient({
							defaultOptions: { queries: { retry: false } },
						}),
					},
				],
				i18n,
			],
		},
		attachTo: document.body,
	});
	await flushPromises();
	return { wrapper, pinia };
}

beforeEach(() => {
	gql.mockClear();
	createError = null;
	meAnswer = () => Promise.resolve(meValue);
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

const body = new DOMWrapper(document.body);
afterEach(() => {
	document.body.innerHTML = '';
});

// The create form lives in a dialog behind the "New space" button.
async function openForm(wrapper: { find: (s: string) => DOMWrapper<Element> }) {
	// Closing takes a moment.
	await vi.waitFor(() =>
		expect(body.find('[data-testid="space-form"]').exists()).toBe(false)
	);
	await wrapper.find('[data-testid="new-space"]').trigger('click');
	await flushPromises();
	return body.get('[data-testid="space-form"]');
}

it('the create dialog opens from a button, with the modes as radio cards', async () => {
	const { wrapper } = await mountView();
	const form = await openForm(wrapper);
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
	// Closed after creating.
	await vi.waitFor(() =>
		expect(body.find('[data-testid="space-form"]').exists()).toBe(false)
	);
});

it('cancel closes the dialog and clears the form', async () => {
	const { wrapper } = await mountView();
	let form = await openForm(wrapper);
	await form.find('input').setValue('Garage');
	const cancel = body
		.findAll('button')
		.find((b) => b.text() === i18n.global.t('common.cancel'));
	await cancel!.trigger('click');
	await flushPromises();
	form = await openForm(wrapper);
	expect((form.find('input').element as HTMLInputElement).value).toBe('');
});

it('a full WireCloud plan shows a titled warning in the form', async () => {
	createError = Object.assign(new Error('x'), {
		code: 'WC-LIM',
		limit: 'spaces',
		max: 2,
	});
	const { wrapper } = await mountView();
	const form = await openForm(wrapper);
	await form.find('input').setValue('Garage');
	await form.trigger('submit');
	await flushPromises();
	const alert = body.find('[data-testid="space-form-error"]');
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

it('the mode choice is a radio group named "Mode"', async () => {
	const { wrapper } = await mountView();
	const group = (await openForm(wrapper)).get('[role="radiogroup"]');
	const by = group.attributes('aria-labelledby');
	const name = by
		? body.get(`[id="${by}"]`).text()
		: group.attributes('aria-label');
	expect(name).toBe('Mode');
});

it('shows a loading state until the user is known, then an error if that fails', async () => {
	let fail: (e: Error) => void = () => {};
	meAnswer = () => new Promise((_, reject) => (fail = reject));
	const { wrapper } = await mountView();
	expect(wrapper.find('[role="status"]').text()).toContain('Loading spaces');
	expect(wrapper.text()).not.toContain('Kitchen');
	fail(Object.assign(new Error('x'), { code: 'INTERNAL' }));
	await vi.waitFor(() =>
		expect(wrapper.text()).toContain(i18n.global.t('errors.generic'))
	);
});

it('WireCloud: no create form until private access is known', async () => {
	let resolve: (v: unknown) => void = () => {};
	meAnswer = () => new Promise((r) => (resolve = r));
	const { wrapper } = await mountView(true);
	expect(wrapper.find('[data-testid="new-space"]').exists()).toBe(false);
	resolve(meValue);
	await flushPromises();
	expect(wrapper.find('[data-testid="new-space"]').exists()).toBe(true);
});
