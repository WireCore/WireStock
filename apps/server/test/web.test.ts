import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { env } from '../src/lib/env.js';
import { buildServer } from '../src/server.js';

const HTML = { accept: 'text/html,application/xhtml+xml' };

describe('web app from WEB_DIST', () => {
	const dist = mkdtempSync(join(tmpdir(), 'wirestock-web-'));
	let app: ReturnType<typeof buildServer>;

	beforeAll(() => {
		writeFileSync(join(dist, 'index.html'), '<div id="app"></div>');
		mkdirSync(join(dist, 'assets'));
		writeFileSync(join(dist, 'assets', 'index-abc123.js'), 'export {};');
		env.WEB_DIST = dist;
		app = buildServer();
	});
	afterAll(async () => {
		env.WEB_DIST = undefined;
		await app.close();
		rmSync(dist, { recursive: true });
	});

	it('serves index.html without caching', async () => {
		const res = await app.inject({ url: '/', headers: HTML });
		expect(res.statusCode).toBe(200);
		expect(res.body).toContain('<div id="app">');
		expect(res.headers['cache-control']).toBe('no-cache');
	});

	it('answers a deep link with index.html', async () => {
		const res = await app.inject({ url: '/spaces/abc', headers: HTML });
		expect(res.statusCode).toBe(200);
		expect(res.headers['content-type']).toContain('text/html');
		expect(res.body).toContain('<div id="app">');
	});

	it('answers the link of a label with index.html', async () => {
		for (const url of ['/q/l/abcdefghjk', '/q/p/abcdefghjk']) {
			const res = await app.inject({ url, headers: HTML });
			expect(res.statusCode).toBe(200);
			expect(res.body).toContain('<div id="app">');
		}
	});

	it('answers HEAD for a deep link like GET', async () => {
		const res = await app.inject({
			method: 'HEAD',
			url: '/spaces/abc',
			headers: HTML,
		});
		expect(res.statusCode).toBe(200);
		expect(res.headers['content-type']).toContain('text/html');
	});

	it('caches hashed assets for a year', async () => {
		const res = await app.inject('/assets/index-abc123.js');
		expect(res.statusCode).toBe(200);
		expect(res.headers['cache-control']).toBe(
			'public, max-age=31536000, immutable'
		);
	});

	it('answers a missing asset with 404, not index.html', async () => {
		const res = await app.inject({
			url: '/assets/missing-000.js',
			headers: HTML,
		});
		expect(res.statusCode).toBe(404);
		expect(res.json()).toEqual({ code: 'NOT_FOUND' });
	});

	it('keeps JSON 404 for unknown api, graphql and wirecloud paths', async () => {
		for (const url of [
			'/api/v1/unknown',
			'/graphql/x',
			'/.well-known/x',
			'/wc/v1/unknown',
		]) {
			const res = await app.inject({ url, headers: HTML });
			expect(res.statusCode).toBe(404);
			expect(res.json()).toEqual({ code: 'NOT_FOUND' });
		}
	});

	it('answers requests that do not want HTML with 404', async () => {
		const res = await app.inject({
			url: '/spaces/abc',
			headers: { accept: 'application/json' },
		});
		expect(res.statusCode).toBe(404);
	});
});
