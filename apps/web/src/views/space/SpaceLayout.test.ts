import { DOMWrapper, flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { createMemoryHistory, createRouter, RouterView } from 'vue-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { i18n } from '../../i18n';
import { operationName } from '../../lib/testGql';
import BookingDialog from '../../components/stock/BookingDialog.vue';
import DeviceBookingDialog from '../../components/stock/DeviceBookingDialog.vue';
import { useSessionStore } from '../../stores/session';
import LocationView from './LocationView.vue';
import SpaceLayout from './SpaceLayout.vue';
import StockTab from './StockTab.vue';

const calls = vi.hoisted(() => ({
	books: [] as Record<string, unknown>[],
	adds: [] as Record<string, unknown>[],
	stock: [] as Record<string, unknown>[],
}));
let bookFails = true;
let role = 'viewer';
let modules = ['shopping'];
let tracking = 'none';
let readOnlyReason: string | null = null;
const toast = vi.hoisted(() =>
	Object.assign(
		vi.fn<
			(options: {
				title: string;
				action?: { label: string; onClick: () => void };
			}) => string
		>(() => 't1'),
		{ dismiss: vi.fn() }
	)
);
vi.mock('@wirecore/wirelayer-vue', async (importOriginal) => ({
	...(await importOriginal<object>()),
	toast,
}));
vi.mock('../../lib/graphql', () => ({
	gql: vi.fn(
		(document: TypedDocumentNode, vars?: Record<string, unknown>) => {
			const name = operationName(document);
			if (name === 'Space')
				return Promise.resolve({
					space: {
						id: 's1',
						name: 'Kitchen',
						mode: 'household',
						myRole: role,
						modules,
						readOnlyReason,
					},
				});
			if (name === 'Locations')
				return Promise.resolve({
					locations: [
						{ id: 'k', name: 'Pantry', parent: null, path: [] },
						{
							id: 'f',
							name: 'Fridge',
							parent: { id: 'k' },
							path: [{ id: 'k', name: 'Pantry' }],
						},
					],
				});
			if (name === 'Me') return Promise.resolve({ me: { id: 'u1' } });
			if (name === 'Book') {
				calls.books.push(vars!.input as Record<string, unknown>);
				return bookFails
					? Promise.reject(
							Object.assign(new Error('x'), { code: 'INTERNAL' })
						)
					: Promise.resolve({ book: { movement: { id: 'm' } } });
			}
			if (name === 'AddShoppingItem') {
				calls.adds.push(vars!.input as Record<string, unknown>);
				return Promise.resolve({ addShoppingItem: { id: 'x' } });
			}
			if (name === 'Products') return Promise.resolve({ products: [] });
			calls.stock.push(vars ?? {});
			return Promise.resolve({
				stock: [
					{
						id: 'i1',
						product: {
							id: 'p1',
							name: 'Milk',
							baseUnit: 'l',
							tracking,
						},
						location: { id: 'f', name: 'Fridge' },
						expiresOn: null,
						quantity: '2',
						needsReview: false,
						updatedAt: '2026-12-17T10:00:00Z',
					},
				],
			});
		}
	),
}));

beforeEach(() => {
	role = 'viewer';
	modules = ['shopping'];
	tracking = 'none';
	readOnlyReason = null;
	bookFails = true;
	calls.stock.length = 0;
	toast.mockClear();
	toast.dismiss.mockClear();
});
afterEach(() => {
	document.body.innerHTML = '';
});

// Drawers and dialogs render into the page body.
const body = new DOMWrapper(document.body);
async function bookNow() {
	await body.get('[data-testid="book-submit"]').trigger('click');
	await flushPromises();
}

const stub = { template: '<i />' };
async function mountView(path = '/spaces/s1') {
	const pinia = createPinia();
	setActivePinia(pinia);
	useSessionStore().instance = {
		registration: 'invite',
		smtp: false,
		require2fa: false,
		locale: 'en',
		authMode: 'wirecloud',
		wirecloudUrl: 'https://wirecloud.test',
	};
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [
			{
				path: '/spaces/:id',
				component: SpaceLayout,
				children: [
					{ path: '', name: 'space', component: StockTab },
					{
						path: 'shopping',
						name: 'space-shopping',
						component: stub,
					},
					{ path: 'import', name: 'space-import', component: stub },
					{ path: 'labels', name: 'space-labels', component: stub },
					{ path: 'counts', name: 'space-counts', component: stub },
					{ path: 'batches', name: 'space-batches', component: stub },
					{ path: 'history', name: 'space-history', component: stub },
					{ path: 'catalog', name: 'catalog', component: stub },
					{ path: 'members', name: 'space-members', component: stub },
					{
						path: 'settings',
						name: 'space-settings',
						component: stub,
					},
					{
						path: 'locations/:locationId',
						name: 'space-location',
						component: LocationView,
					},
				],
			},
		],
	});
	await router.push(path);
	const wrapper = mount(RouterView, {
		attachTo: document.body,
		global: { plugins: [pinia, router, VueQueryPlugin, i18n] },
	});
	await flushPromises();
	return { wrapper, router };
}

