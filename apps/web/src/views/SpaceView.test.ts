import { flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { createMemoryHistory, createRouter } from 'vue-router';
import { expect, it, vi } from 'vitest';
import { i18n } from '../i18n';
import { operationName } from '../lib/testGql';
import SpaceView from './SpaceView.vue';

let role = 'viewer';
vi.mock('../lib/graphql', () => ({
	gql: vi.fn((document: TypedDocumentNode) => {
		const name = operationName(document);
		if (name === 'Space')
			return Promise.resolve({
				space: { id: 's1', name: 'Kitchen', myRole: role },
			});
		if (name === 'Locations') return Promise.resolve({ locations: [] });
		if (name === 'Me') return Promise.resolve({ me: { id: 'u1' } });
		return Promise.resolve({ stock: [], movements: [] });
	}),
}));

async function mountView() {
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [{ path: '/spaces/:id', component: SpaceView }],
	});
	await router.push('/spaces/s1');
	const wrapper = mount(SpaceView, {
		global: { plugins: [createPinia(), router, VueQueryPlugin, i18n] },
	});
	await flushPromises();
	return wrapper;
}

it('viewer sees no booking buttons on the space page', async () => {
	role = 'viewer';
	const viewer = await mountView();
	expect(viewer.text()).toContain('Kitchen');
	expect(viewer.find('[data-testid="book-receive"]').exists()).toBe(false);
	role = 'member';
	expect(
		(await mountView()).find('[data-testid="book-receive"]').exists()
	).toBe(true);
});
