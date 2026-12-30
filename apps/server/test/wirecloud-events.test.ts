import { createHmac, randomUUID } from 'node:crypto';
import { CreateBucketCommand, HeadBucketCommand } from '@aws-sdk/client-s3';
import { exportJWK, generateKeyPair, SignJWT, type CryptoKey } from 'jose';
import sharp from 'sharp';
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

vi.mock('@better-auth/cimd/node', () => import('./helpers/mcp.js'));

import prisma from '../src/database.js';
import { auth } from '../src/lib/auth.js';
import { env } from '../src/lib/env.js';
import { s3Client } from '../src/lib/storage.js';
import { auditWords } from '../src/services/AuditWords.js';
import { buildServer } from '../src/server.js';
import { resetDb } from './helpers/db.js';
import { connectChat, refresh, resetMcp, rpc } from './helpers/mcp.js';

const app = buildServer();
const REF_ISSUER = 'https://wirecloud.test/api/auth';
const TOOL_ISSUER = 'https://wirecloud.test';

let privateKey: CryptoKey;
let otherKey: CryptoKey;
let jwks: unknown;
const realFetch = globalThis.fetch;

beforeAll(async () => {
	const pair = await generateKeyPair('EdDSA', { extractable: true });
	privateKey = pair.privateKey;
	otherKey = (await generateKeyPair('EdDSA')).privateKey;
	jwks = {
		keys: [
			{ ...(await exportJWK(pair.publicKey)), kid: 'k1', alg: 'EdDSA' },
		],
	};
	vi.stubGlobal(
		'fetch',
		vi.fn(async (input: string | URL | Request, init?: RequestInit) =>
			String(input instanceof Request ? input.url : input) ===
			env.WIRECLOUD_JWKS_URL
				? Response.json(jwks)
				: realFetch(input, init)
		)
	);
	const client = s3Client();
	try {
		await client.send(new HeadBucketCommand({ Bucket: env.S3_BUCKET }));
	} catch {
		await client.send(new CreateBucketCommand({ Bucket: env.S3_BUCKET }));
	}
});
afterAll(async () => {
	vi.unstubAllGlobals();
	await app.close();
});
beforeEach(async () => {
	(env as { AUTH_MODE: string }).AUTH_MODE = 'wirecloud';
	await resetDb();
});

/// An admin token as WireCloud signs it; `over` breaks one property.
async function token(
	over: {
		typ?: string;
		iss?: string;
		aud?: string;
		scope?: string;
		ttl?: number;
		iat?: number;
		key?: CryptoKey;
	} = {}
) {
	const iat = over.iat ?? Math.floor(Date.now() / 1000);
	return new SignJWT({ scope: over.scope ?? 'events:write' })
		.setProtectedHeader({
			alg: 'EdDSA',
			typ: over.typ ?? 'wc-admin',
			kid: 'k1',
		})
		.setIssuer(over.iss ?? TOOL_ISSUER)
		.setAudience(over.aud ?? 'https://wirestock.test')
		.setIssuedAt(iat)
		.setExpirationTime(iat + (over.ttl ?? 300))
		.setJti(randomUUID())
		.sign(over.key ?? privateKey);
}

type Event = Record<string, unknown>;
let sequence = 0;
/// An event with a fresh id and the next sequence.
const event = (type: string, fields: Event = {}): Event => ({
	id: randomUUID(),
	type,
	sequence: ++sequence,
	at: new Date().toISOString(),
	...fields,
});

async function deliver(events: Event[], authorization?: string) {
	return app.inject({
		method: 'POST',
		url: '/wc/v1/events',
		// No argument: a valid token; '': no header at all.
		headers:
			authorization === undefined
				? { authorization: `Bearer ${await token()}` }
				: authorization
					? { authorization }
					: {},
		payload: { events },
	});
}

async function deliverOk(events: Event[]) {
	const res = await deliver(events);
	expect(res.statusCode).toBe(200);
	return res.json<{ applied: number; ignored: number; rejected: number }>();
}

