import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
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
import prisma from '../src/database.js';
import { env } from '../src/lib/env.js';
import { ensureBucket } from './helpers/bucket.js';
import { buildServer } from '../src/server.js';
import { clearWcpdCache, searchByGtin } from '../src/services/WcpdClient.js';
import { resetDb } from './helpers/db.js';
import { signUpAndSignIn } from './helpers/session.js';

const app = buildServer();
const GTIN = '4006381333931';

type Auth = { token: string; userId: string };
type Res = {
	data?: { lookupCode: Lookup };
	errors?: { extensions: { code: string } }[];
};
type Lookup = {
	product: { id: string; name: string } | null;
	suggestion: {
		name: string;
		manufacturer: string | null;
		gtin: string;
		wcpdProductId: string;
		imageUrl: string | null;
	} | null;
	existsInCatalog: boolean;
};

const LOOKUP = `query ($spaceId: ID!, $code: String!) {
	lookupCode(spaceId: $spaceId, code: $code) {
		product { id name }
		suggestion { name manufacturer gtin wcpdProductId imageUrl }
		existsInCatalog
	}
}`;

async function lookup(auth: Auth, spaceId: string, code = GTIN) {
	const res = await app.inject({
		method: 'POST',
		url: '/graphql',
		headers: { authorization: `Bearer ${auth.token}` },
		payload: { query: LOOKUP, variables: { spaceId, code } },
	});
	return res.json<Res>();
}

async function space(owner: Auth, name = 'Home') {
	const s = await prisma.space.create({
		data: {
			ownerUserId: owner.userId,
			name,
			mode: 'household',
			modules: [],
		},
	});
	return s.id;
}

async function product(owner: Auth, name: string, code: string) {
	return prisma.product.create({
		data: {
			ownerUserId: owner.userId,
			name,
			searchText: name,
			codes: { create: [{ code, ownerKey: `u:${owner.userId}` }] },
		},
	});
}

// A fake WCPD: counts calls, answers like `POST /products/search`.
const wcpd = Fastify();
let calls = 0;
let mode: 'ok' | 'slow' | 'slowImage' = 'ok';
wcpd.post('/products/search', async (req) => {
	calls++;
	if (mode === 'slow') await new Promise((r) => setTimeout(r, 10_000));
	const { gtin } = req.body as { gtin: string };
	return gtin === GTIN
		? [
				{
					id: 'w-1',
					gtin,
					name: 'Nutella',
					Manufacturer: { name: 'Ferrero' },
					Files: FILES,
				},
			]
		: gtin === SPACED
			? [
					{
						id: 'w-2',
						gtin,
						name: '  Drehtabak 30g ',
						Manufacturer: { name: ' Pöschl ' },
					},
				]
			: gtin === LONG
				? [
						{
							id: 'w-4',
							gtin,
							name: 'n'.repeat(300),
							Manufacturer: { name: 'm'.repeat(300) },
						},
					]
				: [];
});
const LONG = '4000000000010';
const SPACED = '42487661';
const IMAGE = '11111111-1111-4111-8111-111111111111';
const TEXT_FILE = '22222222-2222-4222-8222-222222222222';
const file = (id: string, kind: string, is_main: boolean, type: string) => ({
	kind,
	is_main,
	File: { id, type },
});
const FILES = [
	file('0', 'DATASHEET', true, 'application/pdf'),
	file('1', 'IMAGE', false, 'image/jpeg'),
	file(IMAGE, 'IMAGE', true, 'image/jpeg'),
];
wcpd.get('/products', async (req) => {
	calls++;
	expect(req.query).toMatchObject({ take: '6', files: '1' });
	return [
		{ id: 'w-1', gtin: GTIN, name: ' Nutella 450 g', Files: FILES },
		{ id: 'w-3', gtin: '4000000000003', name: 'Nutella Biscuits' },
	];
});
wcpd.get<{ Params: { id: string } }>(
	'/files/:id/binary',
	async (req, reply) => {
		if (mode === 'slowImage') await new Promise((r) => setTimeout(r, 2500));
		if (req.params.id === TEXT_FILE) return reply.send('no image');
		if (req.params.id !== IMAGE) return reply.code(404).send();
		return reply.send(
			await sharp({
				create: {
					width: 400,
					height: 200,
					channels: 3,
					background: '#c00',
				},
			})
				.jpeg()
				.toBuffer()
		);
	}
);

