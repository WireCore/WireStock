import { afterAll, beforeEach, expect, it, vi } from 'vitest';

// `env.ts` reads the environment on import.
vi.hoisted(() => {
	process.env.MCP_WRITE = 'off';
});
vi.mock('@better-auth/cimd/node', () => import('./helpers/mcp.js'));

import prisma from '../src/database.js';
import { buildServer } from '../src/server.js';
import { env } from '../src/lib/env.js';
import {
	authorize,
	connectChat,
	decide,
	pkce,
	refresh,
	resetMcp,
	rpc,
	target,
	type Tokens,
	WRITE_SCOPE,
} from './helpers/mcp.js';
import { signUpAndSignIn } from './helpers/session.js';

const app = buildServer();
afterAll(() => app.close());
beforeEach(resetMcp);

/// The server as after a restart: read again from the environment, and nothing
/// of a client's description in memory.
async function restarted(write: 'on' | 'off') {
	vi.resetModules();
	process.env.MCP_WRITE = write;
	const server = (await import('../src/server.js')).buildServer();
	process.env.MCP_WRITE = 'off';
	return server;
}

it('a client that could book keeps its connection, reads, and books again once it is on', async () => {
	let tokens: Tokens;
	const listed = async (on: typeof app) =>
		(await rpc(on, tokens.access_token)).body;
	const refreshed = async (on: typeof app) => {
		const res = await refresh(on, tokens.refresh_token);
		expect([res.statusCode, res.body]).toEqual([200, res.body]);
		tokens = res.json<Tokens>();
	};

	const before = await restarted('on');
	const { cookie } = await signUpAndSignIn(before, {
		email: 'owner@example.com',
		admin: true,
	});
	tokens = await connectChat(before, cookie, { scope: WRITE_SCOPE }, true);
	expect(await listed(before)).toContain('book_movement');
	await before.close();

	const off = await restarted('off');
	for (let i = 0; i < 2; i++) {
		await refreshed(off);
		expect(await listed(off)).toContain('get_stock');
		expect(await listed(off)).not.toContain('book_movement');
	}
	await off.close();

	const after = await restarted('on');
	expect(await listed(after)).toContain('book_movement');
	await refreshed(after);
	expect(await listed(after)).toContain('book_movement');
	await after.close();
});

it('a request without scopes, or for writing only, gives no right to write', async () => {
	const { cookie } = await signUpAndSignIn(app, {
		email: 'owner@example.com',
		admin: true,
	});
	for (const scope of [undefined, '', 'stock:write', WRITE_SCOPE]) {
		await prisma.oauthConsent.deleteMany();
		const page = target(
			await authorize(app, cookie, pkce().challenge, { scope })
		);
		expect(page.search).not.toContain('write');
		await decide(app, cookie, page.search.slice(1), true, true);
		const consents = await prisma.oauthConsent.findMany();
		expect(consents.map((c) => c.scopes).join()).not.toContain('write');
		if (scope === undefined)
			expect(JSON.parse(consents[0]!.scopes)).toContain('stock:read');
	}
	// A question from before the switch, answered after it.
	env.MCP_WRITE = true;
	const page = target(
		await authorize(app, cookie, pkce().challenge, { scope: WRITE_SCOPE })
	);
	env.MCP_WRITE = false;
	expect(page.search).toContain('write');
	await prisma.oauthConsent.deleteMany();
	await decide(app, cookie, page.search.slice(1), true, true);
	const [consent] = await prisma.oauthConsent.findMany();
	expect(consent!.scopes).toContain('stock:read');
	expect(consent!.scopes).not.toContain('write');
});

it('MCP_WRITE=off names no right to write, and a client that asks for it reads', async () => {
	for (const url of [
		'/.well-known/oauth-protected-resource/mcp',
		'/.well-known/oauth-authorization-server/api/auth',
	]) {
		const { body } = await app.inject(url);
		expect(body).toContain('stock:read');
		expect(body).not.toContain('stock:write');
	}
	const { cookie } = await signUpAndSignIn(app, {
		email: 'owner@example.com',
		admin: true,
	});
	const tokens = await connectChat(app, cookie, { scope: WRITE_SCOPE }, true);
	const { body } = await rpc(app, tokens.access_token);
	expect(body).toContain('get_stock');
	expect(body).not.toContain('book_movement');
	const [consent] = await prisma.oauthConsent.findMany();
	expect(consent!.scopes).not.toContain('stock:write');
});
