import { DOMWrapper, flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { createMemoryHistory, createRouter } from 'vue-router';
import { afterEach, expect, it, vi } from 'vitest';
import { i18n } from '../i18n';
import OrgView from './OrgView.vue';

const org = vi.hoisted(() => {
	const done = (data: unknown) => Promise.resolve({ data, error: null });
	return {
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
		updateMemberRole: vi.fn(() => done({})),
		removeMember: vi.fn(() => done({})),
	};
});
vi.mock('../lib/authClient', () => ({ authClient: { organization: org } }));
vi.mock('../lib/graphql', () => ({
	gql: vi.fn(() =>
		Promise.resolve({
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
		routes: [{ path: '/orgs/:id', component: OrgView }],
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
afterEach(() => {
	document.body.innerHTML = '';
});

it('the header shows my role and the invite action', async () => {
	const wrapper = await mountView();
	expect(wrapper.find('h1').text()).toBe('Acme');
	// The role badge sits next to the title.
	expect(wrapper.get('h1').element.parentElement!.textContent).toContain(
		'Owner'
	);
	expect(wrapper.get('[data-testid="org-invite"]').text()).toBe('Invite');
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
	expect(body.find('[role="dialog"]').exists()).toBe(false);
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
