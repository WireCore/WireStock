import { afterAll, describe, expect, it, vi } from 'vitest';

// `env.ts` reads the environment on import.
vi.hoisted(() => {
	process.env.MCP = 'off';
});

import { buildServer } from '../src/server.js';

const app = buildServer();
afterAll(() => app.close());

describe('MCP=off', () => {
	it('answers nothing of the chat access', async () => {
		for (const url of [
			'/mcp',
			'/.well-known/oauth-protected-resource',
			'/.well-known/oauth-protected-resource/mcp',
			'/.well-known/oauth-authorization-server/api/auth',
			'/api/auth/.well-known/oauth-authorization-server',
			'/api/auth/oauth2/authorize?client_id=x',
			'/api/v1/chat-clients',
		]) {
			const res = await app.inject({
				url,
				headers: { accept: 'text/html' },
			});
			expect([url, res.statusCode]).toEqual([url, 404]);
		}
		for (const url of ['/mcp', '/api/auth/oauth2/token']) {
			const res = await app.inject({ method: 'POST', url, payload: {} });
			expect([url, res.statusCode]).toEqual([url, 404]);
		}
	});

	it('is not named by the instance', async () => {
		const res = await app.inject('/api/v1/instance');
		expect(res.json()).not.toHaveProperty('mcpUrl');
	});

	it('is also off, not a failed start, on plain http in a LAN', async () => {
		delete process.env.MCP;
		for (const [url, on] of [
			['http://192.168.1.5:8090', false],
			['https://stock.example', true],
			['http://localhost:8094', true],
		] as const) {
			vi.resetModules();
			vi.stubEnv('PUBLIC_URL', url);
			const { env } = await import('../src/lib/env.js');
			expect([url, env.MCP]).toEqual([url, on]);
		}
		vi.unstubAllEnvs();
	});
});
