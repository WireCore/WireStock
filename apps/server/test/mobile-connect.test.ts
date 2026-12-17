import { createHash } from 'node:crypto';
import {
	afterAll,
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from 'vitest';
import prisma from '../src/database.js';
import { env } from '../src/lib/env.js';
import { buildServer } from '../src/server.js';
import { resetDb } from './helpers/db.js';
import {
	CHALLENGE,
	codeOf,
	connectApp,
	exchangeCode,
	requestCode,
} from './helpers/auth.js';
import { signUpAndSignIn } from './helpers/session.js';

const app = buildServer();

function me(headers: Record<string, string> = {}) {
	return app.inject({
		method: 'POST',
		url: '/graphql',
		headers,
		payload: { query: '{ me { id } }' },
	});
}

const meId = async (headers?: Record<string, string>) =>
	(await me(headers)).json<{ data: { me: { id: string } | null } | null }>()
		.data?.me?.id;

type SessionRow = {
	id: string;
	kind: string;
	label: string | null;
	current: boolean;
};

async function sessions(headers: Record<string, string>) {
	const res = await app.inject({
		method: 'GET',
		url: '/api/v1/sessions',
		headers,
	});
	expect(res.statusCode).toBe(200);
	return res.json<SessionRow[]>();
}

describe('connect the app', () => {
	beforeEach(resetDb);
	afterEach(() => {
		vi.useRealTimers();
		env.ALLOW_EXPO_REDIRECT = false;
		env.RATE_LIMITS = false;
	});
	afterAll(() => app.close());

	it('code exchange with the right verifier returns a working bearer token', async () => {
		const { cookie, userId } = await signUpAndSignIn(app, {
			email: 'a@x.com',
		});
		const issued = await requestCode(app, cookie, { state: 'a b&c' });
		expect(issued.statusCode).toBe(200);
		const { redirectTo } = issued.json<{ redirectTo: string }>();
		const url = new URL(redirectTo);
		expect(`${url.protocol}//${url.host}${url.pathname}`).toBe(
			'wirestock://connect'
		);
		expect(url.searchParams.get('state')).toBe('a b&c');
		const code = codeOf(issued);
		// Only the hash of the code is stored.
		const row = await prisma.mobileConnectCode.findFirstOrThrow();
		expect(Buffer.from(row.codeHash)).toEqual(
			createHash('sha256').update(code).digest()
		);
		expect(row.challenge).toBe(CHALLENGE);

		const res = await exchangeCode(app, code);
		expect(res.statusCode).toBe(200);
		const { token } = res.json<{ token: string }>();
		const bearer = { authorization: `Bearer ${token}` };
		expect(await meId(bearer)).toBe(userId);
		expect(await prisma.mobileConnectCode.count()).toBe(0);

		const list = await sessions(bearer);
		const appSession = list.find((s) => s.kind === 'mobile');
		expect(appSession).toMatchObject({
			label: 'Test phone',
			current: true,
		});
		expect(list.find((s) => s.kind === 'web')?.current).toBe(false);
	});

	it('second use, wrong verifier, expired code and foreign redirect are refused', async () => {
		const { cookie } = await signUpAndSignIn(app, { email: 'a@x.com' });
		const refused = { code: 'VALIDATION', reason: 'CODE' };

		// Second use, also when both arrive at once.
		const code = codeOf(await requestCode(app, cookie));
		const both = await Promise.all([
			exchangeCode(app, code),
			exchangeCode(app, code),
		]);
		expect(both.map((r) => r.statusCode).sort()).toEqual([200, 400]);
		const again = await exchangeCode(app, code);
		expect(again.statusCode).toBe(400);
		expect(again.json()).toEqual(refused);

		// A wrong verifier burns the code.
		const wrong = codeOf(await requestCode(app, cookie));
		expect((await exchangeCode(app, wrong, 'w'.repeat(43))).json()).toEqual(
			refused
		);
		expect((await exchangeCode(app, wrong)).statusCode).toBe(400);

		// Expired after 60 s.
		vi.useFakeTimers({ toFake: ['Date'] });
		const old = codeOf(await requestCode(app, cookie));
		vi.setSystemTime(Date.now() + 61_000);
		expect((await exchangeCode(app, old)).json()).toEqual(refused);
		vi.useRealTimers();

		// Unknown and malformed codes.
		expect((await exchangeCode(app, 'x'.repeat(43))).json()).toEqual(
			refused
		);
		expect((await exchangeCode(app, '')).statusCode).toBe(400);

		for (const redirect of [
			'https://evil.example/connect',
			'wirestock://connect?x=1',
			'wirestock://other',
			'exp://192.168.1.2:8095/--/connect',
		]) {
			const res = await requestCode(app, cookie, { redirect });
			expect(res.statusCode).toBe(400);
			expect(res.json()).toEqual({
				code: 'VALIDATION',
				reason: 'REDIRECT',
			});
		}
		for (const payload of [
			{ challenge: 'short' },
			{ challenge: `${CHALLENGE.slice(0, 42)}=` },
			{ state: 's'.repeat(129) },
			{ state: '' },
		]) {
			const res = await requestCode(app, cookie, payload);
			expect(res.statusCode).toBe(400);
			expect(res.json().code).toBe('VALIDATION');
		}
		expect(
			await prisma.session.count({ where: { clientKind: 'mobile' } })
		).toBe(1);
	});

	it('codes need a signed-in web app on its own origin', async () => {
		const { cookie } = await signUpAndSignIn(app, { email: 'a@x.com' });
		const anonymous = await app.inject({
			method: 'POST',
			url: '/api/v1/mobile/codes',
			payload: {
				challenge: CHALLENGE,
				state: 's',
				redirect: 'wirestock://connect',
			},
		});
		expect(anonymous.statusCode).toBe(401);
		const foreign = await app.inject({
			method: 'POST',
			url: '/api/v1/mobile/codes',
			headers: { cookie, origin: 'https://evil.example' },
			payload: {
				challenge: CHALLENGE,
				state: 's',
				redirect: 'wirestock://connect',
			},
		});
		expect(foreign.statusCode).toBe(403);
		// An app session cannot mint further app sessions.
		const fromApp = await app.inject({
			method: 'POST',
			url: '/api/v1/mobile/codes',
			headers: await connectApp(app, cookie),
			payload: {
				challenge: CHALLENGE,
				state: 's',
				redirect: 'wirestock://connect',
			},
		});
		expect(fromApp.statusCode).toBe(403);
	});

	it('exp redirect only with ALLOW_EXPO_REDIRECT', async () => {
		const { cookie } = await signUpAndSignIn(app, { email: 'a@x.com' });
		const redirect = 'exp://192.168.1.2:8095/--/connect';
		expect((await requestCode(app, cookie, { redirect })).statusCode).toBe(
			400
		);
		env.ALLOW_EXPO_REDIRECT = true;
		const res = await requestCode(app, cookie, { redirect });
		expect(res.statusCode).toBe(200);
		expect(res.json<{ redirectTo: string }>().redirectTo).toMatch(
			/^exp:\/\/192\.168\.1\.2:8095\/--\/connect\?code=[\w-]{43}&state=s1$/
		);
		expect(
			(
				await requestCode(app, cookie, {
					redirect: 'exp://evil.example/--/other',
				})
			).statusCode
		).toBe(400);
	});

	it('the eleventh app session revokes the oldest', async () => {
		const { cookie, userId } = await signUpAndSignIn(app, {
			email: 'a@x.com',
		});
		vi.useFakeTimers({ toFake: ['Date'] });
		const tokens: { authorization: string }[] = [];
		for (let i = 0; i < 11; i++) {
			vi.setSystemTime(Date.now() + 1000);
			tokens.push(await connectApp(app, cookie));
		}
		vi.useRealTimers();
		expect(
			await prisma.session.count({
				where: { userId, clientKind: 'mobile' },
			})
		).toBe(10);
		expect(await meId(tokens[0])).toBeUndefined();
		expect(await meId(tokens[1])).toBe(userId);
		expect(await meId(tokens[10])).toBe(userId);
		// The web session is no app session and stays.
		expect(await meId({ cookie, origin: env.PUBLIC_URL })).toBe(userId);
	});

	it("a user cannot revoke another user's session", async () => {
		const alice = await signUpAndSignIn(app, { email: 'a@x.com' });
		const bob = await signUpAndSignIn(app, { email: 'b@x.com' });
		const bobApp = await connectApp(app, bob.cookie);
		const bobSession = (await sessions(bobApp)).find(
			(s) => s.kind === 'mobile'
		);
		if (!bobSession) throw new Error('no app session');

		// Alice does not see Bob's sessions and cannot end them.
		const aliceList = await sessions({ cookie: alice.cookie });
		expect(aliceList.map((s) => s.id)).not.toContain(bobSession.id);
		const foreign = await app.inject({
			method: 'DELETE',
			url: `/api/v1/sessions/${bobSession.id}`,
			headers: { cookie: alice.cookie, origin: env.PUBLIC_URL },
		});
		expect(foreign.statusCode).toBe(404);
		expect(foreign.json()).toEqual({ code: 'NOT_FOUND' });
		expect(await meId(bobApp)).toBe(bob.userId);

		// Bob ends it from the web app.
		const own = await app.inject({
			method: 'DELETE',
			url: `/api/v1/sessions/${bobSession.id}`,
			headers: { cookie: bob.cookie, origin: env.PUBLIC_URL },
		});
		expect(own.statusCode).toBe(204);
		expect(await meId(bobApp)).toBeUndefined();
		expect(await meId({ cookie: bob.cookie, origin: env.PUBLIC_URL })).toBe(
			bob.userId
		);
	});

	it('the token exchange is rate limited per address', async () => {
		const server = buildServer();
		env.RATE_LIMITS = true;
		const attempt = () =>
			server.inject({
				method: 'POST',
				url: '/api/v1/mobile/token',
				remoteAddress: '198.51.100.7',
				payload: { code: 'x'.repeat(43), verifier: 'v'.repeat(43) },
			});
		for (let i = 0; i < 10; i++) {
			expect((await attempt()).statusCode).toBe(400);
		}
		const limited = await attempt();
		expect(limited.statusCode).toBe(429);
		expect(limited.json()).toEqual({ code: 'RATE_LIMIT' });
		await server.close();
	});
});
