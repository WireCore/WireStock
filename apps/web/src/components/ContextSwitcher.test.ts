import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { beforeEach, expect, it, vi } from 'vitest';
import { i18n } from '../i18n';
import { useContextStore } from '../stores/context';
import ContextSwitcher from './ContextSwitcher.vue';

vi.mock('../lib/graphql', () => ({
	gql: vi.fn(async () => ({
		me: {
			id: 'u1',
			name: 'Ada',
			email: 'ada@example.org',
			isInstanceAdmin: false,
			twoFactorEnabled: true,
			organizations: [
				{
					organization: { id: 'o1', name: 'Acme', slug: 'acme' },
					role: 'admin',
				},
				{
					organization: { id: 'o2', name: 'Globex', slug: 'globex' },
					role: 'member',
				},
			],
		},
	})),
}));

async function mountSwitcher() {
	const pinia = createPinia();
	setActivePinia(pinia);
	const wrapper = mount(ContextSwitcher, {
		global: { plugins: [pinia, VueQueryPlugin, i18n] },
	});
	await flushPromises();
	return wrapper;
}

beforeEach(() => localStorage.clear());

it('lists personal and every organisation from me', async () => {
	const wrapper = await mountSwitcher();
	const labels = wrapper.findAll('option').map((o) => o.text());
	expect(labels).toEqual(['Personal', 'Acme', 'Globex']);
});

it('switching updates the context store', async () => {
	const wrapper = await mountSwitcher();
	await wrapper.find('select').setValue('org:o2');
	expect(useContextStore().current).toEqual({
		kind: 'organization',
		id: 'o2',
		name: 'Globex',
		role: 'member',
	});
	expect(localStorage.getItem('wirestock.context.u1')).toContain('o2');
});
