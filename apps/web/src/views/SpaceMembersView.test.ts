import { flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { createMemoryHistory, createRouter } from 'vue-router';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { expect, it, vi } from 'vitest';
import { i18n } from '../i18n';
import { operationName } from '../lib/testGql';
import SpaceMembersView from './SpaceMembersView.vue';

let role = 'manager';
const gql = vi.fn((document: TypedDocumentNode) => {
	switch (operationName(document)) {
		case 'Space':
			return Promise.resolve({
				space: {
					id: 's1',
					name: 'Kitchen',
					mode: 'household',
					modules: [],
					timezone: 'UTC',
					owner: { kind: 'user', id: 'u1', name: 'Ada' },
					myRole: role,
				},
			});
		case 'SpaceGrants':
			return Promise.resolve({ spaceGrants: [] });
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
});
vi.mock('../lib/graphql', () => ({
	gql: (...a: Parameters<typeof gql>) => gql(...a),
}));
vi.mock('../lib/authClient', () => ({ authClient: { organization: {} } }));

async function mountView() {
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
		global: { plugins: [createPinia(), router, VueQueryPlugin, i18n] },
	});
	await flushPromises();
	return wrapper;
}

it('shows a copy link for an invite without SMTP', async () => {
	role = 'manager';
	const wrapper = await mountView();
	const link = wrapper.find<HTMLInputElement>('[data-testid="invite-link"]');
	expect(link.element.value).toBe('http://localhost/register?invite=abc');
});

it('viewer sees no share button', async () => {
	role = 'viewer';
	const wrapper = await mountView();
	expect(wrapper.find('[data-testid="share"]').exists()).toBe(false);
});