type Person = { id: string; sub: string; headers: { authorization: string } };

/// A session of the person, as better-auth hands it out (bearer).
async function sessionOf(userId: string, clientKind = 'web') {
	const ctx = await auth.$context;
	const session = await ctx.internalAdapter.createSession(userId);
	await prisma.session.update({
		where: { token: session.token },
		data: { clientKind },
	});
	const signature = createHmac('sha256', env.BETTER_AUTH_SECRET)
		.update(session.token)
		.digest('base64');
	return {
		authorization: `Bearer ${session.token}.${encodeURIComponent(signature)}`,
	};
}

/// A WireCloud person (as the sign-in creates it) with a live web session.
async function person(sub: string, privateAccess = false): Promise<Person> {
	const user = await prisma.user.create({
		data: {
			id: randomUUID(),
			name: sub,
			email: `${sub}@example.com`,
			emailVerified: true,
			privateAccess,
		},
	});
	await prisma.externalRef.create({
		data: {
			issuer: REF_ISSUER,
			kind: 'user',
			externalId: sub,
			localId: user.id,
		},
	});
	return { id: user.id, sub, headers: await sessionOf(user.id) };
}

/// The organisation of a WireCloud company with members `userId → role`.
async function company(externalId: string, members: Record<string, string>) {
	const org = await prisma.organization.create({
		data: {
			id: randomUUID(),
			name: `Org ${externalId}`,
			slug: externalId,
			createdAt: new Date(),
		},
	});
	await prisma.externalRef.create({
		data: {
			issuer: REF_ISSUER,
			kind: 'company',
			externalId,
			localId: org.id,
		},
	});
	for (const [userId, role] of Object.entries(members)) {
		await prisma.member.create({
			data: {
				id: randomUUID(),
				organizationId: org.id,
				userId,
				role,
				createdAt: new Date(),
			},
		});
	}
	return org.id;
}

/// A team of `organizationId` from WireCloud with these members.
async function team(
	organizationId: string,
	externalId: string,
	userIds: string[]
) {
	const created = await prisma.team.create({
		data: {
			id: randomUUID(),
			name: `Team ${externalId}`,
			organizationId,
			createdAt: new Date(),
			memberCount: userIds.length,
		},
	});
	await prisma.externalRef.create({
		data: {
			issuer: REF_ISSUER,
			kind: 'team',
			externalId,
			localId: created.id,
		},
	});
	for (const userId of userIds) {
		await prisma.teamMember.create({
			data: {
				id: randomUUID(),
				teamId: created.id,
				userId,
				membershipKey: randomUUID(),
				createdAt: new Date(),
			},
		});
	}
	return created.id;
}

const roleIn = async (organizationId: string, userId: string) =>
	(
		await prisma.member.findFirst({
			where: { organizationId, userId },
			select: { role: true },
		})
	)?.role;

const teamMembers = (teamId: string) =>
	prisma.teamMember
		.findMany({ where: { teamId }, select: { userId: true } })
		.then((rows) => rows.map((row) => row.userId).sort());

