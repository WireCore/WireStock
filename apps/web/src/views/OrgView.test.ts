import { DOMWrapper, flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { createMemoryHistory, createRouter } from 'vue-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { i18n } from '../i18n';
import OrgView from './OrgView.vue';

const bob = {
	id: 'm1',
	userId: 'u2',
	role: 'member',
	user: { name: 'Bob', email: 'bob@example.org' },
};
const ada = {
	id: 'm0',
	userId: 'u1',
	role: 'owner',
	user: { name: 'Ada', email: 'ada@example.org' },
};
const state = vi.hoisted(() => ({
	members: [] as unknown[],
	confirmed: true,
	failRole: false,
	spaces: [] as unknown[],
}));
vi.mock('@wirecore/wirelayer-vue', async (importOriginal) => ({
	...(await importOriginal<typeof import('@wirecore/wirelayer-vue')>()),
	confirm: vi.fn(() => Promise.resolve(state.confirmed)),
}));
const org = vi.hoisted(() => {
	const done = (data: unknown) => Promise.resolve({ data, error: null });
	return {
		listMembers: vi.fn(() => done({ members: state.members })),
		listInvitations: vi.fn(() =>
			done([
				{
					id: 'inv0',
					email: 'old@example.org',
					role: 'admin',
					status: 'pending',
				},
			])
		),
		listTeams: vi.fn(() => done([])),
		listTeamMembers: vi.fn(() => done([])),
		inviteMember: vi.fn(() => done({ id: 'inv1' })),
		updateMemberRole: vi.fn(() =>
			state.failRole
				? Promise.resolve({ data: null, error: { code: 'FORBIDDEN' } })
				: done({})
		),
		removeMember: vi.fn(() => done({})),
		cancelInvitation: vi.fn(() => done({})),
	};
});
vi.mock('../lib/authClient', () => ({ authClient: { organization: org } }));
vi.mock('../lib/graphql', () => ({
	gql: vi.fn(() =>
		Promise.resolve({
			spaces: state.spaces,
			me: {
				id: 'u1',
				name: 'Ada',
				email: 'ada@example.org',
				isInstanceAdmin: false,
				twoFactorEnabled: true,
				organizations: [
					{
						role: 'owner',
						organization: { id: 'o1', name: 'Acme', slug: 'acme' },
					},
				],
			},
		})
	),
}));

async function mountView() {
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [
			{ path: '/orgs/:id', component: OrgView },
			{
				path: '/spaces/:id/fields',
				name: 'space-fields',
				component: { template: '<i />' },
			},
		],
	});
	await router.push('/orgs/o1');
	const wrapper = mount(OrgView, {
		global: { plugins: [createPinia(), router, VueQueryPlugin, i18n] },
		attachTo: document.body,
	});
	await flushPromises();
	return wrapper;
}

const body = new DOMWrapper(document.body);
beforeEach(() => {
	state.members = [bob];
	state.confirmed = true;
	state.failRole = false;
	state.spaces = [];
	vi.clearAllMocks();
});
afterEach(() => {
	document.body.innerHTML = '';
});
const rowOf = (wrapper: Awaited<ReturnType<typeof mountView>>, name: string) =>
	wrapper
		.findAll('[data-testid="org-member"]')
		.find((r) => r.text().includes(name))!;

it('the header shows my role and the invite action', async () => {
	const wrapper = await mountView();
	expect(wrapper.find('h1').text()).toBe('Acme');
	// The role badge sits next to the title.
	expect(wrapper.get('h1').element.parentElement!.textContent).toContain(
		'Owner'
	);
	expect(wrapper.get('[data-testid="org-invite"]').text()).toBe('Invite');
});

it('leads managers of a space to the custom fields', async () => {
	state.spaces = [
		{ id: 's1', myRole: 'member' },
		{ id: 's2', myRole: 'manager' },
	];
	const link = '[data-testid="custom-fields"]';
	expect((await mountView()).get(link).attributes('href')).toBe(
		'/spaces/s2/fields'
	);
	state.spaces = [{ id: 's1', myRole: 'member' }];
	expect((await mountView()).find(link).exists()).toBe(false);
});

it('members show avatar, a named role select and remove', async () => {
	const wrapper = await mountView();
	const row = wrapper.get('[data-testid="org-member"]');
	expect(row.text()).toContain('Bob');
	expect(row.text()).toContain('bob@example.org');
	expect(row.get('select').attributes('aria-label')).toBe('Role of Bob');
	const remove = row.get('button');
	expect(remove.text()).toBe('Remove');
	expect(remove.attributes('aria-label')).toBe(
		'Remove Bob from the organisation'
	);
	state.confirmed = false;
	await remove.trigger('click');
	await flushPromises();
	const { confirm } = await import('@wirecore/wirelayer-vue');
	expect(confirm).toHaveBeenCalledWith(
		expect.objectContaining({
			title: 'Remove Bob?',
			description: 'Bob loses access to the organisation and its spaces.',
			status: 'danger',
			confirmLabel: 'Remove',
		})
	);
	expect(org.removeMember).not.toHaveBeenCalled();
	state.confirmed = true;
	await remove.trigger('click');
	await flushPromises();
	expect(org.removeMember).toHaveBeenCalledWith({
		memberIdOrEmail: 'm1',
		organizationId: 'o1',
	});
});

