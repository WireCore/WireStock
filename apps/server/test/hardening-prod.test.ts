import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import prisma from '../src/database.js';
import { env } from '../src/lib/env.js';
import { buildServer } from '../src/server.js';
import { inImageSlot } from '../src/services/FileService.js';
import { resetDb } from './helpers/db.js';
import { PASSWORD } from './helpers/auth.js';
import { rawPost } from './helpers/http.js';
import { signUpAndSignIn } from './helpers/session.js';

const app = buildServer();
const EVIL = 'https://evil.example';
const ME = '{ me { id } }';

function gql(headers: Record<string, string>, query = ME) {
	return app.inject({
		method: 'POST',
		url: '/graphql',
		headers,
		payload: { query },
	});
}

// The servers a test builds besides `app`; closed at the end.
const extraServers: ReturnType<typeof buildServer>[] = [];
function extraServer() {
	const server = buildServer();
	extraServers.push(server);
	return server;
}

/// A server built as in production (GraphiQL, introspection, headers).
function productionServer() {
	const previous = process.env.NODE_ENV;
	process.env.NODE_ENV = 'production';
	try {
		return extraServer();
	} finally {
		process.env.NODE_ENV = previous;
	}
}

describe('hardening for production', () => {
	beforeEach(resetDb);
	afterEach(() => {
		env.RATE_LIMITS = false;
		env.TRUST_PROXY = false;
	});
	afterAll(() => Promise.all([app, ...extraServers].map((s) => s.close())));

	it('encoded path to files is refused cross-origin', async () => {
		const { cookie } = await signUpAndSignIn(app, { email: 'a@x.com' });
		const res = await app.inject({
			method: 'POST',
			url: '/api/v%31/files?spaceId=x',
			headers: { cookie, origin: EVIL },
		});
		expect(res.statusCode).toBe(403);
		expect(res.json()).toEqual({ code: 'A-FORBIDDEN', reason: 'ORIGIN' });
	});

	it('encoded path to graphql is refused cross-origin', async () => {
		const { cookie } = await signUpAndSignIn(app, { email: 'a@x.com' });
		const res = await app.inject({
			method: 'POST',
			url: '/%67raphql',
			headers: { cookie, origin: EVIL },
			payload: { query: ME },
		});
		expect(res.statusCode).toBe(403);
		expect(res.json()).toEqual({ code: 'A-FORBIDDEN', reason: 'ORIGIN' });
	});

	it('cookie plus bearer from another origin is refused', async () => {
		const { cookie, token } = await signUpAndSignIn(app, {
			email: 'a@x.com',
		});
		for (const authorization of [`Bearer ${token}`, 'Bearer invalid']) {
			const res = await gql({ cookie, authorization, origin: EVIL });
			expect(res.statusCode).toBe(403);
			expect(res.json()).toEqual({
				code: 'A-FORBIDDEN',
				reason: 'ORIGIN',
			});
		}
	});

	it('sign-up with an invalid locale is refused', async () => {
		for (const locale of ['fr', 'a-very-long-locale']) {
			const res = await app.inject({
				method: 'POST',
				url: '/api/auth/sign-up/email',
				headers: { origin: env.PUBLIC_URL },
				payload: {
					email: 'a@x.com',
					password: PASSWORD,
					name: 'A',
					locale,
				},
			});
			expect(res.statusCode).toBe(400);
			expect(res.json<{ code: string }>().code).toBe('VALIDATION');
		}
		expect(await prisma.user.count()).toBe(0);
	});

	it('cross-origin cookie POST to graphql is refused', async () => {
		const { cookie } = await signUpAndSignIn(app, { email: 'a@x.com' });
		const attempts: Record<string, string>[] = [
			{ cookie, origin: EVIL },
			{ cookie, referer: `${EVIL}/page` },
			{ cookie },
		];
		for (const headers of attempts) {
			const res = await gql(headers);
			expect(res.statusCode).toBe(403);
			expect(res.json()).toEqual({
				code: 'A-FORBIDDEN',
				reason: 'ORIGIN',
			});
		}
	});

	it('cross-origin cookie POST to the REST api is refused', async () => {
		const { cookie } = await signUpAndSignIn(app, { email: 'a@x.com' });
		const res = await app.inject({
			method: 'POST',
			url: '/api/v1/files?spaceId=x',
			headers: { cookie, origin: EVIL },
		});
		expect(res.statusCode).toBe(403);
		expect(res.json()).toEqual({ code: 'A-FORBIDDEN', reason: 'ORIGIN' });
	});

	it('cross-origin cookie POST to better-auth is refused', async () => {
		const { cookie, userId } = await signUpAndSignIn(app, {
			email: 'a@x.com',
		});
		const res = await app.inject({
			method: 'POST',
			url: '/api/auth/update-user',
			headers: { cookie, origin: EVIL },
			payload: { name: 'Mallory' },
		});
		expect(res.statusCode).toBe(403);
		const user = await prisma.user.findUniqueOrThrow({
			where: { id: userId },
		});
		expect(user.name).toBe('a@x.com');
	});

	it('same-origin cookie POST works', async () => {
		const { cookie, userId } = await signUpAndSignIn(app, {
			email: 'a@x.com',
		});
		const byOrigin = await gql({ cookie, origin: env.PUBLIC_URL });
		expect(byOrigin.json().data.me.id).toBe(userId);
		const byReferer = await gql({
			cookie,
			referer: `${env.PUBLIC_URL}/spaces`,
		});
		expect(byReferer.json().data.me.id).toBe(userId);
	});

	it('bearer POST from any origin works', async () => {
		const { token, userId } = await signUpAndSignIn(app, {
			email: 'a@x.com',
		});
		const res = await gql({
			authorization: `Bearer ${token}`,
			origin: EVIL,
		});
		expect(res.json().data.me.id).toBe(userId);
	});

	it('sign-in is rate limited per IP', async () => {
		env.RATE_LIMITS = true;
		const attempt = (remoteAddress: string) =>
			app.inject({
				method: 'POST',
				url: '/api/auth/sign-in/email',
				remoteAddress,
				headers: { origin: env.PUBLIC_URL },
				payload: { email: 'nobody@x.com', password: 'wrong password' },
			});
		for (let i = 0; i < 10; i++) {
			expect((await attempt('198.51.100.1')).statusCode).toBe(401);
		}
		const limited = await attempt('198.51.100.1');
		expect(limited.statusCode).toBe(429);
		expect(limited.json()).toEqual({ code: 'RATE_LIMIT' });
		expect((await attempt('198.51.100.2')).statusCode).toBe(401);
	});

	it('a percent-encoded sign-in path is rate limited too', async () => {
		env.RATE_LIMITS = true;
		const attempt = () =>
			app.inject({
				method: 'POST',
				url: '/api/auth/sign%2Din/email',
				remoteAddress: '198.51.100.3',
				headers: { origin: env.PUBLIC_URL },
				payload: { email: 'nobody@x.com', password: 'wrong password' },
			});
		for (let i = 0; i < 10; i++) await attempt();
		expect((await attempt()).statusCode).toBe(429);
	});

	it('a sign-in path with dot segments cannot skip the rate limit', async () => {
		env.RATE_LIMITS = true;
		const server = extraServer();
		for (const url of [
			'/api/auth/x/../sign-in/email',
			'/api/auth/x/%2e%2e/sign-in/email',
			'/api/auth/./sign-in/email',
		]) {
			// Refused before better-auth: no unlimited password guesses.
			const status = await rawPost(
				server,
				url,
				{ origin: env.PUBLIC_URL },
				{ email: 'nobody@x.com', password: 'wrong password' }
			);
			expect({ url, status }).toEqual({ url, status: 404 });
		}
	});

	it('lookupCode is rate limited per user', async () => {
		const alice = await signUpAndSignIn(app, { email: 'a@x.com' });
		const space = await prisma.space.create({
			data: {
				ownerUserId: alice.userId,
				name: 'Home',
				mode: 'household',
				modules: [],
			},
		});
		env.RATE_LIMITS = true;
		const lookup = () =>
			gql(
				{ authorization: `Bearer ${alice.token}` },
				`{ lookupCode(spaceId: "${space.id}", code: "123") { existsInCatalog } }`
			);
		for (let i = 0; i < 60; i++) {
			expect((await lookup()).json().errors).toBeUndefined();
		}
		expect((await lookup()).json().errors[0].extensions.code).toBe(
			'RATE_LIMIT'
		);
	});

	it('TRUST_PROXY=1 uses the first forwarded address', async () => {
		await signUpAndSignIn(app, { email: 'a@x.com' });
		const forwarded = { 'x-forwarded-for': '203.0.113.7' };
		const ipOfSignIn = async (server: typeof app) => {
			const res = await server.inject({
				method: 'POST',
				url: '/api/auth/sign-in/email',
				headers: { origin: env.PUBLIC_URL, ...forwarded },
				payload: {
					email: 'a@x.com',
					password: 'correct horse battery staple',
				},
			});
			expect(res.statusCode).toBe(200);
			const session = await prisma.session.findFirstOrThrow({
				where: { token: res.json<{ token: string }>().token },
			});
			return session.ipAddress;
		};
		// Without a trusted proxy the header of the client is ignored.
		expect(await ipOfSignIn(app)).toBe('127.0.0.1');
		env.TRUST_PROXY = 1;
		expect(await ipOfSignIn(extraServer())).toBe('203.0.113.7');
	});

	it('production disables introspection for anonymous requests', async () => {
		const prod = productionServer();
		const { token } = await signUpAndSignIn(prod, { email: 'a@x.com' });
		const introspect = (headers: Record<string, string>) =>
			prod.inject({
				method: 'POST',
				url: '/graphql',
				headers,
				payload: { query: '{ __schema { queryType { name } } }' },
			});
		// Signed in first: mercurius caches the validated query.
		const signedIn = await introspect({ authorization: `Bearer ${token}` });
		expect(signedIn.json().data.__schema.queryType.name).toBe('Query');
		const anonymous = await introspect({});
		expect(anonymous.json().data ?? null).toBeNull();
		expect(anonymous.json().errors[0].extensions.code).toBe('A-AUTH');
		expect((await prod.inject('/graphiql')).statusCode).toBe(404);
	});

	it('CSP header allows wasm-unsafe-eval', async () => {
		const res = await productionServer().inject('/health');
		const csp = res.headers['content-security-policy'];
		expect(csp).toContain("script-src 'self' 'wasm-unsafe-eval'");
		expect(csp).toContain("img-src 'self' blob: data:");
		expect(csp).toContain("connect-src 'self' ws://localhost:8094");
		expect(res.headers['x-content-type-options']).toBe('nosniff');
	});

	it('invalid locale is refused', async () => {
		const { token, userId } = await signUpAndSignIn(app, {
			email: 'a@x.com',
		});
		const update = (locale: string) =>
			app.inject({
				method: 'POST',
				url: '/api/auth/update-user',
				headers: { authorization: `Bearer ${token}` },
				payload: { locale },
			});
		for (const locale of ['fr', 'a-very-long-locale']) {
			const res = await update(locale);
			expect(res.statusCode).toBe(400);
			expect(res.json<{ code: string }>().code).toBe('VALIDATION');
		}
		expect((await update('en')).statusCode).toBe(200);
		const user = await prisma.user.findUniqueOrThrow({
			where: { id: userId },
		});
		expect(user.locale).toBe('en');
	});

	it('unknown api route answers NOT_FOUND', async () => {
		const res = await app.inject('/api/v1/nope');
		expect(res.statusCode).toBe(404);
		expect(res.json()).toEqual({ code: 'NOT_FOUND' });
	});

	it('client errors map to precise codes', async () => {
		const { token } = await signUpAndSignIn(app, {
			email: 'a@x.com',
			admin: true,
		});
		const res = await app.inject({
			method: 'POST',
			url: '/api/v1/admin/invites',
			headers: {
				authorization: `Bearer ${token}`,
				'content-type': 'text/xml',
			},
			payload: '<invite/>',
		});
		expect(res.statusCode).toBe(415);
		expect(res.json()).toEqual({ code: 'VALIDATION' });
	});

	it('runs at most two image jobs at once', async () => {
		let running = 0;
		let most = 0;
		const job = () =>
			inImageSlot(async () => {
				most = Math.max(most, ++running);
				await new Promise((r) => setTimeout(r, 10));
				running--;
			});
		await Promise.all([job(), job(), job(), job(), job()]);
		expect(most).toBe(2);
	});
});
