import {
	createHash,
	generateKeyPairSync,
	type KeyObject,
	randomBytes,
	randomUUID,
	sign,
} from 'node:crypto';
import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from 'vitest';

// `env.ts` reads the environment on import.
vi.hoisted(() => {
	process.env.AUTH_MODE = 'wirecloud';
	process.env.WIRECLOUD_ISSUER = 'https://wirecloud.test/api/auth';
	process.env.WIRECLOUD_CLIENT_ID = 'client-1';
	process.env.WIRECLOUD_CLIENT_SECRET = 'client-secret-1';
	process.env.WIRECLOUD_AUDIENCE = 'https://wirestock.test';
	process.env.WIRECLOUD_TOOL_ISSUER = 'https://wirecloud.test';
	process.env.WIRECLOUD_JWKS_URL =
		'https://wirecloud.test/.well-known/jwks.json';
	process.env.WIRECLOUD_PUBLIC_URL = 'https://wirecloud.test';
});

import prisma from '../src/database.js';
import { env } from '../src/lib/env.js';
import {
	connectSource,
	migrate,
	parseMap,
} from '../src/migration/myventory.js';
import { buildServer } from '../src/server.js';
import { resetDb } from './helpers/db.js';
import { PASSWORD } from './helpers/auth.js';
import { rawPost } from './helpers/http.js';
import { loadFixture, sourceUrl } from './helpers/myventory.js';

const app = buildServer();
const ISSUER = 'https://wirecloud.test/api/auth';
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const b64 = (value: unknown) =>
	Buffer.from(JSON.stringify(value)).toString('base64url');

/// Changes to the next ID token: other claims, another key; `userinfo`
/// overrides what the userinfo endpoint says.
let forge: {
	claims?: Record<string, unknown>;
	key?: KeyObject;
	userinfo?: Record<string, unknown>;
} = {};

/// An EdDSA ID token as WireCloud signs it.
function idToken(claims: Record<string, unknown>): string {
	const now = Math.floor(Date.now() / 1000);
	const body = `${b64({ alg: 'EdDSA', typ: 'JWT', kid: 'k1' })}.${b64({
		iss: ISSUER,
		aud: 'client-1',
		iat: now,
		exp: now + 600,
		...claims,
		...forge.claims,
	})}`;
	return `${body}.${sign(null, Buffer.from(body), forge.key ?? privateKey).toString('base64url')}`;
}

/// What the fake WireCloud answers for the next code: `sub`, `email` and `wc`.
let person: Record<string, unknown> = {};
let challenge = '';
const realFetch = globalThis.fetch;

/// WireCloud's OIDC endpoints; everything else goes to the network.
async function fakeWireCloud(
	input: string | URL | Request,
	init?: RequestInit
): Promise<Response> {
	const request = new Request(input, init);
	const { origin, pathname } = new URL(request.url);
	if (origin !== 'https://wirecloud.test') return realFetch(input, init);
	switch (pathname) {
		case '/api/auth/.well-known/openid-configuration':
			return Response.json({
				issuer: ISSUER,
				authorization_endpoint: `${ISSUER}/oauth2/authorize`,
				token_endpoint: `${ISSUER}/oauth2/token`,
				userinfo_endpoint: `${ISSUER}/oauth2/userinfo`,
				jwks_uri: `${ISSUER}/jwks`,
				token_endpoint_auth_methods_supported: ['client_secret_basic'],
				id_token_signing_alg_values_supported: ['EdDSA'],
				response_types_supported: ['code'],
				subject_types_supported: ['public'],
			});
		case '/api/auth/jwks':
			return Response.json({
				keys: [
					{
						...publicKey.export({ format: 'jwk' }),
						kid: 'k1',
						alg: 'EdDSA',
						use: 'sig',
					},
				],
			});
		case '/api/auth/oauth2/token': {
			const form = new URLSearchParams(await request.text());
			// Confidential client with PKCE (S256).
			const verifier = form.get('code_verifier') ?? '';
			const s256 = createHash('sha256')
				.update(verifier)
				.digest('base64url');
			const basic = Buffer.from('client-1:client-secret-1').toString(
				'base64'
			);
			if (
				request.headers.get('authorization') !== `Basic ${basic}` ||
				s256 !== challenge
			) {
				return Response.json(
					{ error: 'invalid_grant' },
					{ status: 400 }
				);
			}
			return Response.json({
				access_token: 'at-1',
				token_type: 'Bearer',
				expires_in: 600,
				id_token: idToken(person),
			});
		}
		case '/api/auth/oauth2/userinfo':
			return Response.json({
				sub: person.sub,
				email: person.email,
				email_verified: person.email_verified,
				name: person.name,
				wc: person.wc,
				...forge.userinfo,
			});
		default:
			return new Response(null, { status: 404 });
	}
}

