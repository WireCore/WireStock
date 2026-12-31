import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { Switch } from '@wirecore/wirelayer-vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import { beforeEach, expect, it, vi } from 'vitest';
import { i18n } from '../i18n';
import { operationName } from '../lib/testGql';
import { useSessionStore } from '../stores/session';
import SpaceSettingsView from './SpaceSettingsView.vue';

let ownerId = 'u1';
let readOnlyReason: string | null = null;
const on = { modules: [], lockedModules: [], pausedModules: [] } as Record<
	'modules' | 'lockedModules' | 'pausedModules',
	string[]
>;
let sent: unknown;
const state = vi.hoisted(() => ({ confirmed: false, calls: [] as string[] }));
vi.mock('@wirecore/wirelayer-vue', async (importOriginal) => ({
	...(await importOriginal<typeof import('@wirecore/wirelayer-vue')>()),
	confirm: vi.fn(() => Promise.resolve(state.confirmed)),
}));
vi.mock('../lib/graphql', () => ({
	gql: vi.fn((document: TypedDocumentNode, variables: unknown) => {
		state.calls.push(operationName(document));
		if (operationName(document) === 'UpdateSpace') sent = variables;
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
							...on,
							timezone: 'UTC',
							owner: { kind: 'user', id: ownerId, name: 'Ada' },
							myRole: 'manager',
							readOnlyReason,
						},
					}
		);
	}),
}));

beforeEach(() => {
	on.modules = ['expiry'];
	on.lockedModules = [];
	on.pausedModules = [];
	sent = undefined;
});

async function mountView() {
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
			{ path: '/spaces/:id/settings', component: SpaceSettingsView },
			{
				path: '/spaces/:id/fields',
				name: 'space-fields',
				component: { template: '<i />' },
			},
			{ path: '/', name: 'home', component: { template: '<i />' } },
		],
	});
	await router.push('/spaces/s1/settings');
	const wrapper = mount(SpaceSettingsView, {
		global: { plugins: [pinia, router, VueQueryPlugin, i18n] },
	});
	await flushPromises();
	return wrapper;
}

it('leads to the custom fields of the catalog', async () => {
	const link = (await mountView()).get('[data-testid="custom-fields"]');
	expect(link.attributes('href')).toBe('/spaces/s1/fields');
});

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

type View = Awaited<ReturnType<typeof mountView>>;
const itemOf = (wrapper: View, key: string) =>
	wrapper
		.findAll('li')
		.find((li) => li.text().startsWith(i18n.global.t(`modules.${key}`)))!;
// The hidden input of the switch ignores events in jsdom, so its component.
const switchOf = (wrapper: View, key: string) =>
	wrapper
		.findAllComponents(Switch)
		.find((s) => s.text().startsWith(i18n.global.t(`modules.${key}`)))!;
const isOff = (wrapper: View, key: string) =>
	switchOf(wrapper, key).props('disabled') === true;
const isOn = (wrapper: View, key: string) =>
	switchOf(wrapper, key).props('checked') === true;
async function flip(wrapper: View, key: string) {
	switchOf(wrapper, key).vm.$emit('update:checked', !isOn(wrapper, key));
	await flushPromises();
}
async function saveIt(wrapper: View) {
	await wrapper.find('form').trigger('submit');
	await flushPromises();
	return (sent as { input: Record<string, unknown> }).input;
}

it('every module can be switched; new ones say what they do', async () => {
	const wrapper = await mountView();
	expect(wrapper.findAll('[role="switch"]')).toHaveLength(11);
	for (const key of [
		'units',
		'minStock',
		'inventory',
		'orders',
		'projects',
		'serials',
		'valuation',
		'batches',
	]) {
		expect(itemOf(wrapper, key).text()).toContain(
			i18n.global.t(`modules.hints.${key}`)
		);
		expect(isOff(wrapper, key)).toBe(false);
	}
	expect(wrapper.find('[data-testid="modules-locked"]').exists()).toBe(false);
	await flip(wrapper, 'orders');
	expect(await saveIt(wrapper)).toMatchObject({
		modules: ['expiry', 'orders'],
		pausedModules: [],
	});
});

it('a module the plan lacks is locked, with the way to WireCloud', async () => {
	on.lockedModules = ['batches'];
	const wrapper = await mountView();
	expect(isOff(wrapper, 'batches')).toBe(true);
	expect(itemOf(wrapper, 'batches').text()).toContain(
		'Not included in your plan'
	);
	expect(isOff(wrapper, 'orders')).toBe(false);
	const box = wrapper.find('[data-testid="modules-locked"]');
	expect(box.text()).toContain('Not in your plan: Batches');
	expect(box.find('a').attributes('href')).toBe('https://wirecloud.test');
});

it('saving keeps a locked module that is on, until it is switched off', async () => {
	on.lockedModules = ['batches'];
	on.pausedModules = ['batches'];
	const wrapper = await mountView();
	expect(isOn(wrapper, 'batches')).toBe(true);
	expect(isOff(wrapper, 'batches')).toBe(false);
	expect(await saveIt(wrapper)).toMatchObject({
		modules: ['expiry'],
		pausedModules: ['batches'],
	});
	await flip(wrapper, 'batches');
	expect(isOn(wrapper, 'batches')).toBe(false);
	expect(await saveIt(wrapper)).toMatchObject({
		modules: ['expiry'],
		pausedModules: [],
	});
});

it('assignments need serials and go off with them', async () => {
	const wrapper = await mountView();
	const hint = 'Needs the module Serial numbers.';
	expect(isOff(wrapper, 'assignments')).toBe(true);
	expect(itemOf(wrapper, 'assignments').text()).toContain(hint);
	await flip(wrapper, 'serials');
	expect(isOff(wrapper, 'assignments')).toBe(false);
	expect(itemOf(wrapper, 'assignments').text()).not.toContain(hint);
	await flip(wrapper, 'assignments');
	expect(isOn(wrapper, 'assignments')).toBe(true);
	await flip(wrapper, 'serials');
	expect(isOn(wrapper, 'assignments')).toBe(false);
	expect(isOff(wrapper, 'assignments')).toBe(true);
	expect((await saveIt(wrapper)).modules).toEqual(['expiry']);
});

it('serials the plan lost go off and on again without losing assignments', async () => {
	on.lockedModules = ['serials'];
	on.pausedModules = ['serials', 'assignments'];
	const wrapper = await mountView();
	const hint = 'Needs the module Serial numbers.';
	expect(isOn(wrapper, 'assignments')).toBe(true);
	// It does not work at the moment, and this is why.
	expect(itemOf(wrapper, 'assignments').text()).toContain(hint);
	await flip(wrapper, 'serials');
	expect(isOn(wrapper, 'assignments')).toBe(false);
	expect(isOff(wrapper, 'assignments')).toBe(true);
	expect(await saveIt(wrapper)).toMatchObject({
		modules: ['expiry'],
		pausedModules: [],
	});
	await flip(wrapper, 'serials');
	expect(isOn(wrapper, 'assignments')).toBe(true);
	await flip(wrapper, 'assignments');
	await flip(wrapper, 'assignments');
	expect(await saveIt(wrapper)).toMatchObject({
		modules: ['expiry'],
		pausedModules: ['serials', 'assignments'],
	});
});

it('assignments stored without serials stay when something else is saved', async () => {
	on.pausedModules = ['assignments'];
	const wrapper = await mountView();
	expect(isOn(wrapper, 'assignments')).toBe(true);
	expect(await saveIt(wrapper)).toMatchObject({
		modules: ['expiry'],
		pausedModules: ['assignments'],
	});
});
