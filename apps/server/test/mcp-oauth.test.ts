import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from 'vitest';

vi.mock('@better-auth/cimd/node', () => import('./helpers/mcp.js'));

import prisma from '../src/database.js';
import { env } from '../src/lib/env.js';
import { buildServer } from '../src/server.js';
import {
	endChatClients,
	purgeChatClients,
} from '../src/services/ChatClientService.js';
import { connectApp } from './helpers/auth.js';
import {
	authorize,
	CALLBACK,
	CLAUDE,
	CLAUDE_CODE,
	codeFor,
	connectChat,
	decide,
	exchange,
	fetched,
	form,
	pkce,
	refresh,
	resetMcp,
	RESOURCE,
	rpc,
	target,
	type Tokens,
} from './helpers/mcp.js';
import { signUpAndSignIn } from './helpers/session.js';

const app = buildServer();
let cookie: string;
let userId: string;

beforeAll(() => app.ready());
afterAll(() => app.close());
beforeEach(async () => {
	await resetMcp();
	({ cookie, userId } = await signUpAndSignIn(app, {
		email: 'jana@example.com',
		admin: true,
	}));
});

describe('discovery', () => {
	it('an unauthenticated call names the metadata and the scope', async () => {
		const res = await rpc(app, undefined);
		expect(res.statusCode).toBe(401);
		expect(res.headers['www-authenticate']).toBe(
			`Bearer resource_metadata="${env.PUBLIC_URL}/.well-known/oauth-protected-resource/mcp", scope="stock:read stock:write"`
		);
	});

	it('serves both metadata documents with this instance as issuer', async () => {
		for (const path of ['', '/mcp']) {
			const res = await app.inject({
				url: `/.well-known/oauth-protected-resource${path}`,
				headers: {
					host: 'evil.example',
					'x-forwarded-host': 'evil.example',
				},
			});
			expect(res.statusCode).toBe(200);
			expect(res.json()).toMatchObject({
				resource: RESOURCE,
				authorization_servers: [`${env.PUBLIC_URL}/api/auth`],
				scopes_supported: ['stock:read', 'stock:write'],
				bearer_methods_supported: ['header'],
			});
			expect(res.body).not.toContain('evil.example');
		}
		const res = await app.inject(
			'/.well-known/oauth-authorization-server/api/auth'
		);
		const metadata = res.json<Record<string, unknown>>();
		expect(metadata).toMatchObject({
			issuer: `${env.PUBLIC_URL}/api/auth`,
			authorization_endpoint: `${env.PUBLIC_URL}/api/auth/oauth2/authorize`,
			token_endpoint: `${env.PUBLIC_URL}/api/auth/oauth2/token`,
			revocation_endpoint: `${env.PUBLIC_URL}/api/auth/oauth2/revoke`,
			response_types_supported: ['code'],
			grant_types_supported: ['authorization_code', 'refresh_token'],
			code_challenge_methods_supported: ['S256'],
			token_endpoint_auth_methods_supported: ['none'],
			client_id_metadata_document_supported: true,
			scopes_supported: ['stock:read', 'stock:write', 'offline_access'],
		});
		// Nothing is advertised that is answered with 404.
		expect(metadata).not.toHaveProperty('registration_endpoint');
		expect(metadata).not.toHaveProperty('introspection_endpoint');
		expect(metadata).not.toHaveProperty('jwks_uri');
		expect(JSON.stringify(metadata)).not.toContain('dpop');
	});

	it('answers only the endpoints the flow needs', async () => {
		for (const path of [
			'oauth2/register',
			'oauth2/create-client',
			'oauth2/introspect',
			'oauth2/userinfo',
			'oauth2/update-consent',
			'oauth2/delete-consent',
			'oauth2/continue',
			'oauth2/authorize',
			'oauth2/%72egister',
			'admin/oauth2/create-client',
			'admin/oauth2/create-resource',
		]) {
			const res = await app.inject({
				method: 'POST',
				url: `/api/auth/${path}`,
				headers: { cookie, origin: env.PUBLIC_URL },
				payload: { redirect_uris: ['https://evil.example/cb'] },
			});
			expect([path, res.statusCode]).toEqual([path, 404]);
		}
		for (const path of [
			'oauth2/get-clients',
			'oauth2/get-consents',
			'oauth2/end-session',
			// The filtered document stands at the root.
			'.well-known/oauth-authorization-server',
			'.well-known/openid-configuration',
		]) {
			const res = await app.inject({
				url: `/api/auth/${path}`,
				headers: { cookie },
			});
			expect([path, res.statusCode]).toEqual([path, 404]);
		}
		expect(await prisma.oauthClient.count()).toBe(0);
	});
});

