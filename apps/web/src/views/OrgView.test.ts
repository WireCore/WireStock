import { flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { createMemoryHistory, createRouter } from 'vue-router';
import { expect, it, vi } from 'vitest';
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
		listInvitations: vi.fn(() => done([])),
		listTeams: vi.fn(() => done([])),
		listTeamMembers: vi.fn(() => done([])),
		inviteMember: vi.fn(() => done({ id: 'inv1' })),
		updateMemberRole: vi.fn(() => done({})),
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
	});
	await flushPromises();
	return wrapper;
}

it('invite shows the copyable accept link without SMTP', async () => {
	const wrapper = await mountView();
	await wrapper.find('input[type="email"]').setValue('new@example.org');
	await wrapper.findAll('form')[0]!.trigger('submit');
	await flushPromises();
	expect(org.inviteMember).toHaveBeenCalledWith({
		email: 'new@example.org',
		role: 'member',
		organizationId: 'o1',
	});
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
