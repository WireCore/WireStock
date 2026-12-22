import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setAccount, setToken } from './auth';
import { setServerUrl } from './config';
import { enqueue, flush, queueState, retry } from './queue';

/// A server that books each movement id once, like the real one.
let booked: string[];
let requests: string[];
let mode: 'ok' | 'down' | 'lost' | 'auth';
let rejected: Set<string>;

function json(status: number, body: unknown) {
	return new Response(JSON.stringify(body), {
		status,
		headers: { 'content-type': 'application/json' },
	});
}

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
	setServerUrl('https://stock.example.com');
	booked = [];
	requests = [];
	mode = 'ok';
	rejected = new Set();
	vi.stubGlobal(
		'fetch',
		vi.fn<typeof globalThis.fetch>(async (_url, init) => {
			const id = (
				JSON.parse(init!.body as string) as {
					variables: { input: { movementId: string } };
				}
			).variables.input.movementId;
			requests.push(id);
			if (mode === 'down') throw new TypeError('Network request failed');
			if (mode === 'auth')
				return json(401, { errors: [{ message: 'no' }] });
			if (rejected.has(id))
				return json(200, {
					errors: [
						{ message: 'gone', extensions: { code: 'VALIDATION' } },
					],
				});
			if (!booked.includes(id)) booked.push(id);
			// Booked, but the answer never reaches the device.
			if (mode === 'lost') throw new TypeError('Network request failed');
			return json(200, { data: { book: { movement: { id } } } });
		})
	);
});

afterEach(() => {
	vi.clearAllTimers();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

async function signIn(account: string) {
	await setToken(`token-${account}`);
	setAccount(account);
}

const add = (id: string, spaceId = 's1') =>
	enqueue({
		id,
		spaceId,
		mutation: 'book',
		variables: {
			input: { movementId: id, spaceId, type: 'consume', quantity: '1' },
		},
		label: id,
	});

it('same movement id twice books once (replay removes entry)', async () => {
	await signIn('a');
	add('m1');
	add('m1');
	expect(queueState().pending).toHaveLength(1);

	mode = 'lost';
	await flush();
	expect(queueState().pending).toHaveLength(1);

	mode = 'ok';
	// Two flushes at once send the entry once.
	await Promise.all([flush(), flush()]);
	expect(requests).toEqual(['m1', 'm1']);
	expect(booked).toEqual(['m1']);
	expect(queueState().pending).toEqual([]);
});

it('order kept', async () => {
	await signIn('a');
	add('m1');
	add('m2');
	add('m3');
	await flush();
	expect(booked).toEqual(['m1', 'm2', 'm3']);
	expect(queueState().pending).toEqual([]);
});

it('network error keeps entry and stops', async () => {
	await signIn('a');
	add('m1');
	add('m2');
	mode = 'down';
	await flush();
	expect(requests).toEqual(['m1']);
	const { pending } = queueState();
	expect(pending.map((e) => e.id)).toEqual(['m1', 'm2']);
	expect(pending[0]).toMatchObject({
		attempts: 1,
		lastError: { code: 'NETWORK' },
	});

	// The backoff sends it once the network is back.
	mode = 'ok';
	await vi.runOnlyPendingTimersAsync();
	await flush();
	expect(booked).toEqual(['m1', 'm2']);
});

it('validation error moves to failed without blocking the rest', async () => {
	await signIn('a');
	add('m1');
	add('m2');
	rejected.add('m1');
	await flush();
	expect(booked).toEqual(['m2']);
	expect(queueState().pending).toEqual([]);
	expect(queueState().failed).toMatchObject([
		{ id: 'm1', lastError: { code: 'VALIDATION', message: 'gone' } },
	]);

	// Retry sends the same movement id again.
	rejected.clear();
	retry('m1');
	await flush();
	expect(booked).toEqual(['m2', 'm1']);
	expect(queueState()).toEqual({ pending: [], failed: [] });
});

it("other account's entries are not sent", async () => {
	await signIn('a');
	add('m1');
	await signIn('b');
	add('m2');
	await flush();
	expect(requests).toEqual(['m2']);
	expect(queueState().pending.map((e) => e.id)).toEqual(['m1']);

	// Nor those of the same account on another server.
	await signIn('a');
	setServerUrl('https://other.example.com');
	await flush();
	expect(requests).toEqual(['m2']);
});

it('a refused token stops and keeps the entries', async () => {
	await signIn('a');
	add('m1');
	add('m2');
	mode = 'auth';
	await flush();
	expect(requests).toEqual(['m1']);
	expect(queueState().pending.map((e) => e.id)).toEqual(['m1', 'm2']);

	// Signed in again with the same account, they go out.
	mode = 'ok';
	await signIn('a');
	await flush();
	expect(booked).toEqual(['m1', 'm2']);
});

it('survives reload from storage', async () => {
	await signIn('a');
	add('m1');
	add('m2');

	// A killed app: fresh modules, only the device storage is left.
	vi.resetModules();
	const auth = await import('./auth');
	const queue = await import('./queue');
	await auth.loadSession();
	expect(queue.queueState().pending.map((e) => e.id)).toEqual(['m1', 'm2']);
	await queue.flush();
	expect(booked).toEqual(['m1', 'm2']);
});
