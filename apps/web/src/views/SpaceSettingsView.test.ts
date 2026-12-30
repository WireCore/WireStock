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
const state = vi.hoisted(() => ({ confirmed: false, calls: [] as string[] }));
vi.mock('@wirecore/wirelayer-vue', async (importOriginal) => ({
	...(await importOriginal<typeof import('@wirecore/wirelayer-vue')>()),
	confirm: vi.fn(() => Promise.resolve(state.confirmed)),
}));
vi.mock('../lib/graphql', () => ({
	gql: vi.fn((document: TypedDocumentNode) => {
		state.calls.push(operationName(document));
		return Promise.resolve(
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
		);
	}),
}));

async function mountView() {
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [
			{ path: '/spaces/:id/settings', component: SpaceSettingsView },
			{ path: '/', name: 'home', component: { template: '<i />' } },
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

it('the owner deletes after a danger confirmation with the export hint', async () => {
	ownerId = 'u1';
	const { confirm } = await import('@wirecore/wirelayer-vue');
	const wrapper = await mountView();
	expect(wrapper.text()).toContain(
		'Deletes “Kitchen” with all locations, stock and bookings. Only the owner can do this.'
	);
	state.calls.length = 0;
	state.confirmed = false;
	await wrapper.find('[data-testid="delete-space"]').trigger('click');
	await flushPromises();
	expect(confirm).toHaveBeenCalledWith(
		expect.objectContaining({
			title: 'Delete space “Kitchen”?',
			description: expect.stringContaining('Export them first') as string,
			status: 'danger',
			confirmLabel: 'Delete space',
		})
	);
	expect(state.calls).not.toContain('DeleteSpace');
	state.confirmed = true;
	await wrapper.find('[data-testid="delete-space"]').trigger('click');
	await flushPromises();
	expect(state.calls).toContain('DeleteSpace');
});

it('modules beyond release 1 are switched off with "Coming later"', async () => {
	const wrapper = await mountView();
	const switches = wrapper.findAll('input[role="switch"], [role="switch"]');
	expect(switches.length).toBeGreaterThan(0);
	expect(wrapper.text()).toContain('General');
	expect(wrapper.text()).toContain('The mode only sets the default modules.');
	expect(wrapper.text()).toContain('Coming later');
});

it('units and minimum stock can be switched and say what they do', async () => {
	readOnlyReason = null;
	const wrapper = await mountView();
	for (const key of ['units', 'minStock', 'inventory'] as const) {
		const item = wrapper
			.findAll('li')
			.find((li) => li.text().includes(i18n.global.t(`modules.${key}`)))!;
		expect(item.text()).toContain(i18n.global.t(`modules.hints.${key}`));
		expect(item.text()).not.toContain('Coming later');
		expect(item.find('[disabled]').exists()).toBe(false);
	}
});
