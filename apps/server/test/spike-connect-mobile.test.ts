import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildServer } from '../src/server.js';

const verifier = 'v'.repeat(43);
const challenge = createHash('sha256').update(verifier).digest('base64url');

async function issueCode(app: ReturnType<typeof buildServer>) {
	const res = await app.inject({
		method: 'GET',
		url: `/spike/connect?challenge=${challenge}&state=abc`,
	});
	expect(res.statusCode).toBe(200);
	const match = /wirestock:\/\/connect\?code=([\w-]+)&amp;state=abc/.exec(
		res.body
	);
	expect(match).not.toBeNull();
	return match?.[1] ?? '';
}

function exchange(
	app: ReturnType<typeof buildServer>,
	code: string,
	v = verifier
) {
	return app.inject({
		method: 'POST',
		url: '/spike/connect/token',
		payload: { code, verifier: v },
	});
}

afterEach(() => vi.useRealTimers());

describe('spike connect mobile', () => {
	it('issues a code and exchanges it with the right verifier', async () => {
		const app = buildServer({ spikeConnect: true });
		const res = await exchange(app, await issueCode(app));
		expect(res.statusCode).toBe(200);
		expect(res.json()).toEqual({ token: 'spike-ok' });
	});

	it('rejects a wrong verifier', async () => {
		const app = buildServer({ spikeConnect: true });
		const res = await exchange(app, await issueCode(app), 'w'.repeat(43));
		expect(res.statusCode).toBe(400);
		expect(res.json()).toEqual({ error: 'invalid_grant' });
	});

	it('rejects a second use of the same code', async () => {
		const app = buildServer({ spikeConnect: true });
		const code = await issueCode(app);
		expect((await exchange(app, code)).statusCode).toBe(200);
		expect((await exchange(app, code)).statusCode).toBe(400);
	});

	it('rejects an expired code', async () => {
		vi.useFakeTimers({ toFake: ['Date'] }); // real timers keep inject working
		const app = buildServer({ spikeConnect: true });
		const code = await issueCode(app);
		vi.advanceTimersByTime(61_000);
		const res = await exchange(app, code);
		expect(res.statusCode).toBe(400);
		expect(res.json()).toEqual({ error: 'invalid_grant' });
	});

	it('escapes state and rejects bad input', async () => {
		const app = buildServer({ spikeConnect: true });
		const xss = await app.inject({
			method: 'GET',
			url: `/spike/connect?challenge=${challenge}&state=${encodeURIComponent('"><script>x</script>')}`,
		});
		expect(xss.body).not.toContain('<script>');
		const bad = await app.inject({
			method: 'GET',
			url: '/spike/connect?challenge=short&state=abc',
		});
		expect(bad.statusCode).toBe(400);
	});

	it('uses an exp:// redirect', async () => {
		const res = await buildServer({ spikeConnect: true }).inject({
			method: 'GET',
			url: `/spike/connect?challenge=${challenge}&state=abc&redirect=${encodeURIComponent('exp://192.168.1.5:8095/--/connect')}`,
		});
		expect(res.statusCode).toBe(200);
		expect(res.body).toMatch(
			/href="exp:\/\/192\.168\.1\.5:8095\/--\/connect\?code=[\w-]+&amp;state=abc"/
		);
	});

	it('rejects a redirect with another scheme', async () => {
		const res = await buildServer({ spikeConnect: true }).inject({
			method: 'GET',
			url: `/spike/connect?challenge=${challenge}&state=abc&redirect=${encodeURIComponent('https://evil.example')}`,
		});
		expect(res.statusCode).toBe(400);
	});

	it('has no spike routes without SPIKE_CONNECT', async () => {
		const res = await buildServer({ spikeConnect: false }).inject({
			method: 'GET',
			url: `/spike/connect?challenge=${challenge}&state=abc`,
		});
		expect(res.statusCode).toBe(404);
	});
});