describe('admin token', () => {
	const REFUSED: [string, () => Promise<string>][] = [
		['no header', async () => ''],
		['not a bearer', async () => `Basic ${await token()}`],
		[
			'a user token (typ JWT)',
			async () => `Bearer ${await token({ typ: 'JWT' })}`,
		],
		[
			'another instance',
			async () => `Bearer ${await token({ aud: 'https://other.test' })}`,
		],
		[
			'the OIDC issuer',
			async () => `Bearer ${await token({ iss: REF_ISSUER })}`,
		],
		[
			'another scope',
			async () => `Bearer ${await token({ scope: 'usage:read' })}`,
		],
		[
			'longer than 5 minutes',
			async () => `Bearer ${await token({ ttl: 600 })}`,
		],
		[
			'expired',
			async () =>
				`Bearer ${await token({ iat: Math.floor(Date.now() / 1000) - 1000 })}`,
		],
		[
			'an unknown key',
			async () => `Bearer ${await token({ key: otherKey })}`,
		],
		['too long', async () => `Bearer ${'a'.repeat(4097)}`],
	];

	it.each(REFUSED)(
		'refuses %s with 401 invalid_token',
		async (_l, header) => {
			const res = await deliver(
				[event('org.deleted', { company: 'c1' })],
				await header()
			);
			expect(res.statusCode).toBe(401);
			expect(res.json()).toEqual({ error: 'invalid_token' });
			expect(await prisma.contractEvent.count()).toBe(0);
		}
	);

	it('accepts a valid one and checks the body only after it', async () => {
		expect((await deliver([], 'Bearer x')).statusCode).toBe(401);
		expect((await deliver([])).statusCode).toBe(400);
		const many = Array.from({ length: 101 }, () =>
			event('org.deleted', { company: 'c1' })
		);
		expect((await deliver(many)).statusCode).toBe(400);
		expect(
			await deliverOk([event('org.deleted', { company: 'c1' })])
		).toEqual({ applied: 1, ignored: 0, rejected: 0 });
	});
});

describe('replay and order', () => {
	it('a seen id and an older sequence of the same scope are ignored', async () => {
		const olga = await person('s-olga');
		const max = await person('s-max');
		const org = await company('c1', {
			[olga.id]: 'admin',
			[max.id]: 'member',
		});

		const first = event('membership.role_changed', {
			company: 'c1',
			account: 's-olga',
			role: 'member',
		});
		expect(await deliverOk([first])).toEqual({
			applied: 1,
			ignored: 0,
			rejected: 0,
		});
		// Delivered again (at least once): skipped.
		await prisma.member.updateMany({
			where: { userId: olga.id },
			data: { role: 'owner' },
		});
		expect(await deliverOk([first])).toEqual({
			applied: 0,
			ignored: 1,
			rejected: 0,
		});
		expect(await roleIn(org, olga.id)).toBe('owner');

		// An older sequence of the same company is stale, of another scope not.
		const stale = event('membership.revoked', {
			company: 'c1',
			account: 's-max',
			sequence: Number(first.sequence) - 1,
		});
		const otherScope = event('account.suspended', {
			account: 's-nobody',
			sequence: 1,
		});
		expect(await deliverOk([stale, otherScope])).toEqual({
			applied: 1,
			ignored: 1,
			rejected: 0,
		});
		expect(await roleIn(org, max.id)).toBe('member');
	});

	it('unknown and malformed events are rejected but acknowledged', async () => {
		const res = await deliverOk([
			event('space.exploded', { company: 'c1' }),
			event('membership.revoked', { company: 'c1' }),
			event('membership.role_changed', {
				company: 'c1',
				account: 'a',
				role: 'superuser',
			}),
			event('org.suspended', { company: 'c1', account: 'a' }),
			event('membership.snapshot', {
				memberships: [{ company: 'c1', account: 'a', role: 'boss' }],
			}),
		]);
		expect(res).toEqual({ applied: 0, ignored: 0, rejected: 5 });
	});

	it('an item without a usable id, sequence or type is rejected, the rest applied', async () => {
		const olga = await person('s-olga');
		const org = await company('c1', { [olga.id]: 'admin' });
		const good = event('membership.role_changed', {
			company: 'c1',
			account: 's-olga',
			role: 'member',
		});
		const res = await deliverOk([
			{ ...event('org.deleted', { company: 'c9' }), id: undefined },
			{ ...event('org.deleted', { company: 'c9' }), id: '' },
			{ ...event('org.deleted', { company: 'c9' }), id: 'x'.repeat(192) },
			{ ...event('org.deleted', { company: 'c9' }), id: 7 },
			{ ...event('org.deleted', { company: 'c9' }), sequence: -1 },
			{ ...event('org.deleted', { company: 'c9' }), sequence: 1.5 },
			{ ...event('org.deleted', { company: 'c9' }), sequence: '3' },
			{ ...event('org.deleted', { company: 'c9' }), sequence: 2 ** 53 },
			{ ...event('org.deleted', { company: 'c9' }), type: 5 },
			good,
		]);
		expect(res).toEqual({ applied: 1, ignored: 0, rejected: 9 });
		expect(await roleIn(org, olga.id)).toBe('member');
		expect(await prisma.contractEvent.count()).toBe(1);
	});
});

