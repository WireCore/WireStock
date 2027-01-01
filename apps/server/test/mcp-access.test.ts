import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@better-auth/cimd/node', () => import('./helpers/mcp.js'));

import prisma from '../src/database.js';
import { createResetLink } from '../src/lib/auth.js';
import { env } from '../src/lib/env.js';
import { buildServer } from '../src/server.js';
import { purgeChatClients } from '../src/services/ChatClientService.js';
import { PASSWORD, tokenOf } from './helpers/auth.js';
import {
	authorize,
	CLAUDE_CODE,
	CLAUDE,
	codeFor,
	connectChat,
	exchange,
	pkce,
	refresh,
	resetMcp,
	rpc,
	type Tokens,
} from './helpers/mcp.js';
import { signUpAndSignIn } from './helpers/session.js';

const app = buildServer();
afterAll(() => app.close());

let jana: { cookie: string; userId: string };
let tokens: Tokens;

beforeEach(async () => {
	await resetMcp();
	jana = await signUpAndSignIn(app, {
		email: 'jana@example.com',
		admin: true,
	});
	tokens = await connectChat(app, jana.cookie);
});

const post = (url: string, payload: object, cookie = jana.cookie) =>
	app.inject({
		method: 'POST',
		url,
		headers: { cookie, origin: env.PUBLIC_URL },
		payload,
	});

async function expectEnded(old = tokens) {
	expect((await rpc(app, old.access_token)).statusCode).toBe(401);
	const res = await refresh(app, old.refresh_token);
	expect(res.statusCode).toBe(400);
	expect(res.json()).toMatchObject({ error: 'invalid_grant' });
}
const expectAlive = async () =>
	expect((await rpc(app, tokens.access_token)).statusCode).toBe(200);

describe('what ends a chat client', () => {
	it('signing out everywhere', async () => {
		const res = await post('/api/auth/revoke-sessions', {});
		expect(res.statusCode).toBe(200);
		await expectEnded();
	});

	it('signing out everywhere else', async () => {
		await post('/api/auth/revoke-other-sessions', {});
		await expectEnded();
	});

	it('a new password with the other sessions signed out', async () => {
		const wrong = await post('/api/auth/change-password', {
			currentPassword: 'wrong password',
			newPassword: 'another long password',
			revokeOtherSessions: true,
		});
		expect(wrong.statusCode).toBe(400);
		await expectAlive();
		const res = await post('/api/auth/change-password', {
			currentPassword: PASSWORD,
			newPassword: 'another long password',
			revokeOtherSessions: true,
		});
		expect(res.statusCode).toBe(200);
		await expectEnded();
	});

	it('a password reset', async () => {
		const link = await createResetLink('jana@example.com');
		await expectAlive();
		const res = await post('/api/auth/reset-password', {
			token: tokenOf(link, 'token'),
			newPassword: 'another long password',
		});
		expect(res.statusCode).toBe(200);
		await expectEnded();
	});

	it('the deleted account', async () => {
		await prisma.user.delete({ where: { id: jana.userId } });
		await expectEnded();
		expect(await prisma.oauthConsent.count()).toBe(0);
	});

	it('a second factor the instance now demands, until it is set up', async () => {
		await prisma.instanceSetting.create({
			data: { key: 'require2fa', value: true },
		});
		expect((await rpc(app, tokens.access_token)).statusCode).toBe(401);
		await prisma.user.update({
			where: { id: jana.userId },
			data: { twoFactorEnabled: true },
		});
		await expectAlive();
	});

	it('not an ordinary sign-out: a connector outlives the browser', async () => {
		await post('/api/auth/sign-out', {});
		const next = await refresh(app, tokens.refresh_token);
		expect(next.statusCode).toBe(200);
		expect(
			(await rpc(app, next.json<Tokens>().access_token)).statusCode
		).toBe(200);
	});

	it('an ordinary sign-out, for a client that cannot refresh', async () => {
		const short = await connectChat(app, jana.cookie, {
			scope: 'stock:read',
		});
		expect((await rpc(app, short.access_token)).statusCode).toBe(200);
		await post('/api/auth/sign-out', {});
		expect((await rpc(app, short.access_token)).statusCode).toBe(401);
	});

	it('nothing of another person', async () => {
		const max = await signUpAndSignIn(app, { email: 'max@example.com' });
		await connectChat(app, max.cookie);
		await post('/api/auth/revoke-sessions', {}, max.cookie);
		await expectAlive();
	});
});