describe('authorize', () => {
	it('sends an anonymous caller to the page and fetches nothing', async () => {
		const page = target(await authorize(app, undefined, pkce().challenge));
		expect(page.origin).toBe(env.PUBLIC_URL);
		expect(page.pathname).toBe('/connect-chat');
		const original = Buffer.from(
			page.searchParams.get('request') ?? '',
			'base64url'
		).toString();
		expect(new URLSearchParams(original).get('client_id')).toBe(CLAUDE);
		expect(fetched).toEqual([]);
		expect(await prisma.oauthClient.count()).toBe(0);
	});

	it('refuses a redirect the client did not register, without going there', async () => {
		const { challenge } = pkce();
		for (const redirect_uri of [
			'https://evil.example/callback',
			`${CALLBACK}/x`,
			`${CALLBACK}?next=https://evil.example`,
			'https://claude.ai.evil.example/api/mcp/auth_callback',
			'http://claude.ai/api/mcp/auth_callback',
			'http://localhost:4000/callback',
			'javascript:alert(1)',
			undefined,
		]) {
			const res = await authorize(app, cookie, challenge, {
				redirect_uri,
			});
			expect(res.statusCode).toBe(302);
			const page = target(res);
			expect(page.origin).toBe(env.PUBLIC_URL);
			expect(page.pathname).toBe('/connect-chat');
			expect(page.searchParams.get('error')).toBeTruthy();
			expect(page.searchParams.has('sig')).toBe(false);
		}
	});

	it('refuses a client whose document sends people to another host', async () => {
		const page = target(
			await authorize(app, cookie, pkce().challenge, {
				client_id: 'https://evil.example/client.json',
				redirect_uri: 'https://elsewhere.example/callback',
			})
		);
		expect(page.origin).toBe(env.PUBLIC_URL);
		expect(page.searchParams.get('error')).toBe('invalid_client');
		expect(await prisma.oauthClient.count()).toBe(0);
	});

	it('fetches and stores nothing for a stranger at the token endpoint', async () => {
		for (const [path, fields] of [
			['token', { grant_type: 'authorization_code', code: 'x' }],
			['token', { grant_type: 'refresh_token', refresh_token: 'x' }],
			['revoke', { token: 'x' }],
		] as const) {
			for (const client of ['', CLAUDE]) {
				const res = await form(app, path, {
					...fields,
					client_id: client,
				});
				expect(res.statusCode).toBe(401);
				expect(res.json()).toMatchObject({ error: 'invalid_client' });
			}
		}
		expect(fetched).toEqual([]);
		expect(await prisma.oauthClient.count()).toBe(0);
	});

	it('refuses an unknown client and one that is no URL', async () => {
		for (const client_id of [
			'https://unknown.example/client.json',
			'http://claude.ai/oauth/mcp-oauth-client-metadata',
			'made-up',
			`https://claude.ai/${'x'.repeat(300)}`,
			undefined,
		]) {
			const page = target(
				await authorize(app, cookie, pkce().challenge, { client_id })
			);
			expect(page.origin).toBe(env.PUBLIC_URL);
			expect(page.pathname).toBe('/connect-chat');
			expect(page.searchParams.get('error')).toBeTruthy();
		}
		expect(await prisma.oauthClient.count()).toBe(0);
	});

	it('refuses another audience, more rights and a missing PKCE on its own page', async () => {
		// Allowed before or not: nobody is sent on without an answer.
		for (const known of [false, true]) {
			if (known) await connectChat(app, cookie);
			const { challenge } = pkce();
			for (const [over, error] of [
				[{ resource: 'https://other.example/mcp' }, 'invalid_target'],
				[{ scope: 'stock:read stock:delete' }, 'invalid_scope'],
				[{ scope: 'openid' }, 'invalid_scope'],
				[{ code_challenge: undefined }, 'invalid_request'],
				[{ code_challenge_method: 'plain' }, 'invalid_request'],
				[{ response_type: 'token' }, 'invalid_request'],
			] as const) {
				const page = target(
					await authorize(app, cookie, challenge, over)
				);
				expect(page.origin + page.pathname).toBe(
					`${env.PUBLIC_URL}/connect-chat`
				);
				expect([...page.searchParams]).toEqual([['error', error]]);
			}
		}
	});

	it('one account cannot make it fetch without end', async () => {
		env.RATE_LIMITS = true;
		try {
			const ask = async (i: number, who = cookie) =>
				target(
					await authorize(app, who, pkce().challenge, {
						client_id: `https://many.example/${i}.json`,
					})
				).searchParams.get('error');
			for (let i = 0; i < 10; i++) await ask(i);
			expect(fetched).toHaveLength(10);
			expect(await ask(10)).toBe('temporarily_unavailable');
			expect(fetched).toHaveLength(10);
			const max = await signUpAndSignIn(app, {
				email: 'max@example.com',
			});
			expect(await ask(11, max.cookie)).toBe('invalid_client');
		} finally {
			env.RATE_LIMITS = false;
		}
	});

	it('always asks, also a client allowed before', async () => {
		await connectChat(app, cookie);
		for (const over of [
			{},
			{ prompt: 'none' },
			{ prompt: 'login' },
			{ max_age: '1' },
			{ scope: 'stock:read' },
		]) {
			const page = target(
				await authorize(app, cookie, pkce().challenge, over)
			);
			expect(page.origin).toBe(env.PUBLIC_URL);
			expect(page.pathname).toBe('/connect-chat');
			expect(page.searchParams.has('sig')).toBe(true);
		}
	});

	it('an app session cannot allow a client', async () => {
		const mobile = await connectApp(app, cookie);
		const res = await app.inject({
			url: `/api/auth/oauth2/authorize?client_id=${encodeURIComponent(CLAUDE)}`,
			headers: mobile,
		});
		expect(target(res).searchParams.has('request')).toBe(true);
		const page = target(await authorize(app, cookie, pkce().challenge));
		const consent = await app.inject({
			method: 'POST',
			url: '/api/auth/oauth2/consent',
			headers: { ...mobile, origin: env.PUBLIC_URL },
			payload: { accept: true, oauth_query: page.search.slice(1) },
		});
		expect(consent.statusCode).toBe(401);
		expect(await prisma.oauthConsent.count()).toBe(0);
	});

	it('without the second factor the instance demands nobody can allow', async () => {
		const page = target(await authorize(app, cookie, pkce().challenge));
		await prisma.instanceSetting.create({
			data: { key: 'require2fa', value: true },
		});
		const again = await authorize(app, cookie, pkce().challenge);
		expect(target(again).searchParams.has('request')).toBe(true);
		const res = await decide(app, cookie, page.search.slice(1));
		expect(res.statusCode).toBe(403);
		expect(res.json()).toEqual({ code: 'A-2FA' });
	});
});

