import { afterAll, beforeEach, expect, it, vi } from 'vitest';

// `env.ts` reads the environment on import.
vi.hoisted(() => {
	process.env.MCP_WRITE = 'off';
});
vi.mock('@better-auth/cimd/node', () => import('./helpers/mcp.js'));

import prisma from '../src/database.js';
import { buildServer } from '../src/server.js';
import { connectChat, resetMcp, rpc, WRITE_SCOPE } from './helpers/mcp.js';
import { signUpAndSignIn } from './helpers/session.js';

const app = buildServer();
afterAll(() => app.close());
beforeEach(resetMcp);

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
