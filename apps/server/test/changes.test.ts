import { gunzipSync } from 'node:zlib';
import { beforeEach, describe, expect, it } from 'vitest';
import prisma from '../src/database.js';
import { env } from '../src/lib/env.js';
import { buildServer } from '../src/server.js';
import { resetDb } from './helpers/db.js';
import { signUpAndSignIn } from './helpers/session.js';
import { uuidv7 } from './helpers/uuid.js';

const app = buildServer();

type Auth = { token: string; userId: string };
type Changes = {
	cursor: string;
	hasMore: boolean;
	reload: boolean;
	movements: { id: string }[];
	stockItems: { id: string; quantity: string }[];
	locations: { id: string; name: string }[];
	products: { id: string; name: string }[];
	deletedLocationIds: string[];
	deletedProductIds: string[];
};
type Res = {
	data?: Record<string, unknown> | null;
	errors?: { extensions: { code: string } }[];
};

async function gql(
	auth: { token: string },
	query: string,
	variables: Record<string, unknown> = {}
) {
	const res = await app.inject({
		method: 'POST',
		url: '/graphql',
		headers: { authorization: `Bearer ${auth.token}` },
		payload: { query, variables },
	});
	return res.json<Res>();
}

const CHANGES = `query ($spaceId: ID!, $since: String, $movements: Boolean! = true) {
	changes(spaceId: $spaceId, since: $since, movements: $movements) {
		cursor hasMore reload
		movements { id }
		stockItems { id quantity }
		locations { id name }
		products { id name }
		deletedLocationIds deletedProductIds
	}
}`;
const CREATE_LOCATION = `mutation ($input: CreateLocationInput!) {
	createLocation(input: $input) { id }
}`;
const BOOK = `mutation ($input: BookingInput!) {
	book(input: $input) { movement { id product { id } } }
}`;

async function ok(auth: Auth, query: string, variables: object) {
	const res = await gql(auth, query, variables as Record<string, unknown>);
	expect(res.errors).toBeUndefined();
	return res.data!;
}

async function changes(
	auth: Auth,
	spaceId: string,
	since: string | null,
	movements?: boolean
) {
	return (await ok(auth, CHANGES, { spaceId, since, movements }))
		.changes as Changes;
}

async function setup() {
	const alice = await signUpAndSignIn(app, { email: 'alice@example.com' });
	const space = await prisma.space.create({
		data: {
			ownerUserId: alice.userId,
			name: 'Home',
			mode: 'household',
			modules: [],
		},
	});
	const spaceId = space.id;
	const location = async (name: string, parentId?: string) =>
		(
			(
				await ok(alice, CREATE_LOCATION, {
					input: { spaceId, parentId, name, type: 'room' },
				})
			).createLocation as { id: string }
		).id;
	const kitchen = await location('Kitchen');
	const fridge = await location('Fridge', kitchen);
	const receive = async (productName: string, locationId = fridge) =>
		(
			(
				await ok(alice, BOOK, {
					input: {
						movementId: uuidv7(),
						spaceId,
						type: 'receive',
						productName,
						locationId,
						quantity: '1',
					},
				})
			).book as { movement: { id: string } }
		).movement.id;
	return { alice, spaceId, kitchen, fridge, receive };
}

/// Master data written before the last sync; the cursor keeps a safety margin
/// for late commits, so the tests move existing rows out of it.
async function age() {
	for (const table of ['Location', 'Product', 'StockItem']) {
		await prisma.$executeRawUnsafe(
			`UPDATE \`${table}\` SET updatedAt = updatedAt - INTERVAL 1 HOUR`
		);
	}
}

const ids = (rows: { id: string }[]) => rows.map((r) => r.id).sort();

