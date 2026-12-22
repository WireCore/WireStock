import { expect, it } from 'vitest';
import { API_VERSION } from './config';
import { cacheBuster, persistFor, queryClient } from './queryClient';
import { storage } from './storage';

it('cache buster changes with the account', () => {
	expect(cacheBuster('a')).not.toBe(cacheBuster('b'));
	expect(cacheBuster('a', API_VERSION)).not.toBe(
		cacheBuster('a', API_VERSION + 1)
	);
});

it('another account does not get the persisted cache', async () => {
	const persisted = (buster: string) =>
		JSON.stringify({
			buster,
			timestamp: Date.now(),
			clientState: {
				mutations: [],
				queries: [
					{
						queryKey: ['spaces'],
						queryHash: '["spaces"]',
						state: {
							data: ['s1'],
							status: 'success',
							dataUpdatedAt: 1,
						},
					},
				],
			},
		});

	await storage.setItem('wirestock.cache', persisted(cacheBuster('a')));
	await persistFor('b');
	expect(queryClient.getQueryData(['spaces'])).toBeUndefined();

	await storage.setItem('wirestock.cache', persisted(cacheBuster('a')));
	await persistFor('a');
	expect(queryClient.getQueryData(['spaces'])).toEqual(['s1']);
	await persistFor(null);
});
