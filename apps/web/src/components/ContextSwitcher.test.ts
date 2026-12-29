import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { createMemoryHistory, createRouter } from 'vue-router';
import { beforeEach, expect, it, vi } from 'vitest';
import { i18n } from '../i18n';
import { useContextStore } from '../stores/context';
import ContextSwitcher from './ContextSwitcher.vue';

const orgs = vi.hoisted(() => ({ names: [] as string[] }));
vi.mock('../lib/graphql', () => ({
	gql: vi.fn(async () => ({
		me: {
			id: 'u1',
			name: 'Ada',
			email: 'ada@example.org',
			isInstanceAdmin: false,
			twoFactorEnabled: true,
			organizations: orgs.names.map((name, i) => ({
				organization: { id: `o${i + 1}`, name, slug: name },
				role: i ? 'member' : 'admin',
			})),
		},
	})),
}));

async function mountSwitcher(names: string[]) {
	orgs.names = names;
	const pinia = createPinia();
	setActivePinia(pinia);
	const view = { template: '<i />' };
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [
			{ path: '/', name: 'home', component: view },
			{ path: '/spaces/:id', name: 'space', component: view },
		],
	});
	await router.push('/spaces/s1');
	const wrapper = mount(ContextSwitcher, {
		global: { plugins: [pinia, router, VueQueryPlugin, i18n] },
	});
	await flushPromises();
	return Object.assign(wrapper, { router });
}

beforeEach(() => localStorage.clear());

it('up to three entries are a segmented control', async () => {
	const wrapper = await mountSwitcher(['Acme', 'Globex']);
	expect(wrapper.find('select').exists()).toBe(false);
	expect(wrapper.find('[role="radiogroup"]').text()).toContain('Workspace');
	const labels = wrapper.findAll('label').map((l) => l.text());
	expect(labels).toEqual(['Personal', 'Acme', 'Globex']);
});

it('long organisation names are cut, the full name stays in the title', async () => {
	const long = 'Wirecore Gesellschaft für sehr lange Namen mbH';
	const wrapper = await mountSwitcher([long]);
	const item = wrapper.findAll('label')[1]!;
	expect(item.attributes('title')).toBe(long);
	expect(item.get('.truncate').classes()).toContain('max-w-36');
	expect(item.text()).toBe(long);
});

it('switching updates the context store', async () => {
	const wrapper = await mountSwitcher(['Acme', 'Globex']);
	await wrapper.find('input[value="org:o2"]').trigger('click');
	expect(useContextStore().current).toEqual({
		kind: 'organization',
		id: 'o2',
		name: 'Globex',
		role: 'member',
	});
	expect(localStorage.getItem('wirestock.context.u1')).toContain('o2');
});

it('switching leaves the open space for the start page, loading does not', async () => {
	const wrapper = await mountSwitcher(['Acme']);
	expect(wrapper.router.currentRoute.value.name).toBe('space');
	await wrapper.find('input[value="org:o1"]').trigger('click');
	await flushPromises();
	expect(wrapper.router.currentRoute.value.name).toBe('home');
});

it('four entries and more are a select', async () => {
	const wrapper = await mountSwitcher(['Acme', 'Globex', 'Initech']);
	expect(wrapper.find('[role="radiogroup"]').exists()).toBe(false);
	const select = wrapper.find('select');
	expect(select.attributes('aria-label')).toBe('Workspace');
	expect(wrapper.findAll('option').map((o) => o.text())).toEqual([
		'Personal',
		'Acme',
		'Globex',
		'Initech',
	]);
	await select.setValue('org:o3');
	expect(useContextStore().current).toMatchObject({ id: 'o3' });
});
