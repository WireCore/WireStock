import { createHmac, randomUUID } from 'node:crypto';
import { CreateBucketCommand, HeadBucketCommand } from '@aws-sdk/client-s3';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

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
	process.env.WIRECLOUD_PLAN_LIMITS = '1';
});

// A test can hold `putObject` back to see what the upload holds meanwhile.
const slow = vi.hoisted(() => ({ gate: null as Promise<void> | null }));
vi.mock('../src/lib/storage.js', async (importOriginal) => {
	const actual =
		await importOriginal<typeof import('../src/lib/storage.js')>();
	return {
		...actual,
		putObject: async (...args: Parameters<typeof actual.putObject>) => {
			await slow.gate;
			return actual.putObject(...args);
		},
	};
});

import prisma from '../src/database.js';
import { auth } from '../src/lib/auth.js';
import { env } from '../src/lib/env.js';
import { s3Client } from '../src/lib/storage.js';
import { lockCatalog } from '../src/services/ProductService.js';
import { buildServer } from '../src/server.js';
import { resetDb } from './helpers/db.js';
import { uuidv7 } from './helpers/uuid.js';
import sharp from 'sharp';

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
		errors?: { extensions: Record<string, unknown> }[];
	}>();
}

const failure = (res: Awaited<ReturnType<typeof gql>>) =>
	res.errors?.[0]?.extensions;

const mutable = env as { AUTH_MODE: string; WIRECLOUD_PLAN_LIMITS: boolean };

const CREATE_SPACE = `mutation ($input: CreateSpaceInput!) { createSpace(input: $input) { id } }`;
const CREATE_PRODUCT = `mutation ($s: ID!, $n: String!) { createProduct(spaceId: $s, input: { name: $n }) { id } }`;
const SHARE = `mutation ($s: ID!, $i: ShareSpaceInput!) { shareSpace(spaceId: $s, input: $i) { grant { id } } }`;
const BOOK = `mutation ($i: BookingInput!) { book(input: $i) { __typename } }`;

const limit = (ownerKey: string, limits: Record<string, number>) =>
	prisma.planLimit.upsert({
		where: { ownerKey },
		create: { ownerKey, planKey: 'p', limits },
		update: { limits },
	});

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

const orgSpace = (organizationId: string, name = 'Store') =>
	prisma.space.create({
		data: { organizationId, name, mode: 'business', modules: [] },
	});

async function upload(who: Person, spaceId: string, content: Buffer) {
	const boundary = 'xBOUNDARYx';
	return app.inject({
		method: 'POST',
		url: `/api/v1/files?spaceId=${spaceId}`,
		headers: {
			...who.headers,
			'content-type': `multipart/form-data; boundary=${boundary}`,
		},
		payload: Buffer.concat([
			Buffer.from(
				`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\nContent-Type: image/png\r\n\r\n`
			),
			content,
			Buffer.from(`\r\n--${boundary}--\r\n`),
		]),
	});
}

beforeAll(async () => {
	const client = s3Client();
	try {
		await client.send(new HeadBucketCommand({ Bucket: env.S3_BUCKET }));
	} catch {
		await client.send(new CreateBucketCommand({ Bucket: env.S3_BUCKET }));
	}
});

beforeEach(async () => {
	mutable.AUTH_MODE = 'wirecloud';
	mutable.WIRECLOUD_PLAN_LIMITS = true;
	await resetDb();
});

const refused = (
	res: Awaited<ReturnType<typeof gql>>,
	key: string,
	max: number
) => expect(failure(res)).toMatchObject({ code: 'WC-LIM', limit: key, max });