const tabs = (wrapper: Awaited<ReturnType<typeof mountView>>['wrapper']) =>
	wrapper.findAll('nav[aria-label="Space Kitchen"] a').map((a) => a.text());

// Picks a booking from the row's "⋯" menu.
async function rowMenu(
	wrapper: Awaited<ReturnType<typeof mountView>>['wrapper'],
	label: string
) {
	await wrapper.get('[data-testid="more"]').trigger('click');
	await flushPromises();
	const item = [...document.querySelectorAll('[role="menuitem"]')].find(
		(i) => i.textContent?.trim() === label
	) as HTMLElement;
	item.click();
	await flushPromises();
}

it('a viewer gets four tabs, the badge and only the export', async () => {
	const { wrapper } = await mountView();
	expect(wrapper.find('h1').text()).toBe('Kitchen');
	expect(wrapper.text()).toContain('Household');
	expect(wrapper.text()).toContain('Viewer');
	expect(tabs(wrapper)).toEqual([
		'Stock',
		'Shopping list',
		'History',
		'Catalog',
	]);
	expect(
		wrapper
			.get('nav[aria-label="Space Kitchen"] a')
			.attributes('aria-current')
	).toBe('page');
	expect(wrapper.find('[data-testid="book-receive"]').exists()).toBe(false);
	expect(wrapper.find('[data-testid="book-scan"]').exists()).toBe(false);
	expect(wrapper.find('[data-testid="export"]').exists()).toBe(true);
	wrapper.unmount();
});

it('managers also get members and settings; members book', async () => {
	role = 'member';
	let { wrapper } = await mountView();
	expect(tabs(wrapper)).toHaveLength(4);
	expect(wrapper.text()).not.toContain('Viewer');
	expect(wrapper.find('[data-testid="book-receive"]').exists()).toBe(true);
	expect(wrapper.find('[data-testid="book-scan"]').exists()).toBe(true);
	wrapper.unmount();
	role = 'manager';
	({ wrapper } = await mountView());
	expect(tabs(wrapper)).toEqual([
		'Stock',
		'Shopping list',
		'History',
		'Catalog',
		'Members',
		'Settings',
	]);
	wrapper.unmount();
});

it('the export menu links the three CSV files', async () => {
	const { wrapper } = await mountView();
	await wrapper.get('[data-testid="export"]').trigger('click');
	await flushPromises();
	const links = [...document.querySelectorAll('[role="menuitem"]')].map(
		(a) => [a.textContent?.trim(), a.getAttribute('href')]
	);
	expect(links).toEqual([
		['Stock (CSV)', '/api/v1/spaces/s1/export/stock.csv'],
		['Movements (CSV)', '/api/v1/spaces/s1/export/movements.csv'],
		['Products (CSV)', '/api/v1/spaces/s1/export/products.csv'],
	]);
	wrapper.unmount();
});

it('a read-only space: badge, alert with the WireCloud link, no booking', async () => {
	role = 'manager';
	readOnlyReason = 'SUSPENDED';
	const { wrapper } = await mountView();
	expect(wrapper.text()).toContain('Read only');
	expect(wrapper.text()).toContain('This space is read-only');
	expect(wrapper.text()).toContain('organisation is suspended');
	expect(wrapper.find('a[href="https://wirecloud.test"]').text()).toBe(
		'Manage in WireCloud'
	);
	expect(wrapper.find('[data-testid="book-receive"]').exists()).toBe(false);
	expect(wrapper.find('[data-testid="book-scan"]').exists()).toBe(false);
	expect(wrapper.find('[data-testid="consume"]').exists()).toBe(false);
	wrapper.unmount();
});