describe('changes', () => {
	beforeEach(resetDb);

	it('changes since null returns everything', async () => {
		const { alice, spaceId, kitchen, fridge, receive } = await setup();
		const movementId = await receive('Milch');
		const all = await changes(alice, spaceId, null);
		expect(all.hasMore).toBe(false);
		expect(typeof all.cursor).toBe('string');
		expect(all.movements).toEqual([{ id: movementId }]);
		expect(all.stockItems).toEqual([
			expect.objectContaining({ quantity: '1' }),
		]);
		expect(ids(all.locations)).toEqual([kitchen, fridge].sort());
		expect(all.products.map((p) => p.name)).toEqual(['Milch']);
		expect(all.deletedLocationIds).toEqual([]);
	});

	it('changes since a cursor returns only newer movements and edited master data', async () => {
		const { alice, spaceId, kitchen, receive } = await setup();
		await receive('Milch');
		const { cursor } = await changes(alice, spaceId, null);
		await age();
		await ok(
			alice,
			`mutation ($id: ID!, $input: UpdateLocationInput!) {
				updateLocation(id: $id, input: $input) { id }
			}`,
			{ id: kitchen, input: { name: 'Küche', revision: 1 } }
		);
		const brot = await receive('Brot', kitchen);
		const next = await changes(alice, spaceId, cursor);
		expect(next.movements).toEqual([{ id: brot }]);
		expect(next.locations).toEqual([{ id: kitchen, name: 'Küche' }]);
		expect(next.products.map((p) => p.name)).toEqual(['Brot']);
		expect(next.stockItems).toHaveLength(1);
		// Nothing new: nothing comes.
		const after = await changes(alice, spaceId, next.cursor);
		expect(after.movements).toEqual([]);
		const bad = await gql(alice, CHANGES, { spaceId, since: 'nope' });
		expect(bad.errors?.[0]?.extensions.code).toBe('VALIDATION');
	});

	it('brings the codes of labels once they are made', async () => {
		const { alice, spaceId, kitchen, fridge, receive } = await setup();
		await receive('Milch');
		await receive('Brot');
		const { cursor } = await changes(alice, spaceId, null);
		await age();
		const milk = await prisma.product.findFirstOrThrow({
			where: { name: 'Milch' },
		});
		const print = async (kind: string, id: string) =>
			(
				(
					await ok(
						alice,
						`mutation ($spaceId: ID!, $kind: LabelKind!, $ids: [ID!]!) {
							labels(spaceId: $spaceId, kind: $kind, ids: $ids) { url }
						}`,
						{ spaceId, kind, ids: [id] }
					)
				).labels as { url: string }[]
			)[0]!.url
				.split('/')
				.at(-1);
		const place = await print('location', fridge);
		const product = await print('product', milk.id);
		// Exactly the rows that got a code.
		const codes = `query ($spaceId: ID!, $since: String) {
			changes(spaceId: $spaceId, since: $since, movements: false) {
				locations { id labelCode } products { id labelCode }
			}
		}`;
		expect(await ok(alice, codes, { spaceId, since: cursor })).toEqual({
			changes: {
				locations: [{ id: fridge, labelCode: place }],
				products: [{ id: milk.id, labelCode: product }],
			},
		});
		// The database's clock may be in another time zone.
		const { updatedAt } = await prisma.location.findUniqueOrThrow({
			where: { id: fridge },
		});
		expect(Math.abs(Date.now() - updatedAt.getTime())).toBeLessThan(60_000);
		// Printed again they stay as they are.
		await age();
		await print('location', fridge);
		await print('product', milk.id);
		expect(await ok(alice, codes, { spaceId, since: cursor })).toEqual({
			changes: { locations: [], products: [] },
		});
		// One without a label says so; strangers get nothing.
		const all = await ok(alice, codes, { spaceId, since: null });
		expect(
			(
				all.changes as {
					locations: { id: string; labelCode: string | null }[];
				}
			).locations.find((l) => l.id === kitchen)?.labelCode
		).toBeNull();
		const bob = await signUpAndSignIn(app, { email: 'bob@example.com' });
		expect(
			(await gql(bob, codes, { spaceId, since: null })).errors?.[0]
				?.extensions.code
		).toBe('NOT_FOUND');
	});

	it('deleted locations appear in deletedLocationIds', async () => {
		const { alice, spaceId, kitchen, fridge } = await setup();
		const { cursor } = await changes(alice, spaceId, null);
		await age();
		await ok(
			alice,
			'mutation ($id: ID!) { deleteLocation(id: $id, revision: 1) }',
			{ id: kitchen }
		);
		const next = await changes(alice, spaceId, cursor);
		expect(next.deletedLocationIds.sort()).toEqual(
			[kitchen, fridge].sort()
		);
		expect(next.locations).toEqual([]);
	});

	it('hasMore pages through more than 500 movements', async () => {
		const { alice, spaceId, fridge, receive } = await setup();
		await receive('Milch');
		const product = await prisma.product.findFirstOrThrow();
		await prisma.movement.createMany({
			data: Array.from({ length: 500 }, () => ({
				id: uuidv7(),
				spaceId,
				type: 'receive' as const,
				productId: product.id,
				quantity: '0',
				toLocationId: fridge,
				userId: alice.userId,
				occurredAt: new Date(),
				payloadHash: 'x',
			})),
		});
		const first = await changes(alice, spaceId, null);
		expect(first.movements).toHaveLength(500);
		expect(first.hasMore).toBe(true);
		const second = await changes(alice, spaceId, first.cursor);
		expect(second.movements).toHaveLength(1);
		expect(second.hasMore).toBe(false);
		expect(
			new Set([...ids(first.movements), ...ids(second.movements)]).size
		).toBe(501);
	});

	it('a viewer may sync, a stranger not', async () => {
		const { spaceId } = await setup();
		const bob = await signUpAndSignIn(app, { email: 'bob@example.com' });
		const res = await gql(bob, CHANGES, { spaceId, since: null });
		expect(res.errors?.[0]?.extensions.code).toBe('NOT_FOUND');
		const short = await gql(bob, CHANGES, { spaceId, movements: false });
		expect(short.errors?.[0]?.extensions.code).toBe('NOT_FOUND');
		await prisma.spaceGrant.create({
			data: { spaceId, userId: bob.userId, role: 'viewer' },
		});
		expect((await changes(bob, spaceId, null)).locations).toHaveLength(2);
		expect(
			(await changes(bob, spaceId, null, false)).locations
		).toHaveLength(2);
	});

	it('a product a member just created comes without a reload, until they only look', async () => {
		const { spaceId } = await setup();
		const bob = await signUpAndSignIn(app, { email: 'bob@example.com' });
		const grant = await prisma.spaceGrant.create({
			data: { spaceId, userId: bob.userId, role: 'member' },
		});
		const { cursor } = await changes(bob, spaceId, null);
		const { createProduct } = await ok(
			bob,
			`mutation ($spaceId: ID!) {
				createProduct(spaceId: $spaceId, input: { name: "Winkel" }) { id }
			}`,
			{ spaceId }
		);
		const { id } = createProduct as { id: string };
		const next = await changes(bob, spaceId, cursor);
		expect(next.reload).toBe(false);
		expect(ids(next.products)).toEqual([id]);
		await prisma.spaceGrant.update({
			where: { id: grant.id },
			data: { role: 'viewer' },
		});
		expect(await changes(bob, spaceId, next.cursor)).toMatchObject({
			reload: true,
			products: [],
		});
	});

	it('without movements everything else comes at once, the cursor skips them', async () => {
		const { alice, spaceId, fridge, receive } = await setup();
		await receive('Milch');
		const product = await prisma.product.findFirstOrThrow();
		await prisma.movement.createMany({
			data: Array.from({ length: 600 }, () => ({
				id: uuidv7(),
				spaceId,
				type: 'receive' as const,
				productId: product.id,
				quantity: '0',
				toLocationId: fridge,
				userId: alice.userId,
				occurredAt: new Date(),
				payloadHash: 'x',
			})),
		});
		const all = await changes(alice, spaceId, null, false);
		expect(all).toMatchObject({
			movements: [],
			hasMore: false,
			reload: false,
			stockItems: [{ quantity: '1' }],
			products: [{ name: 'Milch' }],
		});
		const brot = await receive('Brot');
		const next = await changes(alice, spaceId, all.cursor);
		expect(ids(next.movements)).toEqual([brot]);
		await age();
		await receive('Brot');
		const short = await changes(alice, spaceId, next.cursor, false);
		expect(short.movements).toEqual([]);
		expect(short.stockItems).toHaveLength(1);
		// Without new bookings the cursor stays where it is.
		const same = await changes(alice, spaceId, short.cursor);
		expect(same.movements).toEqual([]);
	});

	it('tells a viewer to load again when they see other spaces', async () => {
		const { alice, spaceId } = await setup();
		const bob = await signUpAndSignIn(app, { email: 'bob@example.com' });
		const cellar = await prisma.space.create({
			data: {
				ownerUserId: alice.userId,
				name: 'Cellar',
				mode: 'household',
				modules: [],
			},
		});
		const share = (id: string) =>
			prisma.spaceGrant.create({
				data: { spaceId: id, userId: bob.userId, role: 'viewer' },
			});
		await share(spaceId);
		const first = await changes(bob, spaceId, null, false);
		const again = await changes(bob, spaceId, first.cursor, false);
		expect(again.reload).toBe(false);
		const grant = await share(cellar.id);
		const more = await changes(bob, spaceId, again.cursor, false);
		expect(more.reload).toBe(true);
		expect((await changes(bob, spaceId, null, false)).reload).toBe(false);
		await prisma.spaceGrant.delete({ where: { id: grant.id } });
		expect((await changes(bob, spaceId, more.cursor, false)).reload).toBe(
			true
		);
	});

	it('sends a product that stock elsewhere made visible', async () => {
		const { alice, spaceId } = await setup();
		const bob = await signUpAndSignIn(app, { email: 'bob@example.com' });
		const owner = { ownerUserId: alice.userId };
		const [cellar, attic] = await Promise.all(
			['Cellar', 'Attic'].map((name) =>
				prisma.space.create({
					data: {
						...owner,
						name,
						mode: 'household',
						modules: [],
						locations: { create: { name: 'Shelf', type: 'shelf' } },
					},
					include: { locations: true },
				})
			)
		);
		await prisma.spaceGrant.createMany({
			data: [spaceId, cellar!.id].map((id) => ({
				spaceId: id,
				userId: bob.userId,
				role: 'viewer' as const,
			})),
		});
		const old = new Date('2020-01-01');
		const [seen, hidden] = await Promise.all(
			['Seen', 'Hidden'].map((name) =>
				prisma.product.create({
					data: {
						...owner,
						name,
						searchText: name.toLowerCase(),
						updatedAt: old,
					},
				})
			)
		);
		const { cursor } = await changes(bob, spaceId, null, false);
		for (const [space, product] of [
			[cellar!, seen!],
			[attic!, hidden!],
		] as const)
			await prisma.stockItem.create({
				data: {
					spaceId: space.id,
					productId: product.id,
					locationId: space.locations[0]!.id,
					quantity: '1',
				},
			});
		const next = await changes(bob, spaceId, cursor, false);
		expect(next).toMatchObject({
			reload: false,
			stockItems: [],
			products: [{ name: 'Seen' }],
		});
		expect(next.products).toHaveLength(1);
	});

	it('a large answer to the app is compressed, one to a browser is not', async () => {
		const { alice, spaceId } = await setup();
		await prisma.product.createMany({
			data: Array.from({ length: 1000 }, (_, i) => ({
				ownerUserId: alice.userId,
				name: `Schraube ${i}`,
				searchText: `schraube ${i}`,
			})),
		});
		const ask = (headers: object, query = CHANGES) =>
			app.inject({
				method: 'POST',
				url: '/graphql',
				headers: { 'accept-encoding': 'gzip, deflate, br', ...headers },
				payload: { query, variables: { spaceId } },
			});
		const bearer = { authorization: `Bearer ${alice.token}` };
		const small = await ask(bearer);
		expect(small.headers['content-encoding']).toBe('gzip');
		expect(Number(small.headers['content-length'])).toBe(
			small.rawPayload.length
		);
		const whole = await ask({ ...bearer, 'accept-encoding': 'identity' });
		expect(whole.headers['content-encoding']).toBeUndefined();
		expect(small.rawPayload.length).toBeLessThan(
			whole.rawPayload.length / 2
		);
		const { data } = JSON.parse(
			gunzipSync(small.rawPayload).toString()
		) as { data: { changes: Changes } };
		expect(data.changes.products).toHaveLength(1000);

		const browser = await ask({
			cookie: alice.cookie,
			origin: new URL(env.PUBLIC_URL).origin,
		});
		expect(browser.json<Res>().data).toBeTruthy();
		expect(browser.headers['content-encoding']).toBeUndefined();
		const short = await ask(bearer, 'query { me { id } }');
		expect(short.headers['content-encoding']).toBeUndefined();
	});
});