const originalUrl = env.WCPD_URL;

describe('lookupCode', () => {
	beforeAll(async () => {
		await ensureBucket();
		await wcpd.listen({ port: 0, host: '127.0.0.1' });
	});
	afterAll(async () => {
		env.WCPD_URL = originalUrl;
		wcpd.server.closeAllConnections();
		await wcpd.close();
	});
	beforeEach(async () => {
		await resetDb();
		clearWcpdCache();
		calls = 0;
		mode = 'ok';
		env.WCPD_URL = `http://127.0.0.1:${(wcpd.server.address() as { port: number }).port}`;
	});

	it('known code returns the own product without calling WCPD', async () => {
		const alice = await signUpAndSignIn(app, { email: 'a@example.com' });
		const home = await space(alice);
		const p = await product(alice, 'Eigene Nuss', GTIN);
		const res = await lookup(alice, home, `4006381 333931`);
		expect(res.data!.lookupCode).toMatchObject({
			product: { id: p.id },
			suggestion: null,
			existsInCatalog: true,
		});
		expect(calls).toBe(0);
	});

	it('unknown code returns the WCPD suggestion', async () => {
		const alice = await signUpAndSignIn(app, { email: 'a@example.com' });
		const home = await space(alice);
		const res = await lookup(alice, home);
		expect(res.data!.lookupCode).toEqual({
			product: null,
			suggestion: {
				name: 'Nutella',
				manufacturer: 'Ferrero',
				gtin: GTIN,
				wcpdProductId: 'w-1',
				imageUrl: `/api/v1/wcpd/images/${IMAGE}`,
			},
			existsInCatalog: false,
		});
		const none = await lookup(alice, home, '123');
		expect(none.data!.lookupCode.suggestion).toBeNull();
	});

	it('trims the WCPD name and manufacturer', async () => {
		const alice = await signUpAndSignIn(app, { email: 'a@example.com' });
		const home = await space(alice);
		const res = await lookup(alice, home, SPACED);
		expect(res.data!.lookupCode.suggestion).toMatchObject({
			name: 'Drehtabak 30g',
			manufacturer: 'Pöschl',
		});
	});

	it('WCPD timeout returns no suggestion within 5 s', async () => {
		const alice = await signUpAndSignIn(app, { email: 'a@example.com' });
		const home = await space(alice);
		mode = 'slow';
		const start = Date.now();
		const res = await lookup(alice, home);
		expect(Date.now() - start).toBeLessThan(5000);
		expect(res.data!.lookupCode.suggestion).toBeNull();
	}, 10_000);

	it('without WCPD_URL only the own catalog is searched', async () => {
		const alice = await signUpAndSignIn(app, { email: 'a@example.com' });
		const home = await space(alice);
		env.WCPD_URL = undefined;
		const res = await lookup(alice, home);
		expect(res.data!.lookupCode.suggestion).toBeNull();
		expect(calls).toBe(0);
	});

	it('cache avoids a second WCPD call', async () => {
		const alice = await signUpAndSignIn(app, { email: 'a@example.com' });
		const home = await space(alice);
		await lookup(alice, home);
		const again = await lookup(alice, home);
		expect(again.data!.lookupCode.suggestion?.name).toBe('Nutella');
		expect(calls).toBe(1);
	});

	it('never keeps "nothing found", keeps a hit for a day', async () => {
		const now = Date.now();
		const at = vi.spyOn(Date, 'now');
		try {
			at.mockReturnValue(now);
			await searchByGtin('123');
			await searchByGtin('123');
			expect(calls).toBe(2);
			await searchByGtin(GTIN);
			at.mockReturnValue(now + 23 * 60 * 60 * 1000);
			await searchByGtin(GTIN);
			expect(calls).toBe(3);
			at.mockReturnValue(now + 25 * 60 * 60 * 1000);
			expect((await searchByGtin(GTIN))[0]?.name).toBe('Nutella');
			expect(calls).toBe(4);
		} finally {
			at.mockRestore();
		}
	});

	it('a code of an invisible product exists in the catalog without a suggestion', async () => {
		const alice = await signUpAndSignIn(app, { email: 'a@example.com' });
		const bob = await signUpAndSignIn(app, { email: 'b@example.com' });
		await space(alice, 'Home');
		const shared = await space(alice, 'Shared');
		await prisma.spaceGrant.create({
			data: { spaceId: shared, userId: bob.userId, role: 'member' },
		});
		await product(alice, 'Eigene Nuss', GTIN);
		const res = await lookup(bob, shared);
		expect(res.data!.lookupCode).toEqual({
			product: null,
			suggestion: null,
			existsInCatalog: true,
		});
		expect(calls).toBe(0);
	});

	it('names the unit of a hidden product so that the pack is booked', async () => {
		const alice = await signUpAndSignIn(app, { email: 'a@example.com' });
		const bob = await signUpAndSignIn(app, { email: 'b@example.com' });
		const shared = await space(alice, 'Shared');
		await prisma.spaceGrant.create({
			data: { spaceId: shared, userId: bob.userId, role: 'member' },
		});
		const nut = await product(alice, 'Eigene Nuss', GTIN);
		const ownerKey = `u:${alice.userId}`;
		const unit = await prisma.productUnit.create({
			data: {
				productId: nut.id,
				name: 'Karton',
				factor: 24,
				codes: {
					create: ['BOX', 'SECRET'].map((code) => ({
						code,
						ownerKey,
						productId: nut.id,
					})),
				},
			},
		});
		const res = await gql(
			bob,
			`query ($spaceId: ID!, $code: String!) { lookupCode(spaceId: $spaceId, code: $code) {
				product { id } unit { id name factor codes } existsInCatalog
			} }`,
			{ spaceId: shared, code: 'BOX' }
		);
		expect(res.data!.lookupCode).toEqual({
			product: null,
			unit: { id: unit.id, name: 'Karton', factor: '24', codes: ['BOX'] },
			existsInCatalog: true,
		});
		const shelf = await prisma.location.create({
			data: { spaceId: shared, name: 'Shelf', type: 'shelf' },
		});
		const booked = await gql(
			bob,
			`mutation ($input: BookingInput!) { book(input: $input) { movement { quantity unitName } } }`,
			{
				input: {
					movementId: randomUUID(),
					spaceId: shared,
					type: 'receive',
					code: 'BOX',
					locationId: shelf.id,
					quantity: '2',
					unitId: unit.id,
					unitFactor: '24',
				},
			}
		);
		expect(booked.data!.book).toEqual({
			movement: { quantity: '48', unitName: 'Karton' },
		});
	});

	it('links a product to the WCPD, filling only what is empty', async () => {
		await ensureBucket();
		const alice = await signUpAndSignIn(app, { email: 'a@example.com' });
		const home = await space(alice);
		const plain = await product(alice, 'Nusscreme', 'own');
		const LINK = `mutation ($spaceId: ID!, $id: ID!, $input: LinkProductInput!) {
			linkProductToWcpd(spaceId: $spaceId, id: $id, input: $input) {
				name manufacturer codes imageUrl wcpdProductId
			}
		}`;
		const link = (id: string, input: object = {}) =>
			gql(alice, LINK, {
				spaceId: home,
				id,
				input: { gtin: GTIN, wcpdProductId: 'w-1', ...input },
			});
		const first = (await link(plain.id)).data!
			.linkProductToWcpd as unknown as object;
		expect(first).toEqual({
			name: 'Nusscreme',
			manufacturer: 'Ferrero',
			codes: [GTIN, 'own'],
			imageUrl: expect.stringContaining('/thumb'),
			wcpdProductId: 'w-1',
		});
		// Again, now with the name: nothing else changes.
		await prisma.product.update({
			where: { id: plain.id },
			data: { manufacturer: 'Meiner' },
		});
		expect(
			(await link(plain.id, { takeName: true })).data!.linkProductToWcpd
		).toEqual({
			...first,
			name: 'Nutella',
			manufacturer: 'Meiner',
		});
		// The change log has each link with what it changed.
		expect(
			(
				await prisma.auditEvent.findMany({
					where: { targetId: plain.id, action: 'update' },
					orderBy: { id: 'asc' },
				})
			).map((e) => Object.keys(e.after as object).sort())
		).toEqual([['code', 'manufacturer', 'wcpdProductId'], ['name']]);
		expect(await prisma.file.count()).toBe(1);
		expect(
			await prisma.product.findUnique({ where: { id: plain.id } })
		).toMatchObject({ searchText: 'nutella\nmeiner' });

		const other = await product(alice, 'Andere', 'x');
		const reason = async (work: ReturnType<typeof link>) =>
			(await work).errors?.[0]?.extensions;
		expect(await reason(link(other.id))).toEqual({
			code: 'VALIDATION',
			reason: 'CODE_TAKEN',
		});
		expect(
			await reason(link(other.id, { wcpdProductId: 'other' }))
		).toEqual({ code: 'VALIDATION', reason: 'WCPD_GONE' });
		expect(
			await prisma.product.findUnique({ where: { id: other.id } })
		).toMatchObject({ revision: 1, wcpdProductId: null });
		// Another link stays unless the caller wants it replaced.
		await prisma.product.update({
			where: { id: plain.id },
			data: { wcpdProductId: 'w-old' },
		});
		expect(await reason(link(plain.id))).toEqual({
			code: 'VALIDATION',
			reason: 'ALREADY_LINKED',
		});
		expect(
			(
				await prisma.product.findUniqueOrThrow({
					where: { id: plain.id },
				})
			).wcpdProductId
		).toBe('w-old');
		expect(
			(await link(plain.id, { replace: true })).data!.linkProductToWcpd
		).toMatchObject({ wcpdProductId: 'w-1' });
		// To link, the search also shows what the catalog has already.
		const all = await gql(
			alice,
			`query ($spaceId: ID!) { searchProductDatabase(spaceId: $spaceId, search: "Nutella", includeKnown: true) { gtin } }`,
			{ spaceId: home }
		);
		expect(all.data!.searchProductDatabase).toHaveLength(2);
	});

	it('a late picture does not get in the way of the next save', async () => {
		await ensureBucket();
		const alice = await signUpAndSignIn(app, { email: 'a@example.com' });
		const home = await space(alice);
		const { id } = await product(alice, 'Nusscreme', 'own');
		mode = 'slowImage';
		const linked = await gql(
			alice,
			`mutation ($spaceId: ID!, $id: ID!, $input: LinkProductInput!) {
				linkProductToWcpd(spaceId: $spaceId, id: $id, input: $input) { imageUrl revision }
			}`,
			{ spaceId: home, id, input: { gtin: GTIN, wcpdProductId: 'w-1' } }
		);
		const { imageUrl, revision } = linked.data!
			.linkProductToWcpd as unknown as {
			imageUrl: string | null;
			revision: number;
		};
		expect(imageUrl).toBeNull();
		await vi.waitFor(
			async () =>
				expect(
					await prisma.product.count({
						where: { id, imageFileId: { not: null } },
					})
				).toBe(1),
			{ timeout: 5000, interval: 100 }
		);
		const saved = await gql(
			alice,
			`mutation ($spaceId: ID!, $id: ID!, $input: UpdateProductInput!) {
				updateProduct(spaceId: $spaceId, id: $id, input: $input) { name imageUrl }
			}`,
			{ spaceId: home, id, input: { name: 'Neu', revision } }
		);
		expect(saved.errors).toBeUndefined();
		expect(saved.data!.updateProduct).toEqual({
			name: 'Neu',
			imageUrl: expect.any(String),
		});
	}, 15_000);

	it('cuts names of the WCPD that are too long', async () => {
		const [hit] = await searchByGtin(LONG);
		expect(hit!.name).toHaveLength(255);
		expect(hit!.manufacturer).toHaveLength(255);
	});

	const gql = async (
		auth: Auth,
		query: string,
		variables: Record<string, unknown>
	) =>
		(
			await app.inject({
				method: 'POST',
				url: '/graphql',
				headers: { authorization: `Bearer ${auth.token}` },
				payload: { query, variables },
			})
		).json<{
			data?: Record<string, never>;
			errors?: { extensions: { code: string } }[];
		}>();
	const SEARCH = `query ($spaceId: ID!, $search: String!) {
		searchProductDatabase(spaceId: $spaceId, search: $search) {
			name gtin imageUrl
		}
	}`;

	it('searches the WCPD by name, without products of the catalog', async () => {
		const alice = await signUpAndSignIn(app, { email: 'a@example.com' });
		const home = await space(alice);
		const biscuits = {
			name: 'Nutella Biscuits',
			gtin: '4000000000003',
			imageUrl: null,
		};
		const short = await gql(alice, SEARCH, { spaceId: home, search: 'nu' });
		expect(short.data!.searchProductDatabase).toEqual([]);
		expect(calls).toBe(0);
		const all = await gql(alice, SEARCH, {
			spaceId: home,
			search: 'nutella',
		});
		expect(all.data!.searchProductDatabase).toEqual([
			{
				name: 'Nutella 450 g',
				gtin: GTIN,
				imageUrl: `/api/v1/wcpd/images/${IMAGE}`,
			},
			biscuits,
		]);
		await product(alice, 'Eigene Nuss', GTIN);
		const rest = await gql(alice, SEARCH, {
			spaceId: home,
			search: 'nutella',
		});
		expect(rest.data!.searchProductDatabase).toEqual([biscuits]);
	});

	it('serves WCPD pictures as small previews to signed-in users only', async () => {
		const alice = await signUpAndSignIn(app, { email: 'a@example.com' });
		const get = (id: string, auth = true) =>
			app.inject({
				url: `/api/v1/wcpd/images/${id}`,
				headers: auth
					? { authorization: `Bearer ${alice.token}` }
					: undefined,
			});
		const ok = await get(IMAGE);
		expect(ok.statusCode).toBe(200);
		expect(ok.headers['content-type']).toBe('image/webp');
		expect((await sharp(ok.rawPayload).metadata()).width).toBe(160);
		expect((await get(IMAGE, false)).statusCode).toBe(401);
		expect((await get(TEXT_FILE)).statusCode).toBe(400);
		expect((await get(randomUUID())).statusCode).toBe(404);
		expect((await get('..%2F..%2Fproducts')).statusCode).toBe(404);
	});

	it('booking an unknown code takes picture and manufacturer from the WCPD', async () => {
		const alice = await signUpAndSignIn(app, { email: 'a@example.com' });
		const home = await space(alice);
		const shelf = await prisma.location.create({
			data: { spaceId: home, name: 'Shelf', type: 'room' },
		});
		const book = (code: string, productName: string) =>
			gql(
				alice,
				`mutation ($input: BookingInput!) {
					book(input: $input) { movement { id } }
				}`,
				{
					input: {
						movementId: randomUUID(),
						spaceId: home,
						type: 'receive',
						code,
						productName,
						locationId: shelf.id,
						quantity: '1',
					},
				}
			);
		expect((await book(GTIN, 'Mein Aufstrich')).errors).toBeUndefined();
		const p = await prisma.product.findFirstOrThrow({
			where: { ownerUserId: alice.userId },
		});
		expect(p).toMatchObject({
			name: 'Mein Aufstrich',
			manufacturer: 'Ferrero',
			wcpdProductId: 'w-1',
		});
		expect(p.imageFileId).toBeTruthy();
		expect(p.searchText).toContain('ferrero');
		// A picture of the user's own is never replaced.
		await prisma.product.update({
			where: { id: p.id },
			data: { imageFileId: 'own' },
		});
		await book(GTIN, 'Mein Aufstrich');
		expect(
			await prisma.product.findUniqueOrThrow({ where: { id: p.id } })
		).toMatchObject({ imageFileId: 'own' });
		// Unknown to the WCPD: the booking works all the same.
		expect((await book('999', 'Schraube')).errors).toBeUndefined();
	});

	it('a viewer may not look up codes', async () => {
		const alice = await signUpAndSignIn(app, { email: 'a@example.com' });
		const bob = await signUpAndSignIn(app, { email: 'b@example.com' });
		const shared = await space(alice);
		await prisma.spaceGrant.create({
			data: { spaceId: shared, userId: bob.userId, role: 'viewer' },
		});
		const res = await lookup(bob, shared);
		expect(res.errors?.[0]?.extensions.code).toBe('A-FORBIDDEN');
		const search = await gql(bob, SEARCH, {
			spaceId: shared,
			search: 'nutella',
		});
		expect(search.errors?.[0]?.extensions.code).toBe('A-FORBIDDEN');
	});
});
