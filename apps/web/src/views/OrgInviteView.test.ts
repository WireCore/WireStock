import { flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { createMemoryHistory, createRouter } from 'vue-router';
import { expect, it, vi } from 'vitest';
import { i18n } from '../i18n';
import OrgInviteView from './OrgInviteView.vue';

const acceptInvitation = vi.fn(() =>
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

it('accepting calls acceptInvitation and opens the organisation', async () => {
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
	await router.push('/org-invite/inv1');
	const wrapper = mount(OrgInviteView, {
		global: { plugins: [createPinia(), router, VueQueryPlugin, i18n] },
	});
	await wrapper.find('button').trigger('click');
	await flushPromises();
	expect(acceptInvitation).toHaveBeenCalledWith({ invitationId: 'inv1' });
	expect(router.currentRoute.value.fullPath).toBe('/orgs/o1');
});
