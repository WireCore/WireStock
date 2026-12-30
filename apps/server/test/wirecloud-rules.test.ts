import { createHmac, randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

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
import { auth } from '../src/lib/auth.js';
import { env } from '../src/lib/env.js';
import { buildServer } from '../src/server.js';
import { resetDb } from './helpers/db.js';
import { uuidv7 } from './helpers/uuid.js';

const app = buildServer();

type Person = { id: string; headers: { authorization: string } };

/// A WireCloud person with a live app session (the sign-in itself is tested
/// in wirecloud-signin).
async function person(name: string, privateAccess: boolean): Promise<Person> {
	const user = await prisma.user.create({
		data: {
			id: randomUUID(),
			name,
			email: `${name}@example.com`,
			emailVerified: true,
			privateAccess,
		},
	});
	const ctx = await auth.$context;
	const session = await ctx.internalAdapter.createSession(user.id);
	const signature = createHmac('sha256', env.BETTER_AUTH_SECRET)
		.update(session.token)
		.digest('base64');
	return {
		id: user.id,
		headers: {
			authorization: `Bearer ${session.token}.${encodeURIComponent(signature)}`,
		},
	};
}

async function gql(
	who: Person,
	query: string,
	variables: Record<string, unknown> = {}
) {
	const res = await app.inject({
		method: 'POST',
		url: '/graphql',
		headers: who.headers,
		payload: { query, variables },
	});
	return res.json<{
		data?: Record<string, unknown>;
		errors?: { extensions: { code: string; reason?: string } }[];
	}>();
}

const failure = (res: Awaited<ReturnType<typeof gql>>) =>
	res.errors?.[0]?.extensions;

const CREATE_SPACE = `mutation ($input: CreateSpaceInput!) { createSpace(input: $input) { id } }`;

/// An organization (as the contract creates it) with members `userId → role`.
async function org(id: string, members: Record<string, string>) {
	await prisma.organization.create({
		data: { id, name: `Org ${id}`, slug: id, createdAt: new Date() },
	});
	for (const [userId, role] of Object.entries(members)) {
		await prisma.member.create({
			data: {
				id: randomUUID(),
				organizationId: id,
				userId,
				role,
				createdAt: new Date(),
			},
		});
	}
}

const plugin = (who: Person, path: string, body: Record<string, unknown>) =>
	app.inject({
		method: 'POST',
		url: `/api/auth/organization/${path}`,
		headers: { ...who.headers, origin: env.PUBLIC_URL },
		payload: body,
	});

beforeEach(async () => {
	(env as { AUTH_MODE: string }).AUTH_MODE = 'wirecloud';
	await resetDb();
});

describe('personal spaces need private access', () => {
	it('creating one without it is A-FORBIDDEN PRIVATE_ACCESS', async () => {
		const olga = await person('olga', false);
		const res = await gql(olga, CREATE_SPACE, {
			input: { name: 'Home', mode: 'household' },
		});
		expect(failure(res)).toMatchObject({
			code: 'A-FORBIDDEN',
			reason: 'PRIVATE_ACCESS',
		});
		expect(await prisma.space.count()).toBe(0);
	});

	it('with private access it works', async () => {
		const olga = await person('olga', true);
		const res = await gql(olga, CREATE_SPACE, {
			input: { name: 'Home', mode: 'household' },
		});
		expect(res.errors).toBeUndefined();
	});

	it('without private access an organization space is still created by its admin', async () => {
		const olga = await person('olga', false);
		await org('acme', { [olga.id]: 'owner' });
		const res = await gql(olga, CREATE_SPACE, {
			input: { name: 'Store', mode: 'business', organizationId: 'acme' },
		});
		expect(res.errors).toBeUndefined();
	});

	it('local mode keeps creating them', async () => {
		(env as { AUTH_MODE: string }).AUTH_MODE = 'local';
		const olga = await person('olga', false);
		const res = await gql(olga, CREATE_SPACE, {
			input: { name: 'Home', mode: 'household' },
		});
		expect(res.errors).toBeUndefined();
	});
});

describe('a personal space of a person without private access', () => {
	async function suspendedSpace() {
		const olga = await person('olga', true);
		const created = await gql(olga, CREATE_SPACE, {
			input: { name: 'Home', mode: 'business' },
		});
		const spaceId = (created.data?.createSpace as { id: string }).id;
		const product = await gql(
			olga,
			`mutation ($s: ID!) { createProduct(spaceId: $s, input: { name: "Rice" }) { id } }`,
			{ s: spaceId }
		);
		const productId = (product.data?.createProduct as { id: string }).id;
		await prisma.user.update({
			where: { id: olga.id },
			data: { privateAccess: false },
		});
		return { olga, spaceId, productId };
	}

	const WRITES: [
		string,
		string,
		(ids: Record<string, string>) => Record<string, unknown>,
	][] = [
		[
			'updateSpace',
			`mutation ($s: ID!) { updateSpace(id: $s, input: { name: "X" }) { id } }`,
			({ s }) => ({ s }),
		],
		[
			'deleteSpace',
			`mutation ($s: ID!) { deleteSpace(id: $s) }`,
			({ s }) => ({ s }),
		],
		[
			'createProduct',
			`mutation ($s: ID!) { createProduct(spaceId: $s, input: { name: "Beans" }) { id } }`,
			({ s }) => ({ s }),
		],
		[
			'updateProduct',
			`mutation ($s: ID!, $p: ID!) { updateProduct(spaceId: $s, id: $p, input: { name: "X", revision: 1 }) { id } }`,
			({ s, p }) => ({ s, p }),
		],
		[
			'book',
			`mutation ($i: BookingInput!) { book(input: $i) { __typename } }`,
			({ s, p }) => ({
				i: {
					movementId: uuidv7(),
					spaceId: s,
					type: 'receive',
					productId: p,
					quantity: '1',
				},
			}),
		],
		[
			'setProductSetting',
			`mutation ($s: ID!, $p: ID!) { setProductSetting(spaceId: $s, productId: $p, input: { minQuantity: "1", revision: 0 }) { revision } }`,
			({ s, p }) => ({ s, p }),
		],
		[
			'markAlmostEmpty',
			`mutation ($s: ID!, $p: ID!) { markAlmostEmpty(spaceId: $s, productId: $p) { id } }`,
			({ s, p }) => ({ s, p }),
		],
		[
			'importRows',
			`mutation ($i: ImportRowsInput!) { importRows(input: $i) { line } }`,
			({ s }) => ({
				i: {
					importId: uuidv7(),
					spaceId: s,
					rows: [{ line: 1, name: 'Milk' }],
				},
			}),
		],
		[
			'startCount',
			`mutation ($id: ID!, $s: ID!) { startCount(id: $id, spaceId: $s, locationIds: [$id]) { id } }`,
			({ s }) => ({ id: uuidv7(), s }),
		],
		[
			'createLocation',
			`mutation ($i: CreateLocationInput!) { createLocation(input: $i) { id } }`,
			({ s }) => ({
				i: { spaceId: s, name: 'Pantry', type: 'room' },
			}),
		],
		[
			'addShoppingItem',
			`mutation ($i: AddShoppingItemInput!) { addShoppingItem(input: $i) { id } }`,
			({ s }) => ({ i: { id: uuidv7(), spaceId: s, name: 'Milk' } }),
		],
		[
			'shareSpace',
			`mutation ($s: ID!) { shareSpace(spaceId: $s, input: { email: "olga@example.com", role: viewer }) { grant { id } } }`,
			({ s }) => ({ s }),
		],
	];

	it.each(WRITES)(
		'%s answers WC-SUS PRIVATE_ACCESS',
		async (_n, query, vars) => {
			const { olga, spaceId, productId } = await suspendedSpace();
			const res = await gql(
				olga,
				query,
				vars({ s: spaceId, p: productId })
			);
			expect(failure(res)).toMatchObject({
				code: 'WC-SUS',
				reason: 'PRIVATE_ACCESS',
			});
		}
	);

	it('a running stock count stays as it is', async () => {
		const { olga, spaceId, productId } = await suspendedSpace();
		const id = randomUUID();
		const { places } = await prisma.countSession.create({
			data: {
				id,
				space: { connect: { id: spaceId } },
				startedById: olga.id,
				startedAt: new Date(),
				wholeSpace: true,
				places: {
					create: {
						root: true,
						location: {
							create: { spaceId, name: 'Shelf', type: 'shelf' },
						},
					},
				},
			},
			include: { places: true },
		});
		const input = {
			id: uuidv7(),
			countId: id,
			productId,
			locationId: places[0]!.locationId,
			quantity: '1',
		};
		for (const [query, vars] of [
			[
				'mutation ($input: CountLineInput!) { countLine(input: $input) { id } }',
				{ input },
			],
			...['submit', 'reopen', 'close', 'cancel'].map(
				(step) =>
					[
						`mutation ($id: ID!) { ${step}Count(id: $id, revision: 1) { id } }`,
						{ id },
					] as const
			),
		] as const)
			expect([
				query,
				failure(await gql(olga, query, vars)),
			]).toMatchObject([
				query,
				{ code: 'WC-SUS', reason: 'PRIVATE_ACCESS' },
			]);
		expect(await prisma.countSession.findFirst()).toMatchObject({
			status: 'running',
			revision: 1,
		});
	});

	it('file upload answers 409 WC-SUS', async () => {
		const { olga, spaceId } = await suspendedSpace();
		const boundary = 'x';
		const res = await app.inject({
			method: 'POST',
			url: `/api/v1/files?spaceId=${spaceId}`,
			headers: {
				...olga.headers,
				'content-type': `multipart/form-data; boundary=${boundary}`,
			},
			payload: `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\nContent-Type: image/png\r\n\r\nabc\r\n--${boundary}--\r\n`,
		});
		expect(res.statusCode).toBe(409);
		expect(res.json()).toMatchObject({ code: 'WC-SUS' });
	});

	it('reads and the CSV export stay allowed', async () => {
		const { olga, spaceId } = await suspendedSpace();
		const read = await gql(
			olga,
			`query ($s: ID!) { space(id: $s) { id } products(spaceId: $s, take: 10, skip: 0) { id } spaceGrants(spaceId: $s) { id } spaceInvites(spaceId: $s) { id } lookupCode(spaceId: $s, code: "123") { existsInCatalog } }`,
			{ s: spaceId }
		);
		expect(read.errors).toBeUndefined();
		const csv = await app.inject({
			method: 'GET',
			url: `/api/v1/spaces/${spaceId}/export/products.csv`,
			headers: olga.headers,
		});
		expect(csv.statusCode).toBe(200);
	});

	it('a space shared with someone is read-only for them too', async () => {
		const { spaceId } = await suspendedSpace();
		const max = await person('max', false);
		await prisma.spaceGrant.create({
			data: { id: randomUUID(), spaceId, userId: max.id, role: 'member' },
		});
		const res = await gql(
			max,
			`mutation ($i: AddShoppingItemInput!) { addShoppingItem(input: $i) { id } }`,
			{ i: { id: uuidv7(), spaceId, name: 'Milk' } }
		);
		expect(failure(res)).toMatchObject({ code: 'WC-SUS' });
	});

	it('an organization space of the same person is not affected', async () => {
		const olga = await person('olga', false);
		await org('acme', { [olga.id]: 'owner' });
		const space = await prisma.space.create({
			data: {
				organizationId: 'acme',
				name: 'Store',
				mode: 'business',
				modules: [],
			},
		});
		const res = await gql(
			olga,
			`mutation ($s: ID!) { createProduct(spaceId: $s, input: { name: "Beans" }) { id } }`,
			{ s: space.id }
		);
		expect(res.errors).toBeUndefined();
	});

	it('local mode: no guard', async () => {
		const { olga, spaceId } = await suspendedSpace();
		(env as { AUTH_MODE: string }).AUTH_MODE = 'local';
		const res = await gql(
			olga,
			`mutation ($s: ID!) { createProduct(spaceId: $s, input: { name: "Beans" }) { id } }`,
			{ s: spaceId }
		);
		expect(res.errors).toBeUndefined();
	});
});

describe('space sharing', () => {
	const SHARE = `mutation ($s: ID!, $i: ShareSpaceInput!) { shareSpace(spaceId: $s, input: $i) { grant { id } invite { id } } }`;

	it('an existing user gets a grant, an unknown e-mail is refused', async () => {
		const olga = await person('olga', true);
		await person('max', false);
		const space = await gql(olga, CREATE_SPACE, {
			input: { name: 'Home', mode: 'household' },
		});
		const s = (space.data?.createSpace as { id: string }).id;
		const ok = await gql(olga, SHARE, {
			s,
			i: { email: 'max@example.com', role: 'viewer' },
		});
		expect(ok.errors).toBeUndefined();
		const unknown = await gql(olga, SHARE, {
			s,
			i: { email: 'nobody@example.com', role: 'viewer' },
		});
		expect(failure(unknown)).toMatchObject({
			code: 'A-FORBIDDEN',
			reason: 'WIRECLOUD',
		});
		expect(await prisma.spaceInvite.count()).toBe(0);
	});

	it('a team of the owning organization gets a grant', async () => {
		const olga = await person('olga', false);
		await org('acme', { [olga.id]: 'owner' });
		await prisma.team.create({
			data: {
				id: 't1',
				name: 'Crew',
				organizationId: 'acme',
				createdAt: new Date(),
			},
		});
		const space = await prisma.space.create({
			data: {
				organizationId: 'acme',
				name: 'Store',
				mode: 'business',
				modules: [],
			},
		});
		const res = await gql(olga, SHARE, {
			s: space.id,
			i: { teamId: 't1', role: 'member' },
		});
		expect(res.errors).toBeUndefined();
	});

	it('local mode: an unknown e-mail is invited', async () => {
		const olga = await person('olga', true);
		const space = await gql(olga, CREATE_SPACE, {
			input: { name: 'Home', mode: 'household' },
		});
		(env as { AUTH_MODE: string }).AUTH_MODE = 'local';
		const res = await gql(olga, SHARE, {
			s: (space.data?.createSpace as { id: string }).id,
			i: { email: 'nobody@example.com', role: 'viewer' },
		});
		expect(res.errors).toBeUndefined();
		expect(await prisma.spaceInvite.count()).toBe(1);
	});
});

describe('organisations are read-only', () => {
	async function acme() {
		const olga = await person('olga', true);
		const max = await person('max', true);
		await org('acme', { [olga.id]: 'owner', [max.id]: 'member' });
		await prisma.team.create({
			data: {
				id: 't1',
				name: 'Crew',
				organizationId: 'acme',
				createdAt: new Date(),
			},
		});
		await prisma.teamMember.create({
			data: { id: randomUUID(), teamId: 't1', userId: max.id },
		});
		// Not the last team: the plugin refuses that one itself.
		await prisma.team.create({
			data: {
				id: 't2',
				name: 'Other',
				organizationId: 'acme',
				createdAt: new Date(),
			},
		});
		// Some endpoints want an active organization before anything else.
		await prisma.session.updateMany({
			data: { activeOrganizationId: 'acme' },
		});
		return { olga, max };
	}

	it('every change through the plugin is A-FORBIDDEN WIRECLOUD', async () => {
		const { olga, max } = await acme();
		const member = await prisma.member.findFirstOrThrow({
			where: { userId: max.id },
		});
		const invitation = await prisma.invitation.create({
			data: {
				id: randomUUID(),
				organizationId: 'acme',
				email: 'a@example.com',
				role: 'member',
				status: 'pending',
				expiresAt: new Date(Date.now() + 86_400_000),
				inviterId: olga.id,
			},
		});
		const calls: [Person, string, Record<string, unknown>][] = [
			[olga, 'create', { name: 'New', slug: 'new' }],
			[olga, 'update', { organizationId: 'acme', data: { name: 'X' } }],
			[olga, 'delete', { organizationId: 'acme' }],
			[
				olga,
				'invite-member',
				{
					organizationId: 'acme',
					email: 'a@example.com',
					role: 'member',
				},
			],
			[
				olga,
				'update-member-role',
				{ organizationId: 'acme', memberId: member.id, role: 'admin' },
			],
			[
				olga,
				'remove-member',
				{ organizationId: 'acme', memberIdOrEmail: member.id },
			],
			[olga, 'cancel-invitation', { invitationId: invitation.id }],
			[max, 'leave', { organizationId: 'acme' }],
			[olga, 'create-team', { organizationId: 'acme', name: 'New' }],
			[
				olga,
				'update-team',
				{ organizationId: 'acme', teamId: 't1', data: { name: 'X' } },
			],
			[olga, 'remove-team', { organizationId: 'acme', teamId: 't1' }],
			[olga, 'add-team-member', { teamId: 't1', userId: max.id }],
			[olga, 'remove-team-member', { teamId: 't1', userId: max.id }],
		];
		for (const [who, path, body] of calls) {
			const res = await plugin(who, path, body);
			expect(res.statusCode, path + res.body).toBe(403);
			expect(res.json(), path).toMatchObject({ reason: 'WIRECLOUD' });
		}
		expect(await prisma.organization.count()).toBe(1);
		expect(await prisma.member.count()).toBe(2);
		expect(await prisma.team.count()).toBe(2);
		expect(await prisma.invitation.count()).toBe(1);
	});

	it('the delete hook never reaches the catalog', async () => {
		const { olga } = await acme();
		await prisma.product.create({
			data: {
				id: randomUUID(),
				organizationId: 'acme',
				name: 'Beans',
				baseUnit: 'Stück',
				searchText: 'beans',
			},
		});
		await plugin(olga, 'delete', { organizationId: 'acme' });
		expect(await prisma.product.count()).toBe(1);
	});

	it('local mode: the plugin works as before', async () => {
		const { olga, max } = await acme();
		(env as { AUTH_MODE: string }).AUTH_MODE = 'local';
		const res = await plugin(olga, 'create', { name: 'New', slug: 'new' });
		expect(res.statusCode).toBe(200);
		const team = await plugin(olga, 'create-team', {
			organizationId: 'acme',
			name: 'New',
		});
		expect(team.statusCode).toBe(200);
		const leave = await plugin(max, 'leave', { organizationId: 'acme' });
		expect(leave.statusCode, leave.body).toBe(200);
	});
});

describe('what the web needs to know', () => {
	const ME = '{ me { privateAccess } }';
	const SPACES = '{ spaces { id name readOnlyReason } }';

	it('me.privateAccess follows the user in wirecloud mode', async () => {
		const olga = await person('olga', true);
		const max = await person('max', false);
		expect((await gql(olga, ME)).data).toEqual({
			me: { privateAccess: true },
		});
		expect((await gql(max, ME)).data).toEqual({
			me: { privateAccess: false },
		});
	});

	it('me.privateAccess is true in local mode', async () => {
		const max = await person('max', false);
		(env as { AUTH_MODE: string }).AUTH_MODE = 'local';
		expect((await gql(max, ME)).data).toEqual({
			me: { privateAccess: true },
		});
	});

	it('space.readOnlyReason names why a space is read-only', async () => {
		const olga = await person('olga', false);
		await org('acme', { [olga.id]: 'owner' });
		await org('gone', { [olga.id]: 'owner' });
		await prisma.suspension.create({ data: { ownerKey: 'o:gone' } });
		for (const [name, organizationId, ownerUserId] of [
			['Org', 'acme', null],
			['Suspended', 'gone', null],
			['Mine', null, olga.id],
		] as const) {
			await prisma.space.create({
				data: {
					id: uuidv7(),
					name,
					mode: 'household',
					modules: [],
					organizationId,
					ownerUserId,
					grants: {
						create: {
							id: randomUUID(),
							userId: olga.id,
							role: 'manager',
						},
					},
				},
			});
		}
		const res = await gql(olga, SPACES);
		const byName = Object.fromEntries(
			(
				res.data!.spaces as {
					name: string;
					readOnlyReason: string | null;
				}[]
			).map((s) => [s.name, s.readOnlyReason])
		);
		expect(byName).toEqual({
			Org: null,
			Suspended: 'SUSPENDED',
			Mine: 'PRIVATE_ACCESS',
		});
	});
});
