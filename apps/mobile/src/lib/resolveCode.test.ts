import { expect, it, vi } from 'vitest';
import { GqlError } from './api';
import { codeGuard, errorKey, resolveCode, scanNotice } from './resolveCode';

const suggestion = {
	name: 'Cola',
	manufacturer: null,
	gtin: '4006381333931',
	wcpdProductId: 'w1',
};
const lookup = (data: object) =>
	vi.fn().mockResolvedValue({
		lookupCode: {
			product: null,
			suggestion: null,
			existsInCatalog: false,
			...data,
		},
	});

it('resolves a catalog product', async () => {
	const product = { id: 'p1', name: 'Milk', baseUnit: 'l' };
	const run = lookup({ product, existsInCatalog: true });
	expect(await resolveCode('s1', ' 123 ', true, run)).toEqual({
		kind: 'product',
		product,
	});
	expect(run).toHaveBeenCalledWith('s1', '123');
});

it('says which pack a code stands for', async () => {
	const product = { id: 'p1', name: 'Milk', baseUnit: 'l' };
	const unit = { id: 'u1', name: 'Karton', factor: '12' };
	expect(
		await resolveCode('s1', '9', true, lookup({ product, unit }))
	).toEqual({ kind: 'product', product, unit });
});

it('resolves a WCPD suggestion', async () => {
	expect(await resolveCode('s1', '1', true, lookup({ suggestion }))).toEqual({
		kind: 'suggestion',
		wcpd: suggestion,
	});
});

it('resolves an unknown code', async () => {
	expect(await resolveCode('s1', '1', true, lookup({}))).toEqual({
		kind: 'unknown',
	});
});

it('knows a code of a product the caller cannot see', async () => {
	expect(
		await resolveCode('s1', '1', true, lookup({ existsInCatalog: true }))
	).toEqual({ kind: 'hidden' });
});

it('offline: manual only, no request', async () => {
	const run = lookup({});
	expect(await resolveCode('s1', '1', false, run)).toEqual({
		kind: 'offline',
	});
	expect(run).not.toHaveBeenCalled();
});

it('a network failure counts as offline, an API error is thrown', async () => {
	const down = vi.fn().mockRejectedValue(new TypeError('Network failed'));
	expect(await resolveCode('s1', '1', true, down)).toEqual({
		kind: 'offline',
	});
	const api = vi.fn().mockRejectedValue(new GqlError('RATE_LIMIT', 'x'));
	await expect(resolveCode('s1', '1', true, api)).rejects.toBeInstanceOf(
		GqlError
	);
});

it('ignores the same code for 2 s, other codes pass', () => {
	const guard = codeGuard();
	expect(guard('a', 1000)).toBe(true);
	expect(guard('a', 2999)).toBe(false);
	expect(guard('b', 3000)).toBe(true);
	expect(guard('a', 3100)).toBe(true);
	expect(guard('a', 5100)).toBe(true);
});

it('maps API errors to message keys', () => {
	expect(errorKey(new GqlError('A-FORBIDDEN', 'x'))).toBe('errors.forbidden');
	expect(errorKey(new GqlError('WC-SUS', 'x'))).toBe('errors.suspended');
	expect(
		errorKey(
			new GqlError('WC-LIM', 'x', undefined, undefined, 'products', 5)
		)
	).toBe('errors.limit');
	expect(errorKey(new GqlError('RATE_LIMIT', 'x'))).toBe('errors.rate');
	expect(errorKey(new GqlError('VALIDATION', 'x'))).toBe('errors.validation');
	expect(errorKey(new GqlError('NOT_FOUND', 'x'))).toBe('errors.notFound');
	expect(errorKey(new GqlError('CONFLICT', 'x'))).toBe('errors.conflict');
	expect(errorKey(new Error('x'))).toBe('errors.generic');
});

it('titles the scan notices and opens a screen only when allowed', () => {
	const member = { readOnlyReason: null, myRole: 'member' };
	const product = { id: 'p1', name: 'Milk', baseUnit: 'l' };
	expect(scanNotice({ kind: 'product', product }, undefined)).toBeNull();
	expect(scanNotice({ kind: 'unknown' }, member)).toBeNull();
	expect(scanNotice({ kind: 'offline' }, member)).toEqual({
		title: 'net.offline',
		text: 'scan.offline',
		toStock: true,
	});
	expect(scanNotice({ kind: 'hidden' }, member)).toEqual({
		title: 'scan.hiddenTitle',
		text: 'scan.hidden',
	});
	expect(
		scanNotice(
			{ kind: 'unknown' },
			{ ...member, readOnlyReason: 'SUSPENDED' }
		)
	).toEqual({ title: 'scan.unknownTitle', text: 'scan.readOnlyUnknown' });
	expect(
		scanNotice(
			{ kind: 'suggestion', wcpd: suggestion },
			{ ...member, myRole: 'viewer' }
		)
	).toEqual({ title: 'scan.unknownTitle', text: 'scan.noAccess' });
});
