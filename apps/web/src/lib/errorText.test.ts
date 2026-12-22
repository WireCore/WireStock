import { afterEach, beforeEach, expect, it } from 'vitest';
import { i18n } from '../i18n';
import { errorText } from './errorText';

const before = i18n.global.locale.value;
beforeEach(() => (i18n.global.locale.value = 'en'));
afterEach(() => (i18n.global.locale.value = before));

it('names the plan limit and its maximum', () => {
	i18n.global.locale.value = 'en';
	expect(errorText({ code: 'WC-LIM', limit: 'spaces', max: 3 })).toContain(
		'at most 3 spaces'
	);
	expect(errorText({ code: 'WC-LIM', limit: 'nope' })).toContain('limit');
});

it('explains the read-only and managed-elsewhere refusals', () => {
	i18n.global.locale.value = 'de';
	expect(errorText({ code: 'WC-SUS', reason: 'SUSPENDED' })).toContain(
		'gesperrt'
	);
	expect(errorText({ code: 'A-FORBIDDEN', reason: 'WIRECLOUD' })).toContain(
		'WireCloud verwaltet'
	);
	expect(
		errorText({ code: 'A-FORBIDDEN', reason: 'PRIVATE_ACCESS' })
	).toContain('privaten Zugang');
});
