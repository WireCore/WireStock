import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setAccount, setToken } from './auth';
import { confirmServer, setServerUrl } from './config';
import {
	enqueue,
	flush,
	mayBeBooked,
	queueState,
	retry,
	unsentCount,
} from './queue';
import { storage } from './storage';

/// A server that books each movement id once, like the real one.
let booked: string[];
let requests: string[];
let mode: 'ok' | 'down' | 'lost' | 'auth';
let rejected: Set<string>;
/// Ids the proxy answers with a 502 page (no GraphQL body).
let broken: Set<string>;

function json(status: number, body: unknown) {
	return new Response(JSON.stringify(body), {
		status,
		headers: { 'content-type': 'application/json' },
	});
}

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
	setServerUrl('https://stock.example.com');
	confirmServer('https://stock.example.com');
	booked = [];
	requests = [];
	mode = 'ok';
	rejected = new Set();
	broken = new Set();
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
				return json(200, {
					errors: [{ message: 'no', extensions: { code: 'A-AUTH' } }],
				});
			if (broken.has(id))
				return new Response('<html>Bad Gateway</html>', {
					status: 502,
					headers: { 'content-type': 'text/html' },
				});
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
	expect(add('m1')).toBe(true);
	expect(add('m1')).toBe(false);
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

it('nothing goes out before the server is known to be new enough', async () => {
	await signIn('a');
	// As an app before 0.3 stored it.
	add('m1');
	confirmServer(undefined);
	for (let i = 0; i < 6; i++) await flush();
	// Another server's answer does not count.
	confirmServer('https://other.example.com');
	await flush();
	expect(requests).toEqual([]);
	expect(queueState()).toMatchObject({
		pending: [{ id: 'm1', attempts: 0 }],
		failed: [],
	});

	confirmServer('https://stock.example.com');
	await flush();
	expect(booked).toEqual(['m1']);
});

it('remembers that the server may have booked an entry', async () => {
	await signIn('a');
	add('m1');
	expect(mayBeBooked('s1')).toBe(false);
	mode = 'lost';
	const sending = flush();
	// Already while it is on its way.
	expect(mayBeBooked('s1')).toBe(true);
	await sending;
	expect(mayBeBooked('s1')).toBe(true);
	expect(mayBeBooked('s2')).toBe(false);
	// Later refusals of the token do not say what the first attempt did.
	mode = 'auth';
	await flush();
	await signIn('a');
	expect(mayBeBooked('s1')).toBe(true);
	mode = 'ok';
	await flush();
	expect(mayBeBooked('s1')).toBe(false);

	// A refused token alone booked nothing.
	add('m2');
	mode = 'auth';
	await flush();
	await signIn('a');
	expect(mayBeBooked('s1')).toBe(false);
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

	// The backoff alone sends it once the network is back.
	mode = 'ok';
	await vi.advanceTimersByTimeAsync(5_000);
	await vi.waitFor(() => expect(booked).toEqual(['m1', 'm2']));
	expect(queueState().pending).toEqual([]);
});

it('a server error five times moves to failed, the rest goes out', async () => {
	await signIn('a');
	add('m1');
	add('m2');
	broken.add('m1');
	for (let i = 0; i < 4; i++) await flush();
	expect(queueState().pending.map((e) => e.id)).toEqual(['m1', 'm2']);
	expect(booked).toEqual([]);

	await flush();
	expect(queueState().failed).toMatchObject([
		{ id: 'm1', lastError: { code: 'INTERNAL' } },
	]);
	expect(booked).toEqual(['m2']);

	// A retry gets five attempts again.
	retry('m1');
	await flush();
	expect(queueState().pending.map((e) => e.id)).toEqual(['m1']);

	// Retry keeps the same movement id.
	broken.clear();
	await flush();
	await flush();
	expect(booked).toEqual(['m2', 'm1']);
});

it('network errors never move an entry to failed', async () => {
	await signIn('a');
	add('m1');
	mode = 'down';
	for (let i = 0; i < 6; i++) await flush();
	expect(queueState()).toMatchObject({
		pending: [{ id: 'm1', attempts: 6 }],
		failed: [],
	});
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
	confirmServer('https://other.example.com');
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
	(await import('./config')).confirmServer('https://stock.example.com');
	await auth.loadSession();
	expect(queue.queueState().pending.map((e) => e.id)).toEqual(['m1', 'm2']);
	await queue.flush();
	expect(booked).toEqual(['m1', 'm2']);
});

it('counts the unsent entries of the signed-in account on this server', async () => {
	await signIn('a');
	add('m1');
	add('m2', 's2');
	rejected.add('m2');
	mode = 'down';
	await flush();
	await signIn('b');
	add('m3');
	expect(unsentCount()).toBe(1);

	await signIn('a');
	// Pending and refused („Prüfen“) both count.
	mode = 'ok';
	await flush();
	expect(queueState().failed.map((e) => e.id)).toEqual(['m2']);
	expect(unsentCount()).toBe(1);
	add('m4');
	expect(unsentCount()).toBe(2);

	setServerUrl('https://other.example.com');
	expect(unsentCount()).toBe(0);
});

it('a corrupt stored queue counts as empty and is replaced', async () => {
	storage.setItemSync('wirestock.queue', '{"pending": [');
	expect(queueState()).toEqual({ pending: [], failed: [] });
	await signIn('a');
	expect(add('m1')).toBe(true);
	expect(
		(
			JSON.parse(storage.getItemSync('wirestock.queue')!) as {
				pending: unknown[];
			}
		).pending
	).toHaveLength(1);
});