beforeAll(() => {
	vi.stubGlobal('fetch', vi.fn(fakeWireCloud));
});
afterAll(async () => {
	vi.unstubAllGlobals();
	await app.close();
});

const contract = (over: Record<string, unknown> = {}) => ({
	ver: 1,
	memberships: [
		{
			company: 'c1',
			name: 'Acme GmbH',
			tool_role: 'admin',
			teams: [{ id: 't1', name: 'Support' }],
		},
	],
	private_access: false,
	acr: 'pwd',
	amr: ['pwd'],
	...over,
});

/// The whole browser round trip: start at WireStock, come back with a code.
async function signInThroughWireCloud(claims: Record<string, unknown>) {
	person = {
		sub: 'acc-1',
		email: 'olga@example.com',
		name: 'Olga',
		...claims,
	};
	const start = await app.inject({
		method: 'POST',
		url: '/api/auth/sign-in/sso',
		headers: { origin: env.PUBLIC_URL },
		payload: { providerId: 'wirecloud', callbackURL: '/' },
	});
	expect(start.statusCode).toBe(200);
	const authorize = new URL(start.json<{ url: string }>().url);
	expect(authorize.origin + authorize.pathname).toBe(
		`${ISSUER}/oauth2/authorize`
	);
	expect(authorize.searchParams.get('code_challenge_method')).toBe('S256');
	expect(authorize.searchParams.get('scope')).toBe('openid profile email');
	challenge = authorize.searchParams.get('code_challenge') ?? '';
	const cookie = start.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
	const callback = new URL(authorize.searchParams.get('redirect_uri') ?? '');
	callback.searchParams.set('code', 'code-1');
	callback.searchParams.set(
		'state',
		authorize.searchParams.get('state') ?? ''
	);
	const res = await app.inject({
		method: 'GET',
		url: callback.pathname + callback.search,
		headers: { cookie },
	});
	const session = res.cookies.find(
		(c) => c.name === 'wirestock.session_token' && c.value
	);
	return { res, location: res.headers.location, session };
}

const membersOf = (userId: string) =>
	prisma.member.findMany({
		where: { userId },
		select: { role: true, organization: { select: { name: true } } },
		orderBy: { createdAt: 'asc' },
	});
const teamsOf = (userId: string) =>
	prisma.teamMember
		.findMany({ where: { userId }, select: { team: true } })
		.then((rows) => rows.map((r) => r.team.name).sort());
const orgOfCompany = (company: string) =>
	prisma.externalRef.findUniqueOrThrow({
		where: {
			issuer_kind_externalId: {
				issuer: ISSUER,
				kind: 'company',
				externalId: company,
			},
		},
	});