describe('membership.revoked', () => {
	const PRODUCTS = `query ($s: ID!) { products(spaceId: $s, take: 10, skip: 0) { id } }`;

	async function gql(
		headers: { authorization: string },
		query: string,
		variables: Record<string, unknown> = {}
	) {
		const res = await app.inject({
			method: 'POST',
			url: '/graphql',
			headers,
			payload: { query, variables },
		});
		return res.json<{
			data?: Record<string, unknown>;
			errors?: { extensions: { code: string } }[];
		}>();
	}

	it('the person loses the spaces, files and export of the org; data stays', async () => {
		const olga = await person('s-olga', true);
		// Private access: the sessions stay, the access to the org goes.
		const max = await person('s-max', true);
		const org = await company('c1', {
			[olga.id]: 'owner',
			[max.id]: 'member',
		});
		const teamId = await team(org, 't1', [olga.id, max.id]);
		const created = await gql(
			olga.headers,
			`mutation ($i: CreateSpaceInput!) { createSpace(input: $i) { id } }`,
			{ i: { name: 'Store', mode: 'business', organizationId: org } }
		);
		const spaceId = (created.data?.createSpace as { id: string }).id;
		await prisma.spaceGrant.create({
			data: { spaceId, userId: max.id, role: 'member' },
		});
		const product = await gql(
			olga.headers,
			`mutation ($s: ID!) { createProduct(spaceId: $s, input: { name: "Rice" }) { id } }`,
			{ s: spaceId }
		);
		const productId = (product.data?.createProduct as { id: string }).id;
		const boundary = 'xB';
		const image = await sharp({
			create: { width: 4, height: 4, channels: 3, background: '#c00' },
		})
			.jpeg()
			.toBuffer();
		const uploaded = await app.inject({
			method: 'POST',
			url: `/api/v1/files?spaceId=${spaceId}`,
			headers: {
				...olga.headers,
				'content-type': `multipart/form-data; boundary=${boundary}`,
			},
			payload: Buffer.concat([
				Buffer.from(
					`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`
				),
				image,
				Buffer.from(`\r\n--${boundary}--\r\n`),
			]),
		});
		const fileId = uploaded.json<{ id: string }>().id;
		await gql(
			olga.headers,
			`mutation ($s: ID!, $id: ID!, $f: ID!) { setProductImage(spaceId: $s, id: $id, fileId: $f) { id } }`,
			{ s: spaceId, id: productId, f: fileId }
		);

		const file = () =>
			app.inject({
				method: 'GET',
				url: `/api/v1/files/${fileId}`,
				headers: max.headers,
			});
		const csv = () =>
			app.inject({
				method: 'GET',
				url: `/api/v1/spaces/${spaceId}/export/products.csv`,
				headers: max.headers,
			});
		const spaces = async () =>
			(
				(
					await gql(
						max.headers,
						`{ spaces(organizationId: "${org}") { id } }`
					)
				).data?.spaces as { id: string }[]
			).map((s) => s.id);
		expect(await spaces()).toEqual([spaceId]);
		expect(
			(await gql(max.headers, PRODUCTS, { s: spaceId })).errors
		).toBeUndefined();
		expect((await file()).statusCode).toBe(200);
		expect((await csv()).statusCode).toBe(200);

		expect(
			await deliverOk([
				event('membership.revoked', {
					company: 'c1',
					account: 's-max',
				}),
			])
		).toEqual({ applied: 1, ignored: 0, rejected: 0 });

		expect(await roleIn(org, max.id)).toBeUndefined();
		expect(await teamMembers(teamId)).toEqual([olga.id]);
		expect(
			(await prisma.team.findUniqueOrThrow({ where: { id: teamId } }))
				.memberCount
		).toBe(1);
		expect(
			await prisma.spaceGrant.count({ where: { userId: max.id } })
		).toBe(0);
		expect(await spaces()).toEqual([]);
		expect(
			(await gql(max.headers, PRODUCTS, { s: spaceId })).errors?.[0]
				?.extensions.code
		).toBe('NOT_FOUND');
		expect((await file()).statusCode).toBe(404);
		expect((await csv()).statusCode).toBe(404);
		// Access was taken, never data.
		expect(await prisma.space.count({ where: { id: spaceId } })).toBe(1);
		expect(await prisma.product.count({ where: { id: productId } })).toBe(
			1
		);
		expect(await prisma.file.count({ where: { id: fileId } })).toBe(1);
		expect(await prisma.organization.count({ where: { id: org } })).toBe(1);
		expect(await roleIn(org, olga.id)).toBe('owner');
		// With private access the sessions stay.
		expect(await prisma.session.count({ where: { userId: max.id } })).toBe(
			1
		);
	});

	it('the last membership without private access ends every session, app sessions too', async () => {
		const max = await person('s-max', false);
		const app2 = await sessionOf(max.id, 'mobile');
		const olga = await person('s-olga', false);
		await company('c1', { [max.id]: 'member', [olga.id]: 'member' });
		await company('c2', { [olga.id]: 'member' });

		await deliverOk([
			event('membership.revoked', { company: 'c1', account: 's-max' }),
			event('membership.revoked', { company: 'c1', account: 's-olga' }),
		]);
		expect(await prisma.session.count({ where: { userId: max.id } })).toBe(
			0
		);
		const me = await app.inject({
			method: 'GET',
			url: '/api/auth/get-session',
			headers: app2,
		});
		expect(me.json()).toBeNull();
		// Olga keeps c2, so her session stays.
		expect(await prisma.session.count({ where: { userId: olga.id } })).toBe(
			1
		);
		expect(await prisma.user.count()).toBe(2);
	});

	it('an unknown company or account changes nothing', async () => {
		const max = await person('s-max');
		const org = await company('c1', { [max.id]: 'member' });
		expect(
			await deliverOk([
				event('membership.revoked', {
					company: 'c9',
					account: 's-max',
				}),
				event('membership.revoked', { company: 'c1', account: 's-9' }),
			])
		).toEqual({ applied: 2, ignored: 0, rejected: 0 });
		expect(await roleIn(org, max.id)).toBe('member');
	});
});

