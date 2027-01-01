import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import type { Component } from 'vue';
import { NumberInput } from '@wirecore/wirelayer-vue';
import { createPinia } from 'pinia';
import { VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { beforeEach, expect, it, vi } from 'vitest';
import { i18n } from '../i18n';
import { operationName } from '../lib/testGql';
import { authClient } from '../lib/authClient';
import SettingsView from './SettingsView.vue';

let locale = 'en';
let overdueDevices = false;
const calls: { name: string; variables: unknown }[] = [];
vi.mock('../lib/graphql', () => ({
	gql: vi.fn((document: TypedDocumentNode, variables: unknown) => {
		const name = operationName(document);
		calls.push({ name, variables });
		return Promise.resolve({
			me: { id: 'u1', locale },
			spaces: [],
			mySettings: { expiryDigest: true, expiryDays: 3, overdueDevices },
			updateMySettings: { expiryDigest: false, expiryDays: 3 },
		});
	}),
}));
vi.mock('../lib/authClient', () => ({
	authClient: { updateUser: vi.fn(() => Promise.resolve({ data: {} })) },
}));
// The connected devices (REST).
vi.stubGlobal(
	'fetch',
	vi.fn(() => Promise.resolve(Response.json([])))
);

// Saving switches the language of the page.
beforeEach(() => (i18n.global.locale.value = 'en'));

async function mountView() {
	const wrapper = mount(SettingsView, {
		global: { plugins: [createPinia(), VueQueryPlugin, i18n] },
	});
	await flushPromises();
	return wrapper;
}

const lastSave = () =>
	calls.filter((c) => c.name === 'UpdateMySettings').at(-1)?.variables;

it('shows general and reminders beside the connected devices', async () => {
	const wrapper = await mountView();
	expect(wrapper.find('h1').text()).toBe('Settings');
	expect(wrapper.findAll('h2').map((h) => h.text())).toEqual([
		'General',
		'Reminders',
		'Connected devices',
	]);
	expect(wrapper.text()).toContain('Once a day, from 7 in the morning.');
	expect(wrapper.text()).toContain('1 to 30 days');
});

it('speaks of overdue devices only to who has to do with them', async () => {
	const longer = 'E-mail about items that expire soon and overdue devices';
	const text = async () => (await mountView()).text();
	expect(await text()).toContain('E-mail about items that expire soon');
	expect(await text()).not.toContain('overdue devices');
	overdueDevices = true;
	expect(await text()).toContain(longer);
	overdueDevices = false;
});

it('the days ahead are a whole number from 1 to 30', async () => {
	const wrapper = await mountView();
	const days = wrapper.findComponent(NumberInput as Component) as VueWrapper;
	expect(days.props()).toMatchObject({
		modelValue: 3,
		min: 1,
		max: 30,
		allowDecimal: false,
		allowNegative: false,
		suffix: 'days',
	});
	// Ark clamps on blur (jsdom typing does not reach it); the value saves as given.
	days.vm.$emit('update:modelValue', 30);
	await wrapper.find('form').trigger('submit');
	await flushPromises();
	expect(lastSave()).toEqual({
		input: { expiryDigest: true, expiryDays: 30 },
	});
	// Off, the days cannot be changed.
	await wrapper.find('[data-testid="expiry-digest"]').trigger('click');
	expect(days.props()).toMatchObject({ disabled: true });
});

it('settings saves the reminder switch', async () => {
	const wrapper = await mountView();
	await wrapper.find('[data-testid="expiry-digest"]').trigger('click');
	await wrapper.find('form').trigger('submit');
	await flushPromises();
	expect(lastSave()).toEqual({
		input: { expiryDigest: false, expiryDays: 3 },
	});
});

it("settings starts with the user's stored language", async () => {
	locale = 'de';
	const wrapper = await mountView();
	expect(wrapper.find('select').element.value).toBe('de');
	locale = 'en';
});

it('saving only the days does not send a locale', async () => {
	locale = 'de'; // differs from the UI language (en in tests)
	vi.mocked(authClient.updateUser).mockClear();
	const wrapper = await mountView();
	await wrapper.find('form').trigger('submit');
	await flushPromises();
	expect(authClient.updateUser).not.toHaveBeenCalled();
	locale = 'en';
});
