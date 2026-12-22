import { describe, expect, it, vi } from 'vitest';
import {
	expiryState,
	formatShortExpiry,
	relativeDays,
	todayIso,
} from './expiry';

const today = '2026-12-22';

it('expiryState: expired, soon within the days, ok later, null without a date', () => {
	expect(expiryState('2026-12-21', today, 7)).toBe('expired');
	expect(expiryState('2026-12-22', today, 7)).toBe('soon');
	expect(expiryState('2026-12-29', today, 7)).toBe('soon');
	expect(expiryState('2026-12-30', today, 7)).toBe('ok');
	expect(expiryState('2026-12-21T00:00:00.000Z', today, 0)).toBe('expired');
	expect(expiryState(null, today, 7)).toBeNull();
});

it('todayIso is the local date', () => {
	expect(todayIso(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
});

it('todayIso uses the local day, not UTC', () => {
	vi.stubEnv('TZ', 'Pacific/Auckland');
	try {
		// 12:00 UTC is already the 22nd (01:00) in Auckland.
		expect(todayIso(new Date('2026-12-21T12:00:00Z'))).toBe('2026-12-22');
	} finally {
		vi.unstubAllEnvs();
	}
});

describe('relativeDays', () => {
	it('german', () => {
		expect(relativeDays('2026-12-20', today, 'de')).toBe(
			'seit 2 Tagen abgelaufen'
		);
		expect(relativeDays('2026-12-21', today, 'de')).toBe(
			'seit gestern abgelaufen'
		);
		expect(relativeDays('2026-12-22', today, 'de')).toBe('heute');
		expect(relativeDays('2026-12-23', today, 'de')).toBe('morgen');
		expect(relativeDays('2026-12-25', today, 'de')).toBe('in 3 Tagen');
	});
	it('english', () => {
		expect(relativeDays('2026-12-20', today, 'en')).toBe(
			'expired 2 days ago'
		);
		expect(relativeDays('2026-12-21', today, 'en')).toBe(
			'expired yesterday'
		);
		expect(relativeDays('2026-12-22', today, 'en')).toBe('today');
		expect(relativeDays('2026-12-23', today, 'en')).toBe('tomorrow');
		expect(relativeDays('2026-12-25', today, 'en')).toBe('in 3 days');
	});
});

it('formatShortExpiry drops the year only for the current one', () => {
	expect(formatShortExpiry('2026-12-23', today, 'de')).toBe('23.12.');
	expect(formatShortExpiry('2027-04-30', today, 'de')).toBe('30.04.27');
	expect(formatShortExpiry('2026-12-23', today, 'en')).toBe('12/23');
	expect(formatShortExpiry('2027-04-30', today, 'en')).toBe('04/30/27');
});
