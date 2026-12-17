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