describe('the other events', () => {
	it('membership.role_changed sets the role', async () => {
		const max = await person('s-max');
		const org = await company('c1', { [max.id]: 'member' });
		await deliverOk([
			event('membership.role_changed', {
				company: 'c1',
				account: 's-max',
				role: 'admin',
			}),
		]);
		expect(await roleIn(org, max.id)).toBe('admin');
	});

	it('org.deleted takes everyone out of the org; a local org stays', async () => {
		const olga = await person('s-olga');
		const max = await person('s-max', true);
		const org = await company('c1', {
			[olga.id]: 'owner',
			[max.id]: 'member',
		});
		const teamId = await team(org, 't1', [max.id]);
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
				userId: max.id,
				role: 'owner',
				createdAt: new Date(),
			},
		});
		const space = await prisma.space.create({
			data: {
				organizationId: org,
				name: 'Store',
				mode: 'business',
				modules: [],
			},
		});
		await deliverOk([event('org.deleted', { company: 'c1' })]);
		expect(
			await prisma.member.count({ where: { organizationId: org } })
		).toBe(0);
		expect(await teamMembers(teamId)).toEqual([]);
		expect(await roleIn(local.id, max.id)).toBe('owner');
		expect(await prisma.space.count({ where: { id: space.id } })).toBe(1);
		expect(await prisma.organization.count({ where: { id: org } })).toBe(1);
		// Olga had nothing else: signed out; Max has private access.
		expect(await prisma.session.count({ where: { userId: olga.id } })).toBe(
			0
		);
		expect(await prisma.session.count({ where: { userId: max.id } })).toBe(
			1
		);
	});

	it.each(['account.suspended', 'account.deleted'])(
		'%s takes every company membership and ends the sessions; the user stays',
		async (type) => {
			const max = await person('s-max', true);
			await sessionOf(max.id, 'mobile');
			const c1 = await company('c1', { [max.id]: 'member' });
			const c2 = await company('c2', { [max.id]: 'admin' });
			await deliverOk([event(type, { account: 's-max' })]);
			expect(
				await prisma.member.count({
					where: { organizationId: { in: [c1, c2] } },
				})
			).toBe(0);
			expect(
				await prisma.session.count({ where: { userId: max.id } })
			).toBe(0);
			expect(await prisma.user.count({ where: { id: max.id } })).toBe(1);
		}
	);

	it('team.member_added joins an existing membership only, team.member_removed and team.deleted take it', async () => {
		const max = await person('s-max');
		const olga = await person('s-olga');
		const org = await company('c1', { [max.id]: 'member' });
		const r1 = await deliverOk([
			event('team.member_added', {
				company: 'c1',
				account: 's-max',
				team: 't1',
				team_name: 'Support',
			}),
			// Olga is no member of c1: nothing happens.
			event('team.member_added', {
				company: 'c1',
				account: 's-olga',
				team: 't1',
				team_name: 'Support',
			}),
		]);
		expect(r1.rejected).toBe(0);
		const local = await prisma.team.findFirstOrThrow({
			where: { organizationId: org },
		});
		expect(local.name).toBe('Support');
		expect(local.memberCount).toBe(1);
		expect(await teamMembers(local.id)).toEqual([max.id]);
		expect(olga.id).toBeDefined();

		await deliverOk([
			event('team.member_removed', {
				company: 'c1',
				account: 's-max',
				team: 't1',
			}),
		]);
		expect(await teamMembers(local.id)).toEqual([]);

		const t2 = await team(org, 't2', [max.id]);
		const store = await prisma.space.create({
			data: {
				organizationId: org,
				name: 'Store',
				mode: 'business',
				modules: [],
			},
		});
		await prisma.spaceGrant.create({
			data: { spaceId: store.id, teamId: t2, role: 'member' },
		});
		await deliverOk([event('team.deleted', { company: 'c1', team: 't2' })]);
		expect(await teamMembers(t2)).toEqual([]);
		expect(await roleIn(org, max.id)).toBe('member');
		expect(await prisma.space.count()).toBe(1);
	});

	it('org.suspended and org.resumed record the suspension of a company or a private account', async () => {
		const max = await person('s-max', true);
		const org = await company('c1', { [max.id]: 'member' });
		await deliverOk([
			event('org.suspended', { company: 'c1' }),
			event('org.suspended', { account: 's-max' }),
		]);
		expect(
			(
				await prisma.suspension.findMany({
					orderBy: { ownerKey: 'asc' },
				})
			).map((s) => s.ownerKey)
		).toEqual([`o:${org}`, `u:${max.id}`]);
		await deliverOk([event('org.resumed', { company: 'c1' })]);
		expect(
			(await prisma.suspension.findMany()).map((s) => s.ownerKey)
		).toEqual([`u:${max.id}`]);
		// Access stays: suspension is read-only, not removal.
		expect(await roleIn(org, max.id)).toBe('member');
	});
});