describe('sign-in through wirecloud', () => {
	beforeEach(async () => {
		forge = {};
		await resetDb();
	});

	it('contract creates org, role and teams for the person', async () => {
		const { res, location, session } = await signInThroughWireCloud({
			wc: contract({ private_access: true }),
		});
		expect(res.statusCode).toBe(302);
		expect(location).toBe('/');
		expect(session).toBeDefined();

		const user = await prisma.user.findUniqueOrThrow({
			where: { email: 'olga@example.com' },
		});
		expect(user.privateAccess).toBe(true);
		expect(user.role).toBeNull();
		expect(await membersOf(user.id)).toEqual([
			{ role: 'admin', organization: { name: 'Acme GmbH' } },
		]);
		expect(await teamsOf(user.id)).toEqual(['Support']);
		const org = await orgOfCompany('c1');
		const team = await prisma.team.findFirstOrThrow({
			where: { organizationId: org.localId },
		});
		expect(team.memberCount).toBe(1);
		expect(
			await prisma.externalRef.count({
				where: {
					issuer: ISSUER,
					kind: 'team',
					externalId: 't1',
					localId: team.id,
				},
			})
		).toBe(1);
		expect(
			await prisma.account.count({
				where: {
					providerId: 'wirecloud',
					accountId: 'acc-1',
					userId: user.id,
				},
			})
		).toBe(1);

		const me = await app.inject({
			method: 'GET',
			url: '/api/auth/get-session',
			headers: { cookie: `${session?.name}=${session?.value}` },
		});
		expect(me.json<{ user: { id: string } }>().user.id).toBe(user.id);
	});

	it('a second sign-in removes a lost membership and team', async () => {
		const first = await signInThroughWireCloud({
			wc: contract({
				memberships: [
					{
						company: 'c1',
						name: 'Acme GmbH',
						tool_role: 'admin',
						teams: [
							{ id: 't1', name: 'Support' },
							{ id: 't2', name: 'Sales' },
						],
					},
					{
						company: 'c2',
						name: 'Beta AG',
						tool_role: 'owner',
						teams: [],
					},
				],
			}),
		});
		expect(first.session).toBeDefined();
		const user = await prisma.user.findUniqueOrThrow({
			where: { email: 'olga@example.com' },
		});
		// A local organisation is never touched.
		const local = await prisma.organization.create({
			data: {
				id: randomUUID(),
				name: 'Local',
				slug: 'local',
				createdAt: new Date(),
			},
		});
		await prisma.member.create({
			data: {
				id: randomUUID(),
				organizationId: local.id,
				userId: user.id,
				role: 'owner',
				createdAt: new Date(),
			},
		});
		const beta = await orgOfCompany('c2');
		// A direct grant in a space of the organisation that goes.
		const betaSpace = await prisma.space.create({
			data: {
				organizationId: beta.localId,
				name: 'Beta store',
				mode: 'business',
				modules: [],
				grants: { create: { userId: user.id, role: 'member' } },
			},
		});

		const second = await signInThroughWireCloud({
			wc: contract({
				memberships: [
					{
						company: 'c1',
						name: 'Acme Neu',
						tool_role: 'member',
						teams: [{ id: 't1', name: 'Support' }],
					},
				],
			}),
		});
		expect(second.session).toBeDefined();
		expect(await prisma.user.count()).toBe(1);
		expect(await membersOf(user.id)).toEqual([
			{ role: 'member', organization: { name: 'Acme Neu' } },
			{ role: 'owner', organization: { name: 'Local' } },
		]);
		expect(await teamsOf(user.id)).toEqual(['Support']);
		// Access is taken, the organisation and its teams stay.
		expect(
			await prisma.organization.count({ where: { id: beta.localId } })
		).toBe(1);
		expect(await prisma.team.count()).toBe(2);
		expect(await prisma.spaceGrant.count()).toBe(0);
		expect(await prisma.space.count({ where: { id: betaSpace.id } })).toBe(
			1
		);

		// A truncated team list keeps the current teams.
		await signInThroughWireCloud({
			wc: contract({
				teams_truncated: true,
				memberships: [
					{
						company: 'c1',
						name: 'Acme Neu',
						tool_role: 'member',
						teams: [],
					},
				],
			}),
		});
		expect(await teamsOf(user.id)).toEqual(['Support']);
	});

	it('denied contract signs nobody in and leaves no user', async () => {
		for (const [wc, reason] of [
			[
				{
					ver: 1,
					memberships: [],
					private_access: false,
					error: 'no_grant',
				},
				'no_grant',
			],
			[
				{
					ver: 1,
					memberships: [],
					private_access: false,
					error: 'mfa_required',
				},
				'mfa_required',
			],
			[contract({ memberships: [], private_access: false }), 'no_grant'],
			[contract({ ver: 2 }), 'invalid_contract'],
			[undefined, 'invalid_contract'],
		] as const) {
			const { res, location, session } = await signInThroughWireCloud({
				wc,
			});
			expect(res.statusCode).toBe(302);
			expect(location).toBe(
				`${env.PUBLIC_URL}/login?sso_error=${reason}`
			);
			expect(session).toBeUndefined();
			expect(await prisma.user.count()).toBe(0);
			expect(await prisma.session.count()).toBe(0);
			expect(await prisma.account.count()).toBe(0);
		}
	});

	it('denial of an existing person removes access and ends every session, data kept', async () => {
		const ok = await signInThroughWireCloud({
			wc: contract({ private_access: true }),
		});
		expect(ok.session).toBeDefined();
		const user = await prisma.user.findUniqueOrThrow({
			where: { email: 'olga@example.com' },
		});
		const acme = await orgOfCompany('c1');
		await prisma.space.create({
			data: {
				organizationId: acme.localId,
				name: 'Acme store',
				mode: 'business',
				modules: [],
			},
		});
		// An app session of the same person.
		await prisma.session.create({
			data: {
				id: randomUUID(),
				token: randomUUID(),
				userId: user.id,
				clientKind: 'mobile',
				expiresAt: new Date(Date.now() + 86_400_000),
			},
		});
		// A pending app connect code goes with the sessions.
		await prisma.mobileConnectCode.create({
			data: {
				codeHash: randomBytes(32),
				challenge: 'c'.repeat(43),
				userId: user.id,
				expiresAt: new Date(Date.now() + 60_000),
			},
		});

		const denied = await signInThroughWireCloud({
			wc: {
				ver: 1,
				memberships: [],
				private_access: false,
				error: 'account_suspended',
			},
		});
		expect(denied.location).toBe(
			`${env.PUBLIC_URL}/login?sso_error=account_suspended`
		);
		expect(denied.session).toBeUndefined();
		expect(await prisma.session.count()).toBe(0);
		expect(await prisma.mobileConnectCode.count()).toBe(0);
		expect(await membersOf(user.id)).toEqual([]);
		expect(await teamsOf(user.id)).toEqual([]);
		const after = await prisma.user.findUniqueOrThrow({
			where: { id: user.id },
		});
		expect(after.privateAccess).toBe(false);
		// Data stays.
		expect(await prisma.organization.count()).toBe(1);
		expect(await prisma.team.count()).toBe(1);
		expect(await prisma.space.count()).toBe(1);
	});

	it("mfa_required and temporary denials keep an existing person's access and sessions", async () => {
		const ok = await signInThroughWireCloud({
			wc: contract({ private_access: true }),
		});
		expect(ok.session).toBeDefined();
		const user = await prisma.user.findUniqueOrThrow({
			where: { email: 'olga@example.com' },
		});
		await prisma.session.create({
			data: {
				id: randomUUID(),
				token: randomUUID(),
				userId: user.id,
				clientKind: 'mobile',
				expiresAt: new Date(Date.now() + 86_400_000),
			},
		});
		const acme = await orgOfCompany('c1');
		await prisma.space.create({
			data: {
				organizationId: acme.localId,
				name: 'Acme store',
				mode: 'business',
				modules: [],
				grants: { create: { userId: user.id, role: 'member' } },
			},
		});

		// Someone with the password but without the second factor; an
		// instance WireCloud does not serve right now (maintenance); a token
		// this version cannot read.
		for (const [wc, reason] of [
			[
				{
					ver: 1,
					memberships: [],
					private_access: false,
					error: 'mfa_required',
				},
				'mfa_required',
			],
			[
				{
					ver: 1,
					memberships: [],
					private_access: false,
					error: 'unknown_audience',
				},
				'unknown_audience',
			],
			[contract({ ver: 2 }), 'invalid_contract'],
		] as const) {
			const denied = await signInThroughWireCloud({ wc });
			expect(denied.location).toBe(
				`${env.PUBLIC_URL}/login?sso_error=${reason}`
			);
			expect(denied.session).toBeUndefined();
			// Only this attempt's session went; the web and app sessions stay.
			expect(await prisma.session.count(), reason).toBe(2);
			expect(await membersOf(user.id), reason).toEqual([
				{ role: 'admin', organization: { name: 'Acme GmbH' } },
			]);
			expect(await teamsOf(user.id), reason).toEqual(['Support']);
			expect(await prisma.spaceGrant.count(), reason).toBe(1);
			const after = await prisma.user.findUniqueOrThrow({
				where: { id: user.id },
			});
			expect(after.privateAccess, reason).toBe(true);
		}
	});

	it('a sign-in lifts the suspension of what the token grants again', async () => {
		await signInThroughWireCloud({
			wc: contract({ private_access: true }),
		});
		const user = await prisma.user.findUniqueOrThrow({
			where: { email: 'olga@example.com' },
		});
		const acme = await orgOfCompany('c1');
		// `org.resumed` got lost; the token shows the access again.
		await prisma.suspension.createMany({
			data: [
				{ ownerKey: `o:${acme.localId}` },
				{ ownerKey: `u:${user.id}` },
				{ ownerKey: 'o:other' },
			],
		});
		await signInThroughWireCloud({
			wc: contract({ private_access: true }),
		});
		expect(
			(await prisma.suspension.findMany()).map((s) => s.ownerKey)
		).toEqual(['o:other']);

		// Without private access the private suspension stays.
		await prisma.suspension.create({ data: { ownerKey: `u:${user.id}` } });
		await signInThroughWireCloud({ wc: contract() });
		expect(
			await prisma.suspension.count({
				where: { ownerKey: `u:${user.id}` },
			})
		).toBe(1);
	});

	it('a suspended company the token leaves out keeps its members and grants', async () => {
		const both = contract({
			memberships: [
				{
					company: 'c1',
					name: 'Acme GmbH',
					tool_role: 'admin',
					teams: [],
				},
				{
					company: 'c2',
					name: 'Beta AG',
					tool_role: 'member',
					teams: [],
				},
			],
		});
		await signInThroughWireCloud({ wc: both });
		const user = await prisma.user.findUniqueOrThrow({
			where: { email: 'olga@example.com' },
		});
		const beta = await orgOfCompany('c2');
		await prisma.space.create({
			data: {
				organizationId: beta.localId,
				name: 'Beta store',
				mode: 'business',
				modules: [],
				grants: { create: { userId: user.id, role: 'member' } },
			},
		});
		// Beta no longer books the instance: WireCloud leaves it out.
		await prisma.suspension.create({
			data: { ownerKey: `o:${beta.localId}` },
		});
		const { session } = await signInThroughWireCloud({ wc: contract() });
		expect(session).toBeDefined();
		expect(await membersOf(user.id)).toEqual([
			{ role: 'admin', organization: { name: 'Acme GmbH' } },
			{ role: 'member', organization: { name: 'Beta AG' } },
		]);
		expect(
			await prisma.spaceGrant.count({ where: { userId: user.id } })
		).toBe(1);
	});

	it('a stale user ref is pointed at the person who signs in', async () => {
		await prisma.externalRef.create({
			data: {
				issuer: ISSUER,
				kind: 'user',
				externalId: 'acc-1',
				localId: randomUUID(),
			},
		});
		const { session } = await signInThroughWireCloud({ wc: contract() });
		expect(session).toBeDefined();
		const user = await prisma.user.findUniqueOrThrow({
			where: { email: 'olga@example.com' },
		});
		const ref = await prisma.externalRef.findUniqueOrThrow({
			where: {
				issuer_kind_externalId: {
					issuer: ISSUER,
					kind: 'user',
					externalId: 'acc-1',
				},
			},
		});
		expect(ref.localId).toBe(user.id);
	});

	it('a team listed twice joins once', async () => {
		const { session } = await signInThroughWireCloud({
			wc: contract({
				memberships: [
					{
						company: 'c1',
						name: 'Acme GmbH',
						tool_role: 'admin',
						teams: [
							{ id: 't1', name: 'Support' },
							{ id: 't1', name: 'Support' },
						],
					},
				],
			}),
		});
		expect(session).toBeDefined();
		const user = await prisma.user.findUniqueOrThrow({
			where: { email: 'olga@example.com' },
		});
		expect(await teamsOf(user.id)).toEqual(['Support']);
	});

	it('a forged, foreign or expired ID token is refused', async () => {
		const now = Math.floor(Date.now() / 1000);
		for (const bad of [
			{ key: generateKeyPairSync('ed25519').privateKey },
			{ claims: { aud: 'other-client' } },
			{ claims: { iss: 'https://evil.test/api/auth' } },
			{ claims: { iat: now - 1200, exp: now - 600 } },
		]) {
			forge = bad;
			const { location, session } = await signInThroughWireCloud({
				wc: contract(),
			});
			expect(location).toBe(
				`${env.PUBLIC_URL}/login?sso_error=invalid_provider`
			);
			expect(session).toBeUndefined();
			expect(await prisma.user.count()).toBe(0);
			expect(await prisma.session.count()).toBe(0);
		}
	});

	it('userinfo granting more than the ID token: the ID token wins', async () => {
		forge = {
			userinfo: {
				wc: contract({
					private_access: true,
					memberships: [
						{
							company: 'c1',
							name: 'Acme GmbH',
							tool_role: 'owner',
							teams: [],
						},
						{
							company: 'c9',
							name: 'Extra',
							tool_role: 'owner',
							teams: [],
						},
					],
				}),
			},
		};
		const { session } = await signInThroughWireCloud({ wc: contract() });
		expect(session).toBeDefined();
		const user = await prisma.user.findUniqueOrThrow({
			where: { email: 'olga@example.com' },
		});
		expect(user.privateAccess).toBe(false);
		expect(await membersOf(user.id)).toEqual([
			{ role: 'admin', organization: { name: 'Acme GmbH' } },
		]);
		// OAuth tokens are not kept in plain text.
		const account = await prisma.account.findFirstOrThrow({
			where: { providerId: 'wirecloud' },
		});
		expect(account.idToken).toBeNull();
		expect(account.accessToken).not.toBe('at-1');
	});

	it('unverified local user with the e-mail in another case is a conflict', async () => {
		await prisma.user.create({
			data: {
				id: randomUUID(),
				name: 'Local Olga',
				email: 'Olga@Example.COM',
				emailVerified: false,
			},
		});
		const { location, session } = await signInThroughWireCloud({
			email_verified: true,
			wc: contract(),
		});
		expect(location).toBe(
			`${env.PUBLIC_URL}/login?sso_error=email_conflict`
		);
		expect(session).toBeUndefined();
		expect(await prisma.user.count()).toBe(1);
	});

	it('in wirecloud mode there is no instance admin', async () => {
		const { session } = await signInThroughWireCloud({ wc: contract() });
		const cookie = `${session?.name}=${session?.value}`;
		await prisma.user.updateMany({ data: { role: 'admin' } });
		const users = await app.inject({
			method: 'GET',
			url: '/api/v1/admin/users',
			headers: { cookie },
		});
		expect(users.statusCode).toBe(403);
		expect(users.json()).toEqual({
			code: 'A-FORBIDDEN',
			reason: 'WIRECLOUD',
		});
		const me = await app.inject({
			method: 'POST',
			url: '/graphql',
			headers: { cookie, origin: env.PUBLIC_URL },
			payload: { query: '{ me { isInstanceAdmin } }' },
		});
		expect(me.json()).toEqual({ data: { me: { isInstanceAdmin: false } } });
	});

	it('dot segments and encoded slashes cannot reach refused routes', async () => {
		for (const url of [
			'/api/auth/x/../passkey/generate-authenticate-options',
			'/api/auth/x/%2e%2e/passkey/generate-authenticate-options',
			'/api/auth/./passkey/generate-authenticate-options',
			'/api/auth/x/../organization/invite-member',
			'/api/auth/x/%2E%2E/request-password-reset',
			'/api/auth/passkey%2Fgenerate-authenticate-options',
		]) {
			const status = await rawPost(
				app,
				url,
				{ origin: env.PUBLIC_URL },
				{ email: 'olga@example.com' }
			);
			expect({ url, status }).toEqual({ url, status: 404 });
		}
	});

	it('unknown role skips only that company', async () => {
		const { session } = await signInThroughWireCloud({
			wc: contract({
				memberships: [
					{
						company: 'c1',
						name: 'Acme GmbH',
						tool_role: 'superuser',
						teams: [],
					},
					{
						company: 'c2',
						name: 'Beta AG',
						tool_role: 'member',
						teams: [],
					},
				],
			}),
		});
		expect(session).toBeDefined();
		const user = await prisma.user.findUniqueOrThrow({
			where: { email: 'olga@example.com' },
		});
		expect(await membersOf(user.id)).toEqual([
			{ role: 'member', organization: { name: 'Beta AG' } },
		]);
		expect(await prisma.organization.count()).toBe(1);
	});

	it('email of a local user is a conflict, not a link', async () => {
		const local = await prisma.user.create({
			data: {
				id: randomUUID(),
				name: 'Local Olga',
				email: 'olga@example.com',
				emailVerified: true,
				accounts: {
					create: {
						id: randomUUID(),
						providerId: 'credential',
						accountId: 'x',
						password: PASSWORD,
					},
				},
			},
		});
		const { res, location, session } = await signInThroughWireCloud({
			email_verified: true,
			wc: contract(),
		});
		expect(res.statusCode).toBe(302);
		expect(location).toBe(
			`${env.PUBLIC_URL}/login?sso_error=email_conflict`
		);
		expect(session).toBeUndefined();
		expect(await prisma.user.count()).toBe(1);
		expect(
			await prisma.account.count({ where: { providerId: 'wirecloud' } })
		).toBe(0);
		expect(await prisma.session.count()).toBe(0);
		expect(await prisma.member.count({ where: { userId: local.id } })).toBe(
			0
		);
	});

	it('pre-created user is found by sub', async () => {
		// As the migration creates them (Task 8): user, SSO account, ref.
		const user = await prisma.user.create({
			data: {
				id: randomUUID(),
				name: 'Migrated',
				email: 'old-address@example.com',
				accounts: {
					create: {
						id: randomUUID(),
						providerId: 'wirecloud',
						accountId: 'acc-9',
					},
				},
			},
		});
		const { session } = await signInThroughWireCloud({
			sub: 'acc-9',
			email: 'olga@example.com',
			wc: contract(),
		});
		expect(session).toBeDefined();
		expect(await prisma.user.count()).toBe(1);
		expect(await membersOf(user.id)).toEqual([
			{ role: 'admin', organization: { name: 'Acme GmbH' } },
		]);
		const sessionRow = await prisma.session.findFirstOrThrow();
		expect(sessionRow.userId).toBe(user.id);
	});

	it('local sign-in and sign-up are refused in wirecloud mode', async () => {
		const refused = { code: 'A-FORBIDDEN', reason: 'WIRECLOUD' };
		for (const url of [
			'/api/auth/sign-up/email',
			'/api/auth/sign-in/email',
			'/api/auth/request-password-reset',
			'/api/auth/reset-password',
			'/api/auth/two-factor/enable',
			'/api/auth/passkey/generate-authenticate-options',
			'/api/auth/organization/invite-member',
			'/api/v1/admin/invites',
			'/api/v1/admin/users/x/reset-link',
		]) {
			const res = await app.inject({
				method: 'POST',
				url,
				headers: { origin: env.PUBLIC_URL },
				payload: {
					email: 'olga@example.com',
					password: PASSWORD,
					name: 'Olga',
				},
			});
			expect({ url, status: res.statusCode, body: res.json() }).toEqual({
				url,
				status: 403,
				body: refused,
			});
		}
		expect(await prisma.user.count()).toBe(0);

		const instance = await app.inject({
			method: 'GET',
			url: '/api/v1/instance',
		});
		expect(instance.json()).toMatchObject({
			authMode: 'wirecloud',
			wirecloudUrl: 'https://wirecloud.test',
			require2fa: false,
			apiVersion: 1,
		});
	});
});

