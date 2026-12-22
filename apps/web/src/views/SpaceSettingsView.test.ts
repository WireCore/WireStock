import { flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { createMemoryHistory, createRouter } from 'vue-router';
import { expect, it, vi } from 'vitest';
import { i18n } from '../i18n';
import { operationName } from '../lib/testGql';
import SpaceSettingsView from './SpaceSettingsView.vue';

let ownerId = 'u1';
let readOnlyReason: string | null = null;
vi.mock('../lib/graphql', () => ({
	gql: vi.fn((document: TypedDocumentNode) =>
		Promise.resolve(
			operationName(document) === 'Me'
				? {
						me: {
							id: 'u1',
							name: 'Ada',
							email: 'ada@example.org',
							isInstanceAdmin: false,
							twoFactorEnabled: true,
							organizations: [],
						},
					}
				: {
						space: {
							id: 's1',
							name: 'Kitchen',
							mode: 'household',
							modules: ['expiry'],
							timezone: 'UTC',
							owner: { kind: 'user', id: ownerId, name: 'Ada' },
							myRole: 'manager',
							readOnlyReason,
						},
					}
		)
	),
}));

async function mountView() {
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [
			{ path: '/spaces/:id/settings', component: SpaceSettingsView },
		],
	});
	await router.push('/spaces/s1/settings');
	const wrapper = mount(SpaceSettingsView, {
		global: { plugins: [createPinia(), router, VueQueryPlugin, i18n] },
	});
	await flushPromises();
	return wrapper;
}

it('delete button only for the owner', async () => {
	ownerId = 'u1';
	expect(
		(await mountView()).find('[data-testid="delete-space"]').exists()
	).toBe(true);
	ownerId = 'someone-else';
	expect(
		(await mountView()).find('[data-testid="delete-space"]').exists()
	).toBe(false);
});

it('a read-only space shows its settings without save or delete', async () => {
	ownerId = 'u1';
	readOnlyReason = 'PRIVATE_ACCESS';
	const wrapper = await mountView();
	expect(wrapper.find('input').element.value).toBe('Kitchen');
	expect(wrapper.find('fieldset').attributes('disabled')).toBeDefined();
	expect(wrapper.find('button[type="submit"]').exists()).toBe(false);
	expect(wrapper.find('[data-testid="delete-space"]').exists()).toBe(false);
	readOnlyReason = null;
});
