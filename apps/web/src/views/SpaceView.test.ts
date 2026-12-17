import { flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { createMemoryHistory, createRouter } from 'vue-router';
import { expect, it, vi } from 'vitest';
import { i18n } from '../i18n';
import { operationName } from '../lib/testGql';
import SpaceView from './SpaceView.vue';

const books = vi.hoisted(() => [] as Record<string, unknown>[]);
let role = 'viewer';
vi.mock('../lib/graphql', () => ({
	gql: vi.fn(
		(document: TypedDocumentNode, vars?: Record<string, unknown>) => {
			const name = operationName(document);
			if (name === 'Space')
				return Promise.resolve({
					space: { id: 's1', name: 'Kitchen', myRole: role },
				});
			if (name === 'Locations') return Promise.resolve({ locations: [] });
			if (name === 'Me') return Promise.resolve({ me: { id: 'u1' } });
			if (name === 'Book') {
				books.push(vars!.input as Record<string, unknown>);
				return Promise.reject(
					Object.assign(new Error('x'), { code: 'INTERNAL' })
				);
			}
			return Promise.resolve({
				stock: [
					{
						id: 'i1',
						product: { id: 'p1', name: 'Milk', baseUnit: 'l' },
						location: { id: 'l1', name: 'Fridge' },
						expiresOn: null,
						quantity: '2',
						needsReview: false,
						updatedAt: '2026-12-17T10:00:00Z',
					},
				],
				movements: [],
				movementUsers: [],
			});
		}
	),
}));

async function mountView() {
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [
			{ path: '/spaces/:id', component: SpaceView },
			{
				name: 'catalog',
				path: '/spaces/:id/catalog',
				component: SpaceView,
			},
		],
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
	expect(viewer.find('[data-testid="catalog-link"]').exists()).toBe(true);
	role = 'member';
	expect(
		(await mountView()).find('[data-testid="book-receive"]').exists()
	).toBe(true);
});

it('switching the booking type on the same row uses a new movement id', async () => {
	role = 'member';
	const wrapper = await mountView();
	await wrapper.find('[data-testid="consume"]').trigger('click');
	await wrapper.find('[data-testid="quantity"]').setValue('1');
	await wrapper.find('form').trigger('submit');
	await flushPromises();
	await wrapper.find('[data-testid="adjust"]').trigger('click');
	await wrapper.find('form').trigger('submit');
	await flushPromises();
	expect(books).toHaveLength(2);
	expect(books[0]!.movementId).not.toBe(books[1]!.movementId);
});