describe('consent', () => {
	it('refusing gives the client access_denied and leaves nothing', async () => {
		const page = target(await authorize(app, cookie, pkce().challenge));
		const res = await decide(app, cookie, page.search.slice(1), false);
		const back = new URL(res.json<{ url: string }>().url);
		expect(back.origin + back.pathname).toBe(CALLBACK);
		expect(back.searchParams.get('error')).toBe('access_denied');
		expect(await prisma.oauthConsent.count()).toBe(0);
	});

	it('a changed request is refused', async () => {
		const page = target(await authorize(app, cookie, pkce().challenge));
		page.searchParams.set('redirect_uri', 'https://evil.example/cb');
		const res = await decide(app, cookie, page.search.slice(1));
		expect(res.statusCode).toBeGreaterThanOrEqual(400);
		expect(await prisma.oauthConsent.count()).toBe(0);
	});

	it('is refused from another origin', async () => {
		const page = target(await authorize(app, cookie, pkce().challenge));
		for (const headers of [
			{ cookie, origin: 'https://evil.example' },
			{ cookie },
		]) {
			const res = await app.inject({
				method: 'POST',
				url: '/api/auth/oauth2/consent',
				headers,
				payload: { accept: true, oauth_query: page.search.slice(1) },
			});
			expect(res.statusCode).toBe(403);
		}
		expect(await prisma.oauthConsent.count()).toBe(0);
	});
});

