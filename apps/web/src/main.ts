import { createApp } from 'vue';
import { createPinia } from 'pinia';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { registerLocale } from '@wirecore/wirelayer-vue';
import { de } from '@wirecore/wirelayer-vue/locales/de';
import App from './App.vue';
import { i18n } from './i18n';
import { queryClient } from './lib/queryClient';
import { createAppRouter } from './router';
import { startupLocale } from './lib/startupLocale';
import { useSessionStore } from './stores/session';
import './style.css';

// WireLayer's own texts (Close, Loading …) in German.
registerLocale('de', de);

const pinia = createPinia();
const app = createApp(App)
	.use(pinia)
	.use(VueQueryPlugin, { queryClient })
	.use(i18n);
const router = createAppRouter();
app.use(router);

// The instance default language, once the first guard has loaded it.
void router.isReady().then(() => {
	const session = useSessionStore();
	const locale = startupLocale(session.status, session.instance?.locale);
	if (locale) {
		i18n.global.locale.value = locale;
		document.documentElement.lang = locale;
	}
});

app.mount('#app');