describe('the settings page', () => {
	const list = async (cookie = jana.cookie) =>
		(
			await app.inject({
				url: '/api/v1/chat-clients',
				headers: { cookie },
			})
		).json<{
			clients: {
				id: string;
				name: string;
				host: string;
				lastUsedAt: string | null;
			}[];
			calls: { tool: string; client: string; at: string }[];
		}>();
	const revoke = (id: string, cookie = jana.cookie) =>
		app.inject({
			method: 'DELETE',
			url: `/api/v1/chat-clients/${id}`,
			headers: { cookie, origin: env.PUBLIC_URL },
		});

	it('needs a sign-in', async () => {
		for (const url of [
			'/api/v1/chat-clients',
			'/api/v1/chat-clients/name?client_id=x',
		]) {
			expect((await app.inject(url)).statusCode).toBe(401);
		}
		const res = await app.inject({
			method: 'DELETE',
			url: '/api/v1/chat-clients/x',
		});
		expect(res.statusCode).toBe(401);
	});

	it('lists own clients and calls, without what was asked', async () => {
		expect((await list()).clients).toMatchObject([
			{ name: 'Claude', host: 'claude.ai', lastUsedAt: null },
		]);
		await rpc(app, tokens.access_token, 'tools/call', {
			name: 'search_products',
			arguments: { query: 'geheimnis' },
		});
		const mine = await list();
		expect(mine.clients[0]?.lastUsedAt).toBeTruthy();
		expect(mine.calls).toMatchObject([
			{ tool: 'search_products', client: 'Claude' },
		]);
		expect(JSON.stringify(mine)).not.toContain(tokens.access_token);
		expect(
			JSON.stringify(await prisma.chatCall.findMany(), (_k, v) =>
				typeof v === 'bigint' ? String(v) : (v as unknown)
			)
		).not.toContain('geheimnis');
		const max = await signUpAndSignIn(app, { email: 'max@example.com' });
		expect(await list(max.cookie)).toEqual({
			canWrite: true,
			clients: [],
			calls: [],
		});
	});

	it('revoking ends one client at once, only by its person', async () => {
		const code = await connectChat(app, jana.cookie, {
			client_id: CLAUDE_CODE,
			redirect_uri: 'http://localhost:51234/callback',
		});
		const { clients } = await list();
		const claude = clients.find((c) => c.name === 'Claude')!;
		const max = await signUpAndSignIn(app, { email: 'max@example.com' });
		expect((await revoke(claude.id, max.cookie)).statusCode).toBe(404);
		await expectAlive();
		expect((await revoke(claude.id)).statusCode).toBe(204);
		await expectEnded();
		expect((await rpc(app, code.access_token)).statusCode).toBe(200);
		expect((await list()).clients.map((c) => c.name)).toEqual([
			'Claude Code',
		]);
		expect((await revoke(claude.id)).statusCode).toBe(404);
	});

	it('a code from before the revocation gives no access after it', async () => {
		const { verifier, challenge } = pkce();
		const code = await codeFor(app, jana.cookie, challenge);
		await revoke((await list()).clients[0]!.id);
		const late = await exchange(app, code, verifier);
		if (late.statusCode === 200) {
			const { access_token } = late.json<Tokens>();
			expect((await rpc(app, access_token)).statusCode).toBe(401);
			expect((await list()).clients).toEqual([]);
			await purgeChatClients(new Date());
			expect(await prisma.oauthRefreshToken.count()).toBe(0);
		}
	});

	it('a token from before a revocation stays dead when allowed again', async () => {
		const { verifier, challenge } = pkce();
		const code = await codeFor(app, jana.cookie, challenge);
		await revoke((await list()).clients[0]!.id);
		const late = await exchange(app, code, verifier);
		expect(late.statusCode).toBe(200);
		const { access_token } = late.json<Tokens>();
		await new Promise((resolve) => setTimeout(resolve, 1100));
		const again = await connectChat(app, jana.cookie);
		expect((await rpc(app, again.access_token)).statusCode).toBe(200);
		expect((await rpc(app, access_token)).statusCode).toBe(401);
	});

	it('forgets clients nobody allowed after a day', async () => {
		const { challenge } = pkce();
		await authorize(app, jana.cookie, challenge, {
			client_id: CLAUDE_CODE,
			redirect_uri: 'http://localhost:51234/callback',
		});
		const names = async () =>
			(await prisma.oauthClient.findMany()).map((c) => c.name).sort();
		const hours = (n: number) => new Date(Date.now() + n * 3_600_000);
		await purgeChatClients(hours(23));
		expect(await names()).toEqual(['Claude', 'Claude Code']);
		await purgeChatClients(hours(25));
		expect(await names()).toEqual(['Claude']);
		// The connected one goes a day after it was revoked, not before.
		await revoke((await list()).clients[0]!.id);
		await purgeChatClients(new Date());
		expect(await names()).toEqual(['Claude']);
		await purgeChatClients(hours(25));
		expect(await names()).toEqual([]);
		// And can be connected afresh.
		await connectChat(app, jana.cookie);
		expect(await names()).toEqual(['Claude']);
	});

	it('names a client only once it is known', async () => {
		const name = (id: string) =>
			app.inject({
				url: `/api/v1/chat-clients/name?client_id=${encodeURIComponent(id)}`,
				headers: { cookie: jana.cookie },
			});
		expect((await name(CLAUDE)).json()).toEqual({ name: 'Claude' });
		expect((await name(CLAUDE.toUpperCase())).statusCode).toBe(404);
		await prisma.oauthClient.updateMany({
			data: { name: `Cla\u202Eude\n${'x'.repeat(200)}` },
		});
		expect((await name(CLAUDE)).json()).toEqual({
			name: `Cla ude ${'x'.repeat(52)}`,
		});
	});

	it('forgets calls after 30 days and expired tokens', async () => {
		await rpc(app, tokens.access_token, 'tools/call', {
			name: 'list_spaces',
			arguments: {},
		});
		const days = (n: number) => new Date(Date.now() + n * 86_400_000);
		await purgeChatClients(days(29));
		expect(await prisma.chatCall.count()).toBe(1);
		expect(await prisma.oauthAccessToken.count()).toBe(0);
		expect(await prisma.oauthRefreshToken.count()).toBe(1);
		await purgeChatClients(days(31));
		expect(await prisma.chatCall.count()).toBe(0);
		expect(await prisma.oauthRefreshToken.count()).toBe(0);
	});
});