it('scan opens the receive drawer in code mode, receive in search mode', async () => {
	role = 'member';
	const { wrapper } = await mountView();
	await wrapper.get('[data-testid="book-scan"]').trigger('click');
	await flushPromises();
	expect(body.find('[data-testid="code"]').exists()).toBe(true);
	await body.get('[role="dialog"] [aria-label="Close"]').trigger('click');
	await flushPromises();
	await vi.waitFor(() =>
		expect(body.find('[role="dialog"]').exists()).toBe(false)
	);
	await wrapper.get('[data-testid="book-receive"]').trigger('click');
	await flushPromises();
	expect(body.find('[data-testid="product-search"]').exists()).toBe(true);
	wrapper.unmount();
});

it('switching the booking type on the same row uses a new movement id', async () => {
	role = 'member';
	calls.books.length = 0;
	const { wrapper } = await mountView();
	await wrapper.find('[data-testid="consume"]').trigger('click');
	await flushPromises();
	await bookNow();
	await rowMenu(wrapper, 'Count');
	await bookNow();
	expect(calls.books).toHaveLength(2);
	expect(calls.books[0]!.movementId).not.toBe(calls.books[1]!.movementId);
	wrapper.unmount();
});

it('"Mark empty" ends in a toast whose action adds to the shopping list once', async () => {
	role = 'member';
	bookFails = false;
	calls.adds.length = 0;
	const { wrapper, router } = await mountView();
	await rowMenu(wrapper, 'Mark empty');
	await bookNow();
	await vi.waitFor(() =>
		expect(body.find('[role="dialog"]').exists()).toBe(false)
	);
	expect(toast).toHaveBeenCalledTimes(1);
	const options = toast.mock.calls[0]![0];
	expect(options).toMatchObject({
		title: 'Milk is empty',
		action: { label: 'Add to shopping list' },
	});
	// A double click adds once and closes the toast.
	options.action!.onClick();
	options.action!.onClick();
	await flushPromises();
	expect(toast.dismiss).toHaveBeenCalledWith('t1');
	expect(calls.adds).toHaveLength(1);
	expect(calls.adds[0]).toMatchObject({ spaceId: 's1', productId: 'p1' });
	expect(toast.mock.calls.at(-1)![0]).toMatchObject({
		title: 'Added to the shopping list.',
	});
	// It may be clicked from elsewhere, so it never navigates.
	expect(router.currentRoute.value.name).toBe('space');
	wrapper.unmount();
});

it('the toast action still adds to its space after leaving it', async () => {
	role = 'member';
	bookFails = false;
	calls.adds.length = 0;
	const { wrapper } = await mountView();
	await rowMenu(wrapper, 'Mark empty');
	await bookNow();
	wrapper.unmount();
	toast.mock.calls[0]![0].action!.onClick();
	await flushPromises();
	expect(calls.adds).toEqual([
		expect.objectContaining({ spaceId: 's1', productId: 'p1' }),
	]);
});

it('without the shopping module there is no shopping tab or toast action', async () => {
	role = 'member';
	bookFails = false;
	modules = [];
	const { wrapper } = await mountView();
	expect(wrapper.find('[data-testid="tab-shopping"]').exists()).toBe(false);
	await rowMenu(wrapper, 'Mark empty');
	await bookNow();
	expect(toast.mock.calls[0]![0]).toMatchObject({ title: 'Milk is empty' });
	expect(toast.mock.calls[0]![0]).not.toHaveProperty('action');
	wrapper.unmount();
});

it('other bookings end without a toast', async () => {
	role = 'member';
	bookFails = false;
	const { wrapper } = await mountView();
	await wrapper.find('[data-testid="consume"]').trigger('click');
	await flushPromises();
	await bookNow();
	expect(calls.books.at(-1)).toMatchObject({ type: 'consume' });
	expect(toast).not.toHaveBeenCalled();
	wrapper.unmount();
});

it('the location page: path, stock of the location, edit for managers', async () => {
	role = 'member';
	let { wrapper } = await mountView('/spaces/s1/locations/f');
	const crumbs = wrapper.get('nav[aria-label="Path"]');
	expect(crumbs.findAll('li').map((li) => li.text())).toEqual([
		'Kitchen',
		'Pantry',
		'Fridge',
	]);
	expect(crumbs.find('[aria-current="page"]').text()).toBe('Fridge');
	expect(crumbs.findAll('a').map((a) => a.attributes('href'))).toEqual([
		'/spaces/s1',
		'/spaces/s1/locations/k',
	]);
	// The stock tab stays the current tab.
	expect(
		wrapper
			.get('nav[aria-label="Space Kitchen"] a')
			.attributes('aria-current')
	).toBe('page');
	expect(calls.stock.at(-1)).toMatchObject({ locationId: 'f' });
	expect(wrapper.find('[data-testid="edit-location"]').exists()).toBe(false);
	// A receive starts at this location.
	await wrapper.get('[data-testid="book-receive"]').trigger('click');
	await flushPromises();
	await body.get('[data-testid="receive-new"]').trigger('click');
	await flushPromises();
	expect(
		(body.get('[data-testid="location"]').element as HTMLSelectElement)
			.value
	).toBe('f');
	wrapper.unmount();

	role = 'manager';
	({ wrapper } = await mountView('/spaces/s1/locations/f'));
	// Not a container: no move action.
	expect(wrapper.find('[data-testid="move-location"]').exists()).toBe(false);
	await wrapper.get('[data-testid="edit-location"]').trigger('click');
	await flushPromises();
	expect(body.get('[role="dialog"]').text()).toContain('Edit location');
	expect(
		(body.get('[data-testid="location-name"]').element as HTMLInputElement)
			.value
	).toBe('Fridge');
	wrapper.unmount();
});