describe('membership.snapshot', () => {
	it('heals memberships and roles, plans and private access', async () => {
		const olga = await person('s-olga', true);
		const max = await person('s-max', false);
		const eve = await person('s-eve', false);
		const c1 = await company('c1', {
			[olga.id]: 'member',
			[max.id]: 'member',
		});
		// c2 does not book any more (not in the snapshot): untouched.
		const c2 = await company('c2', { [max.id]: 'admin' });
		const t1 = await team(c1, 't1', [max.id]);

		const res = await deliverOk([
			event('membership.snapshot', {
				memberships: [
					{ company: 'c1', account: 's-olga', role: 'admin' },
					// Not here yet: created with the next sign-in, not now.
					{ company: 'c1', account: 's-eve', role: 'member' },
				],
				companies: [
					{
						company: 'c1',
						plan: { key: 'pro', limits: { spaces: 5 } },
					},
				],
				private_accounts: ['s-eve'],
			}),
		]);
		expect(res).toEqual({ applied: 1, ignored: 0, rejected: 0 });
		expect(await roleIn(c1, olga.id)).toBe('admin');
		expect(await roleIn(c1, max.id)).toBeUndefined();
		expect(await roleIn(c1, eve.id)).toBeUndefined();
		expect(await teamMembers(t1)).toEqual([]);
		expect(await roleIn(c2, max.id)).toBe('admin');
		const flags = await prisma.user.findMany({
			select: { id: true, privateAccess: true },
		});
		expect(
			Object.fromEntries(flags.map((u) => [u.id, u.privateAccess]))
		).toEqual({
			[olga.id]: false,
			[max.id]: false,
			[eve.id]: true,
		});
		expect(
			await prisma.planLimit.findUnique({
				where: { ownerKey: `o:${c1}` },
			})
		).toMatchObject({ planKey: 'pro', limits: { spaces: 5 } });
		// Max keeps c2, Olga keeps c1: sessions stay.
		expect(await prisma.session.count()).toBe(3);

		// A later snapshot that drops Olga signs her out (no private access).
		await deliverOk([
			event('membership.snapshot', {
				memberships: [],
				companies: [{ company: 'c1', plan: null }],
				private_accounts: ['s-eve'],
			}),
		]);
		expect(await roleIn(c1, olga.id)).toBeUndefined();
		expect(await prisma.session.count({ where: { userId: olga.id } })).toBe(
			0
		);
		expect(
			await prisma.planLimit.count({ where: { ownerKey: `o:${c1}` } })
		).toBe(0);
	});

	it('lifts the suspension of the companies and private accounts it names', async () => {
		const olga = await person('s-olga');
		const eve = await person('s-eve');
		const c1 = await company('c1', { [olga.id]: 'member' });
		const c2 = await company('c2', {});
		const c3 = await company('c3', {});
		// `org.resumed` got lost; c3 still does not book.
		await prisma.suspension.createMany({
			data: [
				{ ownerKey: `o:${c1}` },
				{ ownerKey: `o:${c2}` },
				{ ownerKey: `o:${c3}` },
				{ ownerKey: `u:${olga.id}` },
				{ ownerKey: `u:${eve.id}` },
			],
		});
		await deliverOk([
			event('membership.snapshot', {
				memberships: [
					{ company: 'c1', account: 's-olga', role: 'member' },
				],
				companies: [{ company: 'c2' }],
				private_accounts: ['s-eve'],
			}),
		]);
		expect(
			(
				await prisma.suspension.findMany({
					orderBy: { ownerKey: 'asc' },
				})
			).map((s) => s.ownerKey)
		).toEqual([`o:${c3}`, `u:${olga.id}`]);
	});
});

