import { flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { expect, it, vi } from 'vitest';
import { i18n } from '../i18n';
import { operationName } from '../lib/testGql';
import { authClient } from '../lib/authClient';
import SettingsView from './SettingsView.vue';

let locale = 'en';
const calls: { name: string; variables: unknown }[] = [];
vi.mock('../lib/graphql', () => ({
	gql: vi.fn((document: TypedDocumentNode, variables: unknown) => {
		const name = operationName(document);
		calls.push({ name, variables });
		return Promise.resolve({
			me: { id: 'u1', locale },
			mySettings: { expiryDigest: true, expiryDays: 3 },
			updateMySettings: { expiryDigest: false, expiryDays: 3 },
		});
	}),
}));
vi.mock('../lib/authClient', () => ({
	authClient: { updateUser: vi.fn(() => Promise.resolve({ data: {} })) },
}));

async function mountView() {
	const wrapper = mount(SettingsView, {
		global: { plugins: [createPinia(), VueQueryPlugin, i18n] },
	});
	await flushPromises();
	return wrapper;
}

it('settings saves the reminder switch', async () => {
	const wrapper = mount(SettingsView, {
		global: { plugins: [createPinia(), VueQueryPlugin, i18n] },
	});
	await flushPromises();
	await wrapper.find('[data-testid="expiry-digest"]').trigger('click');
	await wrapper.find('form').trigger('submit');
	await flushPromises();
	const save = calls.find((c) => c.name === 'UpdateMySettings');
	expect(save?.variables).toEqual({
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