describe('plan limits', () => {
	it('spaces: exactly at the limit is refused, one below works', async () => {
		const olga = await person('olga', true);
		await limit(`u:${olga.id}`, { spaces: 2 });
		const make = () =>
			gql(olga, CREATE_SPACE, {
				input: { name: 'S', mode: 'household' },
			});
		expect((await make()).errors).toBeUndefined();
		expect((await make()).errors).toBeUndefined();
		refused(await make(), 'spaces', 2);
		expect(await prisma.space.count()).toBe(2);
	});

	it('spaces of an organization count for the organization', async () => {
		const olga = await person('olga', true);
		await org('acme', { [olga.id]: 'owner' });
		await limit('o:acme', { spaces: 1 });
		const input = { name: 'S', mode: 'business', organizationId: 'acme' };
		expect(
			(await gql(olga, CREATE_SPACE, { input })).errors
		).toBeUndefined();
		refused(await gql(olga, CREATE_SPACE, { input }), 'spaces', 1);
		// her private spaces are another owner
		expect(
			(
				await gql(olga, CREATE_SPACE, {
					input: { name: 'P', mode: 'household' },
				})
			).errors
		).toBeUndefined();
	});

	it('products: at the limit is refused, deleted ones do not count', async () => {
		const olga = await person('olga', true);
		await org('acme', { [olga.id]: 'owner' });
		await limit('o:acme', { products: 2 });
		const space = await orgSpace('acme');
		const make = (n: string) =>
			gql(olga, CREATE_PRODUCT, { s: space.id, n });
		const first = await make('A');
		expect(first.errors).toBeUndefined();
		expect((await make('B')).errors).toBeUndefined();
		refused(await make('C'), 'products', 2);
		await prisma.product.update({
			where: { id: (first.data?.createProduct as { id: string }).id },
			data: { deletedAt: new Date() },
		});
		expect((await make('C')).errors).toBeUndefined();
	});

	it('products: a booking with a free-text name is limited too, an existing name is not', async () => {
		const olga = await person('olga', true);
		await org('acme', { [olga.id]: 'owner' });
		await limit('o:acme', { products: 1 });
		const space = await orgSpace('acme');
		const loc = await prisma.location.create({
			data: { spaceId: space.id, name: 'Shelf', type: 'room' },
		});
		const book = (productName: string) =>
			gql(olga, BOOK, {
				i: {
					movementId: uuidv7(),
					spaceId: space.id,
					type: 'receive',
					locationId: loc.id,
					productName,
					quantity: '1',
				},
			});
		expect((await book('Rice')).errors).toBeUndefined();
		expect((await book('rice')).errors).toBeUndefined();
		refused(await book('Beans'), 'products', 1);
		expect(await prisma.product.count()).toBe(1);
	});

	it('products: an import reports the lines above the limit and leaves them out', async () => {
		const olga = await person('olga', true);
		await org('acme', { [olga.id]: 'owner' });
		await limit('o:acme', { products: 2 });
		const space = await orgSpace('acme');
		await gql(olga, CREATE_PRODUCT, { s: space.id, n: 'A' });
		const rows = ['B', 'C', 'A', 'b'].map((name, line) => ({
			line,
			name,
			category: 'x',
		}));
		const seen = await gql(
			olga,
			`query ($s: ID!, $rows: [ImportRowInput!]!) { importPreview(spaceId: $s, rows: $rows) { productsLeft rows { reason } } }`,
			{ s: space.id, rows }
		);
		expect(seen.data?.importPreview).toEqual({
			productsLeft: 1,
			rows: [null, 'LIMIT', null, null].map((reason) => ({ reason })),
		});
		const done = await gql(
			olga,
			`mutation ($i: ImportRowsInput!) { importRows(input: $i) { outcome } }`,
			{ i: { importId: randomUUID(), spaceId: space.id, rows } }
		);
		expect(done.data?.importRows).toEqual(
			['created', 'failed', 'added', 'skipped'].map((outcome) => ({
				outcome,
			}))
		);
		expect(await prisma.product.count()).toBe(2);
	});

	it('members: distinct people and teams granted on the owner spaces', async () => {
		const olga = await person('olga', true);
		await person('max', false);
		await person('eva', false);
		await org('acme', { [olga.id]: 'owner' });
		for (const email of ['max', 'eva']) {
			await prisma.member.create({
				data: {
					id: randomUUID(),
					organizationId: 'acme',
					userId: (
						await prisma.user.findUniqueOrThrow({
							where: { email: `${email}@example.com` },
						})
					).id,
					role: 'member',
					createdAt: new Date(),
				},
			});
		}
		await prisma.team.create({
			data: {
				id: 't1',
				name: 'Crew',
				organizationId: 'acme',
				createdAt: new Date(),
			},
		});
		await limit('o:acme', { members: 2 });
		const a = await orgSpace('acme', 'A');
		const b = await orgSpace('acme', 'B');
		const share = (s: string, i: Record<string, string>) =>
			gql(olga, SHARE, { s, i: { role: 'viewer', ...i } });
		expect(
			(await share(a.id, { email: 'max@example.com' })).errors
		).toBeUndefined();
		// the same person on another space is not a new member
		expect(
			(await share(b.id, { email: 'max@example.com' })).errors
		).toBeUndefined();
		// a role change is no growth
		expect(
			(await share(a.id, { email: 'max@example.com', role: 'member' }))
				.errors
		).toBeUndefined();
		expect((await share(a.id, { teamId: 't1' })).errors).toBeUndefined();
		refused(await share(a.id, { email: 'eva@example.com' }), 'members', 2);
		expect(await prisma.spaceGrant.count()).toBe(3);
	});

	it('storage_mb: exactly at the limit still works, beyond is 409 WC-LIM', async () => {
		const olga = await person('olga', true);
		const space = await prisma.space.create({
			data: {
				ownerUserId: olga.id,
				name: 'S',
				mode: 'household',
				modules: [],
			},
		});
		const png = await sharp({
			create: { width: 8, height: 8, channels: 3, background: '#c00' },
		})
			.png()
			.toBuffer();
		mutable.WIRECLOUD_PLAN_LIMITS = false;
		const probe = await upload(olga, space.id, png);
		expect(probe.statusCode, probe.body).toBe(200);
		const { size, id } = await prisma.file.findFirstOrThrow();
		await prisma.file.delete({ where: { id } });
		mutable.WIRECLOUD_PLAN_LIMITS = true;
		await limit(`u:${olga.id}`, { storage_mb: 1 });
		await prisma.file.create({
			data: {
				ownerKey: `u:${olga.id}`,
				key: 'files/x',
				thumbKey: 'files/x.thumb.webp',
				mime: 'image/png',
				size: 1024 * 1024 - size,
				sha256: 'x',
				createdById: olga.id,
			},
		});
		expect((await upload(olga, space.id, png)).statusCode).toBe(200);
		const over = await upload(olga, space.id, png);
		expect(over.statusCode).toBe(409);
		expect(over.json()).toEqual({
			code: 'WC-LIM',
			limit: 'storage_mb',
			max: 1,
		});
		expect(await prisma.file.count()).toBe(2);
	});

	it('an upload does not hold the catalog lock while it writes to S3', async () => {
		const olga = await person('olga', true);
		await limit(`u:${olga.id}`, { storage_mb: 5 });
		const space = await prisma.space.create({
			data: {
				ownerUserId: olga.id,
				name: 'S',
				mode: 'household',
				modules: [],
			},
		});
		const png = await sharp({
			create: { width: 8, height: 8, channels: 3, background: '#c00' },
		})
			.png()
			.toBuffer();
		let release = () => {};
		slow.gate = new Promise<void>((resolve) => (release = resolve));
		try {
			const pending = upload(olga, space.id, png);
			await new Promise((resolve) => setTimeout(resolve, 500));
			// would wait for the lock (and time out) while the upload holds it
			await prisma.$transaction((tx) => lockCatalog(tx, `u:${olga.id}`), {
				timeout: 2000,
				maxWait: 2000,
			});
			release();
			expect((await pending).statusCode).toBe(200);
		} finally {
			release();
			slow.gate = null;
		}
	});

	it('a negative or non-numeric limit is unlimited', async () => {
		const olga = await person('olga', true);
		await limit(`u:${olga.id}`, { spaces: -1, products: 'x' as never });
		const res = await gql(olga, CREATE_SPACE, {
			input: { name: 'S', mode: 'household' },
		});
		expect(res.errors).toBeUndefined();
	});

	it('existing data above a lowered limit stays readable and editable', async () => {
		const olga = await person('olga', true);
		await org('acme', { [olga.id]: 'owner' });
		const space = await orgSpace('acme');
		const made = await gql(olga, CREATE_PRODUCT, { s: space.id, n: 'A' });
		await gql(olga, CREATE_PRODUCT, { s: space.id, n: 'B' });
		await limit('o:acme', { products: 1, spaces: 0 });
		const read = await gql(
			olga,
			`query ($s: ID!) { products(spaceId: $s, take: 10, skip: 0) { id } }`,
			{ s: space.id }
		);
		expect(read.errors).toBeUndefined();
		const edit = await gql(
			olga,
			`mutation ($s: ID!, $p: ID!) { updateProduct(spaceId: $s, id: $p, input: { name: "A2", revision: 1 }) { id } }`,
			{ s: space.id, p: (made.data?.createProduct as { id: string }).id }
		);
		expect(edit.errors).toBeUndefined();
		refused(
			await gql(olga, CREATE_PRODUCT, { s: space.id, n: 'C' }),
			'products',
			1
		);
	});

	it('a missing key, no row, the flag off and local mode are unlimited', async () => {
		const olga = await person('olga', true);
		const make = () =>
			gql(olga, CREATE_SPACE, {
				input: { name: 'S', mode: 'household' },
			});
		expect((await make()).errors).toBeUndefined();
		await limit(`u:${olga.id}`, { products: 0, modules: 1 });
		expect((await make()).errors).toBeUndefined();
		await limit(`u:${olga.id}`, { spaces: 0 });
		mutable.WIRECLOUD_PLAN_LIMITS = false;
		expect((await make()).errors).toBeUndefined();
		mutable.WIRECLOUD_PLAN_LIMITS = true;
		mutable.AUTH_MODE = 'local';
		expect((await make()).errors).toBeUndefined();
	});
});