describe('myventory migration with wirecloud accounts', () => {
	// The probe fixture: u1 owns s1 (household), o1 (owner u2) owns s4.
	const MAP = JSON.stringify({
		users: {
			u1: {
				email: 'one@example.test',
				name: 'Test User One',
				wirecloudSub: 'acc-1',
			},
			u2: {
				email: 'two@example.test',
				name: 'Test User Two',
				wirecloudSub: 'acc-2',
			},
		},
		organizations: {
			o1: {
				name: 'Test Org',
				wirecloudCompanyId: 'c1',
				ownerSub: 'acc-2',
			},
		},
	});
	let source: Awaited<ReturnType<typeof connectSource>>;
	const run = (dryRun = false) => migrate(source, parseMap(MAP), { dryRun });
	const refOf = (kind: string, externalId: string) =>
		prisma.externalRef.findUnique({
			where: {
				issuer_kind_externalId: { issuer: ISSUER, kind, externalId },
			},
		});

	beforeAll(async () => {
		await loadFixture();
		source = await connectSource(sourceUrl);
	});
	afterAll(() => source?.end());
	beforeEach(async () => {
		forge = {};
		await resetDb();
	});

	it('wirecloud map pre-creates user, account and refs', async () => {
		const dry = await run(true);
		expect(dry.created).toMatchObject({
			users: 2,
			organizations: 1,
			spaces: 2,
		});
		expect(await prisma.user.count()).toBe(0);
		expect(await prisma.organization.count()).toBe(0);
		expect(await prisma.migrationRef.count()).toBe(0);
		expect(await prisma.externalRef.count()).toBe(0);
		expect(await prisma.member.count()).toBe(0);

		const report = await run();
		expect(report.created).toMatchObject({
			users: 2,
			organizations: 1,
			spaces: 2,
		});
		const one = await prisma.user.findUniqueOrThrow({
			where: { email: 'one@example.test' },
			include: { accounts: true, spaces: true },
		});
		expect(one).toMatchObject({
			name: 'Test User One',
			role: null,
			privateAccess: false,
		});
		expect(one.accounts).toMatchObject([
			{
				providerId: 'wirecloud',
				accountId: 'acc-1',
				password: null,
				accessToken: null,
				idToken: null,
			},
		]);
		expect(one.spaces.map((s) => s.name)).toEqual(['root']);
		expect((await refOf('user', 'acc-1'))?.localId).toBe(one.id);

		// The organisation looks like one the first sign-in would create.
		const company = await refOf('company', 'c1');
		const org = await prisma.organization.findUniqueOrThrow({
			where: { id: company?.localId ?? '' },
			include: { members: { include: { user: true } }, spaces: true },
		});
		expect(org.name).toBe('Test Org');
		expect(org.slug).toMatch(/^test-org-[0-9a-f]{8}$/);
		expect(org.members.map((m) => [m.user.email, m.role])).toEqual([
			['two@example.test', 'owner'],
		]);
		expect(org.spaces.map((s) => s.name)).toEqual(['org stock']);

		const again = await run();
		expect(again.created).toMatchObject({ users: 0, organizations: 0 });
		expect(again.existing).toMatchObject({ users: 2, organizations: 1 });
		expect(await prisma.user.count()).toBe(2);
		expect(await prisma.organization.count()).toBe(1);
	});

	it('sign-in finds the pre-created user', async () => {
		await run();
		const two = await prisma.user.findUniqueOrThrow({
			where: { email: 'two@example.test' },
		});
		// WireCloud now says admin, under another e-mail: the sign-in finds
		// the person by `sub`, reuses the organisation and corrects the role.
		const { session } = await signInThroughWireCloud({
			sub: 'acc-2',
			email: 'two-new@example.test',
			wc: contract({
				memberships: [
					{ company: 'c1', name: 'Test Org', tool_role: 'admin' },
				],
			}),
		});
		expect(session).toBeDefined();
		expect(await prisma.user.count()).toBe(2);
		expect(await prisma.organization.count()).toBe(1);
		expect(await membersOf(two.id)).toEqual([
			{ role: 'admin', organization: { name: 'Test Org' } },
		]);
		const org = await orgOfCompany('c1');
		const res = await app.inject({
			method: 'POST',
			url: '/graphql',
			headers: {
				cookie: `${session?.name}=${session?.value}`,
				origin: env.PUBLIC_URL,
			},
			payload: {
				query: 'query ($org: ID) { own: spaces { name myRole } org: spaces(organizationId: $org) { name myRole } }',
				variables: { org: org.localId },
			},
		});
		// The migrated org space, and u1's household space shared with u2.
		expect(res.json()).toEqual({
			data: {
				own: [{ name: 'root', myRole: 'viewer' }],
				org: [{ name: 'org stock', myRole: 'manager' }],
			},
		});
	});

	it('a person and company that signed in before the run are reused', async () => {
		const { session } = await signInThroughWireCloud({
			sub: 'acc-2',
			email: 'two@example.test',
			wc: contract({
				memberships: [
					{ company: 'c1', name: 'Acme GmbH', tool_role: 'member' },
				],
			}),
		});
		expect(session).toBeDefined();
		const two = await prisma.user.findUniqueOrThrow({
			where: { email: 'two@example.test' },
		});
		const company = await orgOfCompany('c1');

		const report = await run();
		expect(report.created).toMatchObject({ users: 1, organizations: 0 });
		expect(report.existing).toMatchObject({ users: 1, organizations: 1 });
		expect(await prisma.organization.count()).toBe(1);
		expect((await orgOfCompany('c1')).localId).toBe(company.localId);
		// WireCloud's role stays; with no owner or admin nobody books there.
		expect(await membersOf(two.id)).toEqual([
			{ role: 'member', organization: { name: 'Acme GmbH' } },
		]);
		expect(report.problems).toEqual(
			expect.arrayContaining([
				{ kind: 'org', id: 'o1', reason: 'no owner or admin' },
				{ kind: 'stock', id: 's4', reason: 'owner unmapped' },
			])
		);
		expect(
			await prisma.migrationRef.findFirst({
				where: { kind: 'user', sourceId: 'u2' },
			})
		).toMatchObject({ targetId: two.id });

		const again = await run();
		expect(Object.values(again.created).every((n) => n === 0)).toBe(true);
		expect(await prisma.organization.count()).toBe(1);
		expect(await prisma.user.count()).toBe(2);
	});

	it('a company ref whose organisation was deleted is replaced', async () => {
		await prisma.externalRef.create({
			data: {
				issuer: ISSUER,
				kind: 'company',
				externalId: 'c1',
				localId: 'deleted-org',
			},
		});
		const report = await run();
		expect(report.created).toMatchObject({ organizations: 1 });
		const org = await prisma.organization.findFirstOrThrow();
		expect((await orgOfCompany('c1')).localId).toBe(org.id);
		expect(
			await prisma.externalRef.count({ where: { kind: 'company' } })
		).toBe(1);
	});

	it('email of a local user is reported, not linked', async () => {
		const local = await prisma.user.create({
			data: {
				id: randomUUID(),
				name: 'Local One',
				email: 'One@Example.test',
			},
		});
		const report = await run();
		expect(report.problems).toEqual(
			expect.arrayContaining([
				{ kind: 'user', id: 'u1', reason: 'email_conflict' },
				{ kind: 'stock', id: 's1', reason: 'owner unmapped' },
			])
		);
		expect(report.created).toMatchObject({ users: 1 });
		expect(await refOf('user', 'acc-1')).toBeNull();
		expect(
			await prisma.account.count({ where: { accountId: 'acc-1' } })
		).toBe(0);
		expect(
			await prisma.space.count({ where: { ownerUserId: local.id } })
		).toBe(0);
		expect(JSON.stringify(report)).not.toMatch(/example|Test User|Local/);
	});
});
