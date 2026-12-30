import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gql, GqlError } from './api';
import { getToken, loadSession, setToken } from './auth';
import { setServerUrl } from './config';
import { meDocument as meDoc } from './me';

function respond(status: number, body: unknown) {
	const fetch = vi.fn<typeof globalThis.fetch>(
		async () =>
			new Response(JSON.stringify(body), {
				status,
				headers: { 'content-type': 'application/json' },
			})
	);
	vi.stubGlobal('fetch', fetch);
	return fetch;
}

beforeEach(() => setServerUrl('https://stock.example.com'));
afterEach(() => vi.unstubAllGlobals());

describe('gql', () => {
	it('sends the bearer token without cookies', async () => {
		await setToken('t1');
		const fetch = respond(200, {
			data: { me: { id: 'u', name: 'N', email: 'e', locale: 'de' } },
		});
		await expect(gql(meDoc)).resolves.toMatchObject({ me: { id: 'u' } });
		const init = fetch.mock.calls[0]![1]!;
		expect(init.credentials).toBe('omit');
		expect(new Headers(init.headers).get('authorization')).toBe(
			'Bearer t1'
		);
	});

	it('a 401 of a proxy keeps the token', async () => {
		await setToken('t1');
		for (const body of ['<html>', { errors: [{ message: 'no' }] }]) {
			respond(401, body);
			await expect(gql(meDoc)).rejects.toMatchObject({
				code: 'NETWORK',
			});
			expect(getToken()).toBe('t1');
		}
	});

	it('A-AUTH clears the token', async () => {
		await setToken('t1');
		respond(200, {
			errors: [{ message: 'no', extensions: { code: 'A-AUTH' } }],
		});
		await expect(gql(meDoc)).rejects.toBeInstanceOf(GqlError);
		expect(getToken()).toBeNull();
		await loadSession();
		expect(getToken()).toBeNull();
	});

	it('other errors keep the token and carry code and reason', async () => {
		await setToken('t1');
		respond(200, {
			errors: [
				{
					message: 'busy',
					extensions: { code: 'CONFLICT', reason: 'HAS_STOCK' },
				},
			],
		});
		await expect(gql(meDoc)).rejects.toMatchObject({
			code: 'CONFLICT',
			reason: 'HAS_STOCK',
		});
		expect(getToken()).toBe('t1');
	});

	it('an error without GraphQL errors gets a generic message', async () => {
		await setToken('t1');
		respond(502, 'bad gateway');
		await expect(gql(meDoc)).rejects.toMatchObject({
			code: 'INTERNAL',
			message: 'GraphQL request failed (502)',
		});
	});
});
