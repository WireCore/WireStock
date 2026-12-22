import { afterEach, expect, it, vi } from 'vitest';
import { getToken, loadSession, setToken, signOut } from './auth';
import { setServerUrl } from './config';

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
