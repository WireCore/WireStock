import { createApp } from 'vue';
import { registerLocale } from '@wirecore/wirelayer-vue';
import { de } from '@wirecore/wirelayer-vue/locales/de';
import App from './App.vue';
import './style.css';

// WireLayer's own texts (Close, Loading …) in German.
registerLocale('de', de);

createApp(App).mount('#app');
