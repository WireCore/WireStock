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
const adds = vi.hoisted(() => [] as Record<string, unknown>[]);
let bookFails = true;
let role = 'viewer';
let modules = ['shopping'];
vi.mock('../lib/graphql', () => ({
	gql: vi.fn(
		(document: TypedDocumentNode, vars?: Record<string, unknown>) => {
			const name = operationName(document);
			if (name === 'Space')
				return Promise.resolve({
					space: { id: 's1', name: 'Kitchen', myRole: role, modules },
				});
			if (name === 'Locations') return Promise.resolve({ locations: [] });
			if (name === 'Me') return Promise.resolve({ me: { id: 'u1' } });
			if (name === 'Book') {
				books.push(vars!.input as Record<string, unknown>);
				return bookFails
					? Promise.reject(
							Object.assign(new Error('x'), { code: 'INTERNAL' })
						)
					: Promise.resolve({ book: { movement: { id: 'm' } } });
			}
			if (name === 'AddShoppingItem') {
				adds.push(vars!.input as Record<string, unknown>);
				return Promise.resolve({ addShoppingItem: { id: 'x' } });
			}
			if (name === 'ShoppingList')
				return Promise.resolve({ shoppingList: [] });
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

it('"Ist leer" offers adding to the shopping list', async () => {
	role = 'member';
	bookFails = false;
	const wrapper = await mountView();
	await wrapper.find('[data-testid="empty"]').trigger('click');
	await wrapper.find('form').trigger('submit');
	await flushPromises();
	await wrapper.find('[data-testid="add-emptied"]').trigger('click');
	await flushPromises();
	expect(adds).toHaveLength(1);
	expect(adds[0]).toMatchObject({ spaceId: 's1', productId: 'p1' });
	expect(wrapper.find('[data-testid="add-emptied"]').exists()).toBe(false);
	bookFails = true;
});

it('without the shopping module there is no shopping tab or offer', async () => {
	role = 'member';
	bookFails = false;
	modules = [];
	const wrapper = await mountView();
	expect(wrapper.find('[data-testid="tab-shopping"]').exists()).toBe(false);
	await wrapper.find('[data-testid="empty"]').trigger('click');
	await wrapper.find('form').trigger('submit');
	await flushPromises();
	expect(wrapper.find('[data-testid="add-emptied"]').exists()).toBe(false);
	modules = ['shopping'];
	bookFails = true;
});
