import { createI18n } from 'vue-i18n';
import de from './locales/de.json';
import en from './locales/en.json';

// English is the source. The instance default (`GET /api/v1/instance`, German)
// is applied in main.ts once it is known.
export const i18n = createI18n({
	legacy: false,
	locale: 'de',
	fallbackLocale: 'en',
	messages: { en, de },
});