describe('token', () => {
	it('stores hashes, never the tokens or the code', async () => {
		const { verifier, challenge } = pkce();
		const code = await codeFor(app, cookie, challenge);
		expect(
			JSON.stringify(await prisma.verification.findMany())
		).not.toContain(code);
		const tokens = (await exchange(app, code, verifier)).json<{
			access_token: string;
			refresh_token: string;
			expires_in: number;
		}>();
		expect(tokens.expires_in).toBe(900);
		const rows = JSON.stringify([
			await prisma.oauthAccessToken.findMany(),
			await prisma.oauthRefreshToken.findMany(),
		]);
		expect(rows).not.toContain(tokens.access_token);
		expect(rows).not.toContain(tokens.refresh_token);
		expect((await rpc(app, tokens.access_token)).statusCode).toBe(200);
	});

	it('refuses a wrong verifier, redirect, client or audience', async () => {
		for (const over of [
			{ code_verifier: pkce().verifier },
			{ redirect_uri: 'https://claude.ai/other' },
			{ client_id: CLAUDE_CODE },
			{ resource: 'https://other.example/mcp' },
		] as Record<string, string>[]) {
			const { verifier, challenge } = pkce();
			const code = await codeFor(app, cookie, challenge);
			const res = await exchange(app, code, verifier, over);
			expect(res.statusCode).toBeGreaterThanOrEqual(400);
			expect(res.statusCode).toBeLessThan(500);
			expect(res.body).not.toContain('access_token');
		}
		expect(await prisma.oauthAccessToken.count()).toBe(0);
	});

	it('a replayed code is refused and ends what it gave', async () => {
		const { verifier, challenge } = pkce();
		const code = await codeFor(app, cookie, challenge);
		const first = (await exchange(app, code, verifier)).json<{
			access_token: string;
			refresh_token: string;
		}>();
		expect((await rpc(app, first.access_token)).statusCode).toBe(200);
		const again = await exchange(app, code, verifier);
		expect(again.statusCode).toBe(400);
		expect(again.json()).toMatchObject({ error: 'invalid_grant' });
		expect((await rpc(app, first.access_token)).statusCode).toBe(401);
		expect((await refresh(app, first.refresh_token)).statusCode).toBe(400);
	});

	/// As if the 30 seconds were over.
	const afterReuse = () =>
		prisma.oauthRefreshToken.updateMany({
			where: { rotatedAt: { not: null } },
			data: { rotationReplayExpiresAt: new Date(Date.now() - 1000) },
		});

	it('refreshing rotates; a refresh token used again later ends all of them', async () => {
		const first = await connectChat(app, cookie);
		const second = (await refresh(app, first.refresh_token)).json<Tokens>();
		expect(second.refresh_token).not.toBe(first.refresh_token);
		expect((await rpc(app, second.access_token)).statusCode).toBe(200);
		await afterReuse();
		const replay = await refresh(app, first.refresh_token);
		expect(replay.statusCode).toBe(400);
		expect(replay.json()).toMatchObject({ error: 'invalid_grant' });
		expect((await rpc(app, second.access_token)).statusCode).toBe(401);
		const res = await refresh(app, second.refresh_token);
		expect(res.json()).toMatchObject({ error: 'invalid_grant' });
	});

	it('a refresh repeated within 30 seconds gets the same answer', async () => {
		const first = await connectChat(app, cookie);
		const second = (await refresh(app, first.refresh_token)).json<Tokens>();
		const again = await refresh(app, first.refresh_token);
		expect(again.statusCode).toBe(200);
		expect(again.json()).toMatchObject({
			access_token: second.access_token,
			refresh_token: second.refresh_token,
		});
		expect((await rpc(app, second.access_token)).statusCode).toBe(200);
		// The kept answer is not readable in the database, and goes.
		const row = await prisma.oauthRefreshToken.findFirstOrThrow({
			where: { rotatedAt: { not: null } },
		});
		expect(row.rotationReplayResponse).toBeTruthy();
		expect(row.rotationReplayResponse).not.toContain(second.refresh_token);
		await afterReuse();
		await purgeChatClients(new Date());
		expect(
			await prisma.oauthRefreshToken.count({
				where: { rotationReplayResponse: { not: null } },
			})
		).toBe(0);
		await refresh(app, first.refresh_token);
		expect((await rpc(app, second.access_token)).statusCode).toBe(401);
	});

	it('parallel refreshes all get the same answer', async () => {
		let { refresh_token } = await connectChat(app, cookie);
		for (let round = 0; round < 4; round++) {
			const answers = await Promise.all(
				Array.from({ length: 5 }, () => refresh(app, refresh_token))
			);
			expect(answers.map((a) => a.statusCode)).toEqual(
				Array(5).fill(200)
			);
			const tokens = answers.map((a) => a.json<Tokens>());
			expect(new Set(tokens.map((t) => t.refresh_token)).size).toBe(1);
			refresh_token = tokens[0]!.refresh_token;
			expect((await rpc(app, tokens[0]!.access_token)).statusCode).toBe(
				200
			);
		}
	});

	it('a refresh while the client is being ended is refused, not broken', async () => {
		for (let round = 0; round < 6; round++) {
			const { refresh_token } = await connectChat(app, cookie);
			const [res] = await Promise.all([
				refresh(app, refresh_token),
				endChatClients(prisma, [userId]),
			]);
			expect([200, 400]).toContain(res.statusCode);
			if (res.statusCode === 200) {
				const { access_token } = res.json<Tokens>();
				expect((await rpc(app, access_token)).statusCode).toBe(401);
			}
		}
	});

	it('refreshing cannot widen the rights or change the audience', async () => {
		const { refresh_token } = await connectChat(app, cookie, {
			scope: 'stock:read offline_access',
		});
		for (const over of [
			{ scope: 'stock:read stock:write' },
			{ resource: 'https://other.example/mcp' },
			{ client_id: CLAUDE_CODE },
		] as Record<string, string>[]) {
			const res = await refresh(app, refresh_token, over);
			expect(res.statusCode).toBeGreaterThanOrEqual(400);
			expect(res.body).not.toContain('access_token');
		}
	});

	it('the client can end its access itself', async () => {
		const tokens = await connectChat(app, cookie);
		const res = await form(app, 'revoke', {
			token: tokens.refresh_token,
			token_type_hint: 'refresh_token',
			client_id: CLAUDE,
		});
		expect(res.statusCode).toBe(200);
		expect((await refresh(app, tokens.refresh_token)).statusCode).toBe(400);
		expect((await rpc(app, tokens.access_token)).statusCode).toBe(401);
	});

	it('takes forms only, and small ones', async () => {
		const json = await app.inject({
			method: 'POST',
			url: '/api/auth/oauth2/token',
			payload: { grant_type: 'client_credentials' },
		});
		expect(json.statusCode).toBeGreaterThanOrEqual(400);
		const big = await form(app, 'token', { code: 'x'.repeat(20_000) });
		expect(big.statusCode).toBe(413);
		await authorize(app, cookie, pkce().challenge);
		const other = await form(app, 'token', {
			grant_type: 'client_credentials',
			client_id: CLAUDE,
		});
		expect(other.statusCode).toBe(400);
	});
});

