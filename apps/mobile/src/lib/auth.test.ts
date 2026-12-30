import * as SecureStore from 'expo-secure-store';
import { afterEach, expect, it, vi } from 'vitest';
import {
	getToken,
	loadSession,
	setAccount,
	setToken,
	signOut,
	tokenFailure,
} from './auth';
import { setServerUrl } from './config';
import { ACCOUNT_KEY, storage } from './storage';

afterEach(() => vi.unstubAllGlobals());

it('sign-out revokes the current app session and forgets the token', async () => {
	setServerUrl('https://stock.example.com');
	await setToken('t1');
	const fetch = vi.fn(async (url: string, init?: RequestInit) =>
		init?.method === 'DELETE'
			? new Response(null, { status: 204 })
			: Response.json([
					{ id: 'web', current: false },
					{ id: 'app', current: true },
				])
	);
	vi.stubGlobal('fetch', fetch);
	await signOut();
	expect(fetch).toHaveBeenLastCalledWith(
		'https://stock.example.com/api/v1/sessions/app',
		expect.objectContaining({ method: 'DELETE', credentials: 'omit' })
	);
	await loadSession();
	expect(getToken()).toBeNull();
});

it('sign-out works offline', async () => {
	setServerUrl('https://stock.example.com');
	await setToken('t1');
	vi.stubGlobal('fetch', async () => {
		throw new TypeError('Network request failed');
	});
	await signOut();
	expect(getToken()).toBeNull();
});

it('sign-out is not undone by an account that a screen still shows', async () => {
	setServerUrl('https://stock.example.com');
	await setToken('t1');
	setAccount('anna');
	vi.stubGlobal('fetch', async () => {
		throw new TypeError('Network request failed');
	});
	await signOut();
	setAccount('anna');
	expect(storage.getItemSync(ACCOUNT_KEY)).toBeNull();
});

it('sign-out gives up on a server that does not answer', async () => {
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
	try {
		setServerUrl('https://stock.example.com');
		await setToken('t1');
		// Never answers; only the abort ends it, as with a real fetch.
		vi.stubGlobal(
			'fetch',
			(_url: string, init?: RequestInit) =>
				new Promise((_resolve, reject) =>
					init?.signal?.addEventListener('abort', () =>
						reject(new Error('aborted'))
					)
				)
		);
		const done = signOut();
		await vi.advanceTimersByTimeAsync(5000);
		await done;
		expect(getToken()).toBeNull();
	} finally {
		vi.useRealTimers();
	}
});

it('a failing secure store reads as signed out', async () => {
	vi.spyOn(SecureStore, 'getItemAsync').mockRejectedValueOnce(
		new Error('keystore')
	);
	await loadSession();
	expect(getToken()).toBeNull();
});

it('a 5xx of the token exchange is a server error, not a refusal', () => {
	expect(tokenFailure(400)).toBe('connect.failed');
	expect(tokenFailure(200)).toBe('connect.failed');
	expect(tokenFailure(502)).toBe('connect.serverError');
});