it('open invitations list the address, role and its link', async () => {
	const wrapper = await mountView();
	const invite = wrapper.get('[data-testid="org-invitation"]');
	expect(invite.text()).toContain('old@example.org');
	expect(invite.text()).toContain('Admin');
	expect(invite.find<HTMLInputElement>('input').element.value).toBe(
		`${location.origin}/org-invite/inv0`
	);
});

it('invite shows the copyable accept link without SMTP', async () => {
	const wrapper = await mountView();
	await wrapper.get('[data-testid="org-invite"]').trigger('click');
	await flushPromises();
	const dialog = body.get('[role="dialog"]');
	expect(dialog.text()).toContain('Invite to the organisation');
	await dialog.get('input[type="email"]').setValue('new@example.org');
	await dialog.get('form').trigger('submit');
	await flushPromises();
	expect(org.inviteMember).toHaveBeenCalledWith({
		email: 'new@example.org',
		role: 'member',
		organizationId: 'o1',
	});
	// It leaves with a transition.
	await vi.waitFor(() =>
		expect(body.find('[role="dialog"]').exists()).toBe(false)
	);
	const link = wrapper.find<HTMLInputElement>(
		'[data-testid="org-invite-link"]'
	);
	expect(link.element.value).toBe(`${location.origin}/org-invite/inv1`);
});

it('changing a member role calls updateMemberRole', async () => {
	const wrapper = await mountView();
	const select = wrapper
		.findAll('select')
		.find((s) => s.element.value === 'member');
	await select!.setValue('admin');
	await flushPromises();
	expect(org.updateMemberRole).toHaveBeenCalledWith({
		memberId: 'm1',
		role: 'admin',
		organizationId: 'o1',
	});
});

it('the only owner cannot be demoted or removed, with a hint', async () => {
	state.members = [ada, bob];
	const wrapper = await mountView();
	const row = rowOf(wrapper, 'Ada');
	expect(row.get('select').attributes('disabled')).toBeDefined();
	expect(row.get('button').attributes('disabled')).toBeDefined();
	expect(row.text()).toContain('Make someone else an owner first.');
	expect(rowOf(wrapper, 'Bob').get('select').attributes('disabled')).toBe(
		undefined
	);
});

it('demoting yourself asks first; cancelling puts the role back', async () => {
	state.members = [ada, { ...bob, role: 'owner' }];
	const wrapper = await mountView();
	const { confirm } = await import('@wirecore/wirelayer-vue');
	state.confirmed = false;
	await rowOf(wrapper, 'Ada').get('select').setValue('member');
	await flushPromises();
	expect(confirm).toHaveBeenCalledWith(
		expect.objectContaining({
			title: 'Change your own role?',
			status: 'warn',
		})
	);
	expect(org.updateMemberRole).not.toHaveBeenCalled();
	expect(
		rowOf(wrapper, 'Ada').get<HTMLSelectElement>('select').element.value
	).toBe('owner');
	state.confirmed = true;
	await rowOf(wrapper, 'Ada').get('select').setValue('member');
	await flushPromises();
	expect(org.updateMemberRole).toHaveBeenCalledWith({
		memberId: 'm0',
		role: 'member',
		organizationId: 'o1',
	});
});

it('leaving yourself asks to leave the organisation', async () => {
	state.members = [ada, { ...bob, role: 'owner' }];
	const wrapper = await mountView();
	const { confirm } = await import('@wirecore/wirelayer-vue');
	state.confirmed = false;
	await rowOf(wrapper, 'Ada').get('button').trigger('click');
	await flushPromises();
	expect(confirm).toHaveBeenCalledWith(
		expect.objectContaining({
			title: 'Leave the organisation?',
			confirmLabel: 'Leave',
			status: 'danger',
		})
	);
	expect(org.removeMember).not.toHaveBeenCalled();
});

it('a failed role change puts the select back', async () => {
	state.failRole = true;
	const wrapper = await mountView();
	await rowOf(wrapper, 'Bob').get('select').setValue('admin');
	await flushPromises();
	expect(org.updateMemberRole).toHaveBeenCalled();
	expect(
		rowOf(wrapper, 'Bob').get<HTMLSelectElement>('select').element.value
	).toBe('member');
	expect(wrapper.text()).toContain(i18n.global.t('errors.generic'));
});

it('cancelling the just created invitation also drops its link', async () => {
	org.listInvitations.mockImplementation(() =>
		Promise.resolve({
			data: [
				{
					id: 'inv1',
					email: 'new@example.org',
					role: 'member',
					status: 'pending',
				},
			],
			error: null,
		})
	);
	const wrapper = await mountView();
	await wrapper.get('[data-testid="org-invite"]').trigger('click');
	await flushPromises();
	const dialog = body.get('[role="dialog"]');
	await dialog.get('input[type="email"]').setValue('new@example.org');
	await dialog.get('form').trigger('submit');
	await flushPromises();
	expect(wrapper.find('[data-testid="org-invite-link"]').exists()).toBe(true);
	org.listInvitations.mockImplementation(() =>
		Promise.resolve({ data: [], error: null })
	);
	await wrapper
		.get('[data-testid="org-invitation"]')
		.get('button')
		.trigger('click');
	await flushPromises();
	expect(org.cancelInvitation).toHaveBeenCalledWith({ invitationId: 'inv1' });
	expect(wrapper.find('[data-testid="org-invite-link"]').exists()).toBe(
		false
	);
});