describe('suspension', () => {
	async function suspendedOrg() {
		const olga = await person('olga', true);
		await org('acme', { [olga.id]: 'owner' });
		const space = await orgSpace('acme');
		const product = await prisma.product.create({
			data: { organizationId: 'acme', name: 'Rice', searchText: 'rice' },
		});
		const loc = await prisma.location.create({
			data: { spaceId: space.id, name: 'Shelf', type: 'room' },
		});
		await prisma.suspension.create({ data: { ownerKey: 'o:acme' } });
		return { olga, space, product, loc };
	}

	it('an organization: reads and export work, booking and product writes are WC-SUS SUSPENDED', async () => {
		const { olga, space, product, loc } = await suspendedOrg();
		const read = await gql(
			olga,
			`query ($s: ID!) { space(id: $s) { id } products(spaceId: $s, take: 10, skip: 0) { id } lookupCode(spaceId: $s, code: "123") { existsInCatalog } }`,
			{ s: space.id }
		);
		expect(read.errors).toBeUndefined();
		const csv = await app.inject({
			method: 'GET',
			url: `/api/v1/spaces/${space.id}/export/products.csv`,
			headers: olga.headers,
		});
		expect(csv.statusCode).toBe(200);
		const book = await gql(olga, BOOK, {
			i: {
				movementId: uuidv7(),
				spaceId: space.id,
				type: 'receive',
				productId: product.id,
				locationId: loc.id,
				quantity: '1',
			},
		});
		expect(failure(book)).toMatchObject({
			code: 'WC-SUS',
			reason: 'SUSPENDED',
		});
		const make = await gql(olga, CREATE_PRODUCT, { s: space.id, n: 'X' });
		expect(failure(make)).toMatchObject({
			code: 'WC-SUS',
			reason: 'SUSPENDED',
		});
		const mk = await gql(olga, CREATE_SPACE, {
			input: { name: 'N', mode: 'business', organizationId: 'acme' },
		});
		expect(failure(mk)).toMatchObject({
			code: 'WC-SUS',
			reason: 'SUSPENDED',
		});
	});

	it('a private owner: writes are WC-SUS SUSPENDED, also for a granted member', async () => {
		const olga = await person('olga', true);
		const max = await person('max', false);
		const space = await prisma.space.create({
			data: {
				ownerUserId: olga.id,
				name: 'Home',
				mode: 'household',
				modules: [],
				grants: { create: { userId: max.id, role: 'member' } },
			},
		});
		await prisma.suspension.create({ data: { ownerKey: `u:${olga.id}` } });
		const item = (who: Person) =>
			gql(
				who,
				`mutation ($i: AddShoppingItemInput!) { addShoppingItem(input: $i) { id } }`,
				{
					i: { id: uuidv7(), spaceId: space.id, name: 'Milk' },
				}
			);
		expect(failure(await item(olga))).toMatchObject({
			reason: 'SUSPENDED',
		});
		expect(failure(await item(max))).toMatchObject({
			code: 'WC-SUS',
			reason: 'SUSPENDED',
		});
		const upl = await upload(olga, space.id, Buffer.from('abc'));
		expect(upl.statusCode).toBe(409);
		expect(upl.json()).toMatchObject({
			code: 'WC-SUS',
			reason: 'SUSPENDED',
		});
	});

	it('resumed or local mode: writes work again', async () => {
		const { olga, space } = await suspendedOrg();
		mutable.AUTH_MODE = 'local';
		expect(
			(await gql(olga, CREATE_PRODUCT, { s: space.id, n: 'X' })).errors
		).toBeUndefined();
		mutable.AUTH_MODE = 'wirecloud';
		await prisma.suspension.deleteMany();
		expect(
			(await gql(olga, CREATE_PRODUCT, { s: space.id, n: 'Y' })).errors
		).toBeUndefined();
	});
});