it('an unknown location goes back to the whole stock', async () => {
	const { router, wrapper } = await mountView('/spaces/s1/locations/gone');
	await flushPromises();
	expect(router.currentRoute.value.name).toBe('space');
	wrapper.unmount();
});

it('offers the import to those who book, not on its own page', async () => {
	const button = '[data-testid="import"]';
	const viewer = await mountView();
	expect(viewer.wrapper.find(button).exists()).toBe(false);
	viewer.wrapper.unmount();
	role = 'member';
	const { wrapper } = await mountView();
	expect(wrapper.get(button).attributes('href')).toBe('/spaces/s1/import');
	await wrapper.get(button).trigger('click');
	await flushPromises();
	expect(wrapper.find(button).exists()).toBe(false);
	wrapper.unmount();
	readOnlyReason = 'QUOTA_EXCEEDED';
	const locked = await mountView();
	expect(locked.wrapper.find(button).exists()).toBe(false);
	locked.wrapper.unmount();
});

it('a viewer prints labels too: from the space and for a location', async () => {
	const { router, wrapper } = await mountView('/spaces/s1/locations/f');
	await flushPromises();
	const push = vi.spyOn(router, 'push');
	await wrapper.get('[data-testid="label-location"]').trigger('click');
	await flushPromises();
	expect(push).toHaveBeenCalledWith(
		expect.objectContaining({
			name: 'space-labels',
			state: { labels: { kind: 'location', ids: ['f'] } },
		})
	);
	expect(router.currentRoute.value.path).toBe('/spaces/s1/labels');
	expect(wrapper.find('[data-testid="labels"]').exists()).toBe(false);
	await router.push('/spaces/s1');
	await flushPromises();
	expect(wrapper.get('[data-testid="labels"]').attributes('href')).toBe(
		'/spaces/s1/labels'
	);
	wrapper.unmount();
});

it('batches have a tab with their module only', async () => {
	const off = await mountView();
	expect(tabs(off.wrapper)).not.toContain('Batches');
	off.wrapper.unmount();
	modules = ['batches'];
	const on = await mountView();
	expect(tabs(on.wrapper)).toContain('Batches');
	on.wrapper.unmount();
});

it('stock counts have a tab with their module, managers start one', async () => {
	const button = '[data-testid="new-count"]';
	role = 'manager';
	const off = await mountView('/spaces/s1/counts');
	expect(tabs(off.wrapper)).not.toContain('Stocktaking');
	expect(off.wrapper.find(button).exists()).toBe(false);
	off.wrapper.unmount();
	modules = ['inventory'];
	role = 'member';
	const member = await mountView('/spaces/s1/counts');
	expect(tabs(member.wrapper)).toContain('Stocktaking');
	expect(member.wrapper.find(button).exists()).toBe(false);
	member.wrapper.unmount();
	role = 'manager';
	const { wrapper } = await mountView('/spaces/s1/counts');
	expect(wrapper.find('[data-testid="book-receive"]').exists()).toBe(false);
	await wrapper.get(button).trigger('click');
	await flushPromises();
	expect(body.find('[data-testid="count-places"]').exists()).toBe(true);
	wrapper.unmount();
});

it('withdrawing a product with serial numbers asks for the devices', async () => {
	role = 'member';
	tracking = 'serial';
	const { wrapper } = await mountView();
	await wrapper.get('[data-testid="consume"]').trigger('click');
	await flushPromises();
	expect(wrapper.findComponent(DeviceBookingDialog).exists()).toBe(true);
	expect(wrapper.findComponent(BookingDialog).exists()).toBe(false);
	wrapper.unmount();
});
