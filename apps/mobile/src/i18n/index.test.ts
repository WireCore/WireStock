import { expect, it } from 'vitest';
import { pickLocale, setLocale, t } from './index';

it('the account language wins over the device, German otherwise', () => {
	expect(pickLocale('en', 'de-DE')).toBe('en');
	expect(pickLocale(null, 'en')).toBe('en');
	expect(pickLocale(undefined, 'fr')).toBe('de');
});

it('t fills in parameters in the current language', () => {
	setLocale('en');
	expect(t('connect.server', { server: 'https://x' })).toBe(
		'Server: https://x'
	);
	setLocale('de');
	expect(t('settings.signOut')).toBe('Abmelden');
});