describe('the change log', () => {
	const recorded = async () =>
		(await prisma.auditEvent.findMany({ orderBy: { id: 'asc' } })).map(
			(e) => {
				const words = auditWords({ ...e, hidden: false }, 'de');
				return `${e.scope} | ${words.person} | ${words.what.join('; ')}`;
			}
		);

	it('records whose access an event changed, once, for its own scope', async () => {
		const max = await person('max');
		const eva = await person('eva');
		const org = await company('c1', {
			[max.id]: 'member',
			[eva.id]: 'member',
		});
		await team(org, 't1', [max.id]);
		const space = await prisma.space.create({
			data: {
				organizationId: org,
				name: 'Lager',
				mode: 'business',
				modules: [],
			},
		});
		await prisma.spaceGrant.create({
			data: { spaceId: space.id, userId: max.id, role: 'viewer' },
		});
		const about = { company: 'c1', account: 'max' };
		const promoted = event('membership.role_changed', {
			...about,
			role: 'admin',
		});
		await deliverOk([promoted]);
		// Delivered again, and one that changes nothing.
		await deliverOk([promoted]);
		await deliverOk([
			event('membership.role_changed', { ...about, role: 'admin' }),
		]);
		const role = `o:${org} | WireCloud | max in der Organisation: Mitglied → Admin`;
		expect(await recorded()).toEqual([role]);
		await deliverOk([
			event('team.member_added', {
				company: 'c1',
				account: 'eva',
				team: 't1',
				team_name: 'Team t1',
			}),
			event('membership.revoked', about),
		]);
		expect(await recorded()).toEqual([
			role,
			`o:${org} | WireCloud | eva in das Team Team t1 aufgenommen`,
			`o:${org} | WireCloud | max aus der Organisation entfernt`,
			`o:${org} | WireCloud | max aus dem Team Team t1 entfernt`,
			`s:${space.id} | WireCloud | max: Zugriff entzogen`,
		]);
	});

	it('records what a snapshot and a deleted team change', async () => {
		const max = await person('max');
		const eva = await person('eva');
		const org = await company('c1', {
			[max.id]: 'member',
			[eva.id]: 'member',
		});
		await team(org, 't1', [eva.id]);
		const other = await company('c2', { [max.id]: 'member' });
		await deliverOk([
			event('team.deleted', { company: 'c1', team: 't1' }),
			event('membership.snapshot', {
				memberships: [
					{ company: 'c1', account: 'eva', role: 'owner' },
					{ company: 'c2', account: 'max', role: 'member' },
				],
			}),
		]);
		const seen = await recorded();
		expect(seen[0]).toBe(
			`o:${org} | WireCloud | eva aus dem Team Team t1 entfernt`
		);
		expect(seen.slice(1).sort()).toEqual(
			[
				`o:${org} | WireCloud | eva in der Organisation: Mitglied → Eigentümer`,
				`o:${org} | WireCloud | max aus der Organisation entfernt`,
			].sort()
		);
		expect(seen.join()).not.toContain(other);
	});
});

