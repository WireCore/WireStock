import { expect, it } from 'vitest';
import { API_VERSION } from './config';
import {
	cacheBuster,
	shouldPersist,
	clearCache,
	persistFor,
	queryClient,
} from './queryClient';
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

it('a throttled write pending at sign-out leaves nothing stored', async () => {
	await persistFor('a');
	queryClient.setQueryData(['me'], { id: 'a' });
	await new Promise((done) => setTimeout(done, 20));
	// Inside the 1 s throttle window: this write waits.
	queryClient.setQueryData(['me'], { id: 'a', name: 'A' });
	await clearCache();
	await new Promise((done) => setTimeout(done, 1200));
	expect(await storage.getItem('wirestock.cache')).toBeNull();
});

it('stock searches are not persisted, other stock lists are', () => {
	expect(shouldPersist(['stock', 's1', null, '', null])).toBe(true);
	expect(shouldPersist(['stock', 's1', null, 'klemme', null])).toBe(false);
	expect(shouldPersist(['spaces', null])).toBe(true);
	expect(shouldPersist(['instance', 'x'])).toBe(false);
});