describe('/mcp accepts only its own tokens', () => {
	it('refuses unknown, expired, revoked and foreign ones', async () => {
		const { access_token } = await connectChat(app, cookie);
		const row = await prisma.oauthAccessToken.findFirstOrThrow();
		const { token: session } = await signUpAndSignIn(app, {
			email: 'max@example.com',
		});
		for (const token of ['x', 'x'.repeat(5000), row.token, session]) {
			const res = await rpc(app, token);
			expect(res.statusCode).toBe(401);
			expect(res.headers['www-authenticate']).toContain(
				'error="invalid_token"'
			);
		}
		for (const data of [
			{ expiresAt: new Date(Date.now() - 1000) },
			{ revoked: new Date() },
			{ resources: JSON.stringify(['https://other.example/mcp']) },
			{ resources: null },
			{ userId: null },
		]) {
			await prisma.oauthAccessToken.update({
				where: { id: row.id },
				data,
			});
			const res = await rpc(app, access_token);
			expect([data, res.statusCode]).toEqual([data, 401]);
			await prisma.oauthAccessToken.update({
				where: { id: row.id },
				data: {
					expiresAt: row.expiresAt,
					revoked: null,
					resources: row.resources,
					userId,
				},
			});
		}
		expect((await rpc(app, access_token)).statusCode).toBe(200);
	});

	it('a token without the right gets insufficient_scope', async () => {
		const { access_token } = await connectChat(app, cookie, {
			scope: 'offline_access',
		});
		const res = await rpc(app, access_token);
		expect(res.statusCode).toBe(403);
		expect(res.headers['www-authenticate']).toBe(
			`Bearer resource_metadata="${env.PUBLIC_URL}/.well-known/oauth-protected-resource/mcp", scope="stock:read stock:write", error="insufficient_scope"`
		);
	});

	it('ignores the session cookie and tokens in the address', async () => {
		const { access_token } = await connectChat(app, cookie);
		const res = await rpc(
			app,
			undefined,
			'tools/list',
			{},
			{
				cookie,
				origin: env.PUBLIC_URL,
			}
		);
		expect(res.statusCode).toBe(401);
		const query = await app.inject({
			method: 'POST',
			url: `/mcp?access_token=${access_token}`,
			payload: {},
		});
		expect(query.statusCode).toBe(401);
	});

	it('an MCP token opens nothing else', async () => {
		const { access_token } = await connectChat(app, cookie);
		const headers = { authorization: `Bearer ${access_token}` };
		const me = await app.inject({
			method: 'POST',
			url: '/graphql',
			headers,
			payload: { query: '{ me { id } }' },
		});
		expect(me.body).toContain('A-AUTH');
		const sessions = await app.inject({ url: '/api/v1/sessions', headers });
		expect(sessions.statusCode).toBe(401);
	});
});