describe('chat clients', () => {
	beforeEach(resetMcp);

	/// A person who allowed a chat client, signed in as in the browser.
	async function chatting(sub: string, privateAccess = false) {
		const who = await person(sub, privateAccess);
		const cookie = who.headers.authorization.replace(
			'Bearer ',
			'wirestock.session_token='
		);
		return { ...who, tokens: await connectChat(app, cookie) };
	}
	const status = async (who: { tokens: { access_token: string } }) =>
		(await rpc(app, who.tokens.access_token)).statusCode;

	it.each(['account.suspended', 'account.deleted'])(
		'%s ends them at once, the refresh too',
		async (type) => {
			const olga = await chatting('s-olga', true);
			const max = await chatting('s-max', true);
			expect(await status(olga)).toBe(200);
			await deliverOk([event(type, { account: 's-olga' })]);
			expect(await status(olga)).toBe(401);
			expect(
				(await refresh(app, olga.tokens.refresh_token)).statusCode
			).toBe(400);
			expect(await status(max)).toBe(200);
		}
	);

	it('losing the last company ends them, losing one of two does not', async () => {
		const olga = await chatting('s-olga');
		await company('c1', { [olga.id]: 'member' });
		await company('c2', { [olga.id]: 'member' });
		const revoked = (company: string) =>
			event('membership.revoked', { company, account: 's-olga' });
		await deliverOk([revoked('c1')]);
		expect(await status(olga)).toBe(200);
		await deliverOk([revoked('c2')]);
		expect(await status(olga)).toBe(401);
	});

	it('a suspended company stays readable, as in the web app', async () => {
		const olga = await chatting('s-olga');
		await company('c1', { [olga.id]: 'owner' });
		await deliverOk([event('org.suspended', { company: 'c1' })]);
		expect(await status(olga)).toBe(200);
	});
});
