import { flushPromises, mount } from '@vue/test-utils';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { createMemoryHistory, createRouter } from 'vue-router';
import { beforeEach, expect, it, vi } from 'vitest';
import { i18n } from '../i18n';
import LabelView from './LabelView.vue';

const gql = vi.hoisted(() => vi.fn());
vi.mock('../lib/graphql', () => ({ gql }));
beforeEach(() => {
	gql.mockReset();
});

const space = (id: string) => ({ id, name: `Space ${id}`, mode: 'household' });

async function open(path: string) {
	const stub = { template: '<div />' };
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [
			{ path: '/', name: 'home', component: stub },
			{
				path: '/q/:kind(l|p)/:code',
				name: 'label',
				component: LabelView,
			},
			{
				path: '/spaces/:id/locations/:locationId',
				name: 'space-location',
				component: stub,
			},
			{ path: '/spaces/:id/catalog', name: 'catalog', component: stub },
		],
	});
	await router.push(path);
	const wrapper = mount(LabelView, {
		global: { plugins: [router, VueQueryPlugin, i18n] },
	});
	await flushPromises();
	return { wrapper, path: router.currentRoute.value.fullPath };
}

it('opens the location of a label', async () => {
	gql.mockResolvedValue({
		labelTarget: { location: { id: 'l1' }, spaces: [space('s1')] },
	});
	const { path } = await open('/q/l/abc');
	expect(gql.mock.calls[0]![1]).toEqual({ kind: 'location', code: 'abc' });
	expect(path).toBe('/spaces/s1/locations/l1');
});

it('opens a product in the only space, or asks which one', async () => {
	const product = { id: 'p1', name: 'Milk' };
	gql.mockResolvedValue({ labelTarget: { product, spaces: [space('s1')] } });
	const only = await open('/q/p/abc');
	expect(gql.mock.calls[0]![1]).toEqual({ kind: 'product', code: 'abc' });
	expect(only.path).toBe('/spaces/s1/catalog?product=p1');

	gql.mockResolvedValue({
		labelTarget: { product, spaces: [space('s1'), space('s2')] },
	});
	const { wrapper, path } = await open('/q/p/abc');
	expect(path).toBe('/q/p/abc');
	expect(wrapper.text()).toContain('Milk');
	expect(
		wrapper
			.findAll('[data-testid="label-space"]')
			.map((a) => a.attributes('href'))
	).toEqual([
		'/spaces/s1/catalog?product=p1',
		'/spaces/s2/catalog?product=p1',
	]);
});

it('says so when the label opens nothing, with a way home', async () => {
	gql.mockRejectedValue(Object.assign(new Error('x'), { code: 'NOT_FOUND' }));
	const { wrapper } = await open('/q/l/abc');
	expect(wrapper.text()).toContain('belongs to nothing you can see');
	expect(wrapper.get('a').attributes('href')).toBe('/');
});

it('names any other error as it is', async () => {
	gql.mockRejectedValue(
		Object.assign(new Error('x'), { code: 'RATE_LIMIT' })
	);
	const { wrapper } = await open('/q/l/abc');
	expect(wrapper.text()).toContain('Too many attempts');
});
