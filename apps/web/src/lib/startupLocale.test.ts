import { expect, it } from 'vitest';
import { startupLocale } from './startupLocale';

it('the instance language applies only when not signed in', () => {
	expect(startupLocale('anonymous', 'de')).toBe('de');
	expect(startupLocale('anonymous', 'en')).toBe('en');
	expect(startupLocale('ready', 'de')).toBeNull();
	expect(startupLocale('ready', 'en')).toBeNull();
});
