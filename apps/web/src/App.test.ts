import { flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h } from 'vue';
import { afterEach, expect, it } from 'vitest';
import { registerLocale, useTranslations } from '@wirecore/wirelayer-vue';
import { de } from '@wirecore/wirelayer-vue/locales/de';
import { i18n } from './i18n';
import App from './App.vue';

// As in main.ts.
registerLocale('de', de);

// Stands in for a page: shows one of WireLayer's own texts.
const Page = defineComponent(() => {
	const texts = useTranslations();
	return () => h('p', texts.common.close);
});

afterEach(() => {
	i18n.global.locale.value = 'en';
});

it("WireLayer's own texts follow the app language", async () => {
	const wrapper = mount(App, {
		global: { plugins: [i18n], stubs: { RouterView: Page } },
	});
	expect(wrapper.get('p').text()).toBe('Close');
	i18n.global.locale.value = 'de';
	await flushPromises();
	expect(wrapper.get('p').text()).toBe('Schließen');
});
