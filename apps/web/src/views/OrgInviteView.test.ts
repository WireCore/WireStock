import { flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { createMemoryHistory, createRouter } from 'vue-router';
import { expect, it, vi } from 'vitest';
import { i18n } from '../i18n';
import OrgInviteView from './OrgInviteView.vue';

const acceptInvitation = vi.fn<
	() => Promise<{
		data: { member: { organizationId: string } } | null;
		error: { code: string } | null;
	}>
>(() =>
	Promise.resolve({
		data: { member: { organizationId: 'o1' } },
		error: null,
	})
);
vi.mock('../lib/authClient', () => ({
	authClient: {
		organization: {
			acceptInvitation: (...a: unknown[]) =>
				acceptInvitation(...(a as [])),
		},
	},
}));

async function mountAt(path: string) {
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [
			{ path: '/org-invite/:id', component: OrgInviteView },
			{
				path: '/orgs/:id',
				name: 'org',
				component: { template: '<i />' },
			},
			{ path: '/orgs', name: 'orgs', component: { template: '<i />' } },
		],
	});
	await router.push(path);
	const wrapper = mount(OrgInviteView, {
		global: { plugins: [createPinia(), router, VueQueryPlugin, i18n] },
	});
	return { router, wrapper };
}

it('accepting calls acceptInvitation and opens the organisation', async () => {
	const { router, wrapper } = await mountAt('/org-invite/inv1');
	expect(wrapper.find('h1').text()).toBe('Join organisation');
	expect(wrapper.text()).toContain(
		'Accept the invitation to join the organisation.'
	);
	await wrapper.find('button').trigger('click');
	await flushPromises();
	expect(acceptInvitation).toHaveBeenCalledWith({ invitationId: 'inv1' });
	expect(router.currentRoute.value.fullPath).toBe('/orgs/o1');
});

it('the wrong account is told to use the invited address', async () => {
	acceptInvitation.mockResolvedValueOnce({
		data: null,
		error: { code: 'YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION' },
	});
	const { wrapper } = await mountAt('/org-invite/inv1');
	await wrapper.find('button').trigger('click');
	await flushPromises();
	expect(wrapper.text()).toContain(
		i18n.global.t('errors.YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION')
	);
});

it('the button is busy while the invitation is accepted', async () => {
	let finish!: () => void;
	acceptInvitation.mockImplementationOnce(
		() =>
			new Promise((resolve) => {
				finish = () =>
					resolve({
						data: { member: { organizationId: 'o1' } },
						error: null,
					});
			})
	);
	const { wrapper } = await mountAt('/org-invite/inv1');
	await wrapper.find('button').trigger('click');
	await flushPromises();
	expect(wrapper.find('button').attributes('disabled')).toBeDefined();
	finish();
	await flushPromises();
});

it('an expired or used invitation says so, and the button stays usable', async () => {
	acceptInvitation.mockResolvedValueOnce({
		data: null,
		error: { code: 'INVITATION_NOT_FOUND' },
	});
	const { wrapper } = await mountAt('/org-invite/inv1');
	await wrapper.find('button').trigger('click');
	await flushPromises();
	// Expired, used or withdrawn: better-auth says INVITATION_NOT_FOUND.
	expect(wrapper.text()).toContain(
		'This invitation is no longer valid: it expired, was already accepted or was withdrawn.'
	);
	expect(wrapper.find('button').attributes('disabled')).toBeUndefined();
});
