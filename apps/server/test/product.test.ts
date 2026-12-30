import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import prisma from '../src/database.js';
import { buildServer } from '../src/server.js';
import {
	findOrCreateByName,
	findProduct,
	listProducts,
	ownerWhere,
} from '../src/services/ProductService.js';
import { resetDb } from './helpers/db.js';
import { signUpAndSignIn } from './helpers/session.js';

const app = buildServer();

type P = { id: string; name: string; revision: number; codes: string[] };
type Res = {
	data?: Record<string, unknown>;
	errors?: {
		extensions: { code: string; current?: unknown; reason?: string };
	}[];
};
type Auth = { token: string; userId: string };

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

const codeOf = (res: Res) => res.errors?.[0]?.extensions.code;

const FIELDS = 'id name category tags baseUnit codes imageUrl revision';
const CREATE = `mutation ($spaceId: ID!, $input: CreateProductInput!) {
	createProduct(spaceId: $spaceId, input: $input) { ${FIELDS} }
}`;
const UPDATE = `mutation ($spaceId: ID!, $id: ID!, $input: UpdateProductInput!) {
	updateProduct(spaceId: $spaceId, id: $id, input: $input) { ${FIELDS} }
}`;
const DELETE = `mutation ($spaceId: ID!, $id: ID!, $revision: Int!) {
	deleteProduct(spaceId: $spaceId, id: $id, revision: $revision)
}`;
const ADD_CODE = `mutation ($spaceId: ID!, $id: ID!, $code: String!) {
	addProductCode(spaceId: $spaceId, id: $id, code: $code) { ${FIELDS} }
}`;
const REMOVE_CODE = `mutation ($spaceId: ID!, $id: ID!, $code: String!) {
	removeProductCode(spaceId: $spaceId, id: $id, code: $code) { ${FIELDS} }
}`;
const LIST = `query ($spaceId: ID!, $search: String, $take: Int) {
	products(spaceId: $spaceId, search: $search, take: $take) { ${FIELDS} }
}`;
const ONE = `query ($spaceId: ID!, $id: ID!) {
	product(spaceId: $spaceId, id: $id) { ${FIELDS} }
}`;
const BY_CODE = `query ($spaceId: ID!, $code: String!) {
	productByCode(spaceId: $spaceId, code: $code) { ${FIELDS} }
}`;

const user = (email: string) => signUpAndSignIn(app, { email });

async function privateSpace(owner: Auth, name = 'Home') {
	const space = await prisma.space.create({
		data: {
			ownerUserId: owner.userId,
			name,
			mode: 'household',
			modules: [],
		},
	});
	return space.id;
}

async function grant(
	spaceId: string,
	who: Auth,
	role: 'viewer' | 'member' | 'manager'
) {
	await prisma.spaceGrant.create({
		data: { spaceId, userId: who.userId, role },
	});
}

async function create(
	auth: Auth,
	spaceId: string,
	input: Record<string, unknown>
): Promise<P> {
	const res = await gql(auth, CREATE, { spaceId, input });
	expect(res.errors).toBeUndefined();
	return res.data!.createProduct as P;
}

const names = (res: Res) =>
	(res.data?.products as P[] | undefined)?.map((p) => p.name);

describe('products', () => {
	beforeEach(resetDb);

	it('catalog is shared across spaces of the same owner', async () => {
		const alice = await user('alice@example.com');
		const home = await privateSpace(alice, 'Home');
		const cellar = await privateSpace(alice, 'Cellar');
		const milk = await create(alice, home, { name: 'Milch' });
		expect(milk).toMatchObject({
			baseUnit: 'Stück',
			tags: [],
			codes: [],
			imageUrl: null,
			revision: 1,
		});
		expect(names(await gql(alice, LIST, { spaceId: cellar }))).toEqual([
			'Milch',
		]);
		const one = await gql(alice, ONE, { spaceId: cellar, id: milk.id });
		expect(one.data?.product).toMatchObject({ id: milk.id });
		// A manager by grant of another space of alice sees the whole catalog too.
		const bob = await user('bob@example.com');
		await grant(cellar, bob, 'manager');
		expect(names(await gql(bob, LIST, { spaceId: cellar }))).toEqual([
			'Milch',
		]);
	});

	it('a family member with access to one space only sees products used there', async () => {
		const alice = await user('alice@example.com');
		const home = await privateSpace(alice, 'Home');
		await privateSpace(alice, 'Cellar');
		const milk = await create(alice, home, { name: 'Milch' });
		const bob = await user('bob@example.com');
		await grant(home, bob, 'member');
		// No stock yet anywhere, so nothing of alice's catalog is used in Home.
		expect(names(await gql(bob, LIST, { spaceId: home }))).toEqual([]);
		expect(
			codeOf(await gql(bob, ONE, { spaceId: home, id: milk.id }))
		).toBe('NOT_FOUND');
	});

	it('a family member sees products with stock or movements in his space', async () => {
		const alice = await user('alice@example.com');
		const home = await privateSpace(alice, 'Home');
		const cellar = await privateSpace(alice, 'Cellar');
		const milk = await create(alice, home, { name: 'Milch' });
		const bread = await create(alice, home, { name: 'Brot' });
		await create(alice, home, { name: 'Käse' });
		const bob = await user('bob@example.com');
		await grant(home, bob, 'member');
		const location = async (spaceId: string) =>
			prisma.location.create({
				data: { spaceId, name: 'Shelf', type: 'shelf' },
			});
		const fridge = await location(home);
		const shelf = await location(cellar);
		// Milch has stock in Home; Brot only a movement there (moved out to
		// the cellar); Käse nothing in Home.
		await prisma.stockItem.create({
			data: {
				spaceId: home,
				productId: milk.id,
				locationId: fridge.id,
				quantity: '1',
			},
		});
		await prisma.movement.create({
			data: {
				id: randomUUID(),
				spaceId: home,
				type: 'consume',
				productId: bread.id,
				quantity: '-1',
				fromLocationId: fridge.id,
				userId: alice.userId,
				occurredAt: new Date(),
				payloadHash: 'x',
			},
		});
		await prisma.stockItem.create({
			data: {
				spaceId: cellar,
				productId: bread.id,
				locationId: shelf.id,
				quantity: '1',
			},
		});
		expect(names(await gql(bob, LIST, { spaceId: home }))).toEqual([
			'Brot',
			'Milch',
		]);
		expect(
			(await gql(bob, ONE, { spaceId: home, id: milk.id })).data?.product
		).toMatchObject({ id: milk.id });
	});

	it('a product with stock cannot be deleted', async () => {
		const alice = await user('alice@example.com');
		const home = await privateSpace(alice, 'Home');
		const cellar = await privateSpace(alice, 'Cellar');
		const milk = await create(alice, home, { name: 'Milch' });
		const shelf = await prisma.location.create({
			data: { spaceId: cellar, name: 'Shelf', type: 'shelf' },
		});
		// Stock in another space of the owner counts too.
		const row = await prisma.stockItem.create({
			data: {
				spaceId: cellar,
				productId: milk.id,
				locationId: shelf.id,
				quantity: '-1',
			},
		});
		const vars = { spaceId: home, id: milk.id, revision: 1 };
		const refused = await gql(alice, DELETE, vars);
		expect(codeOf(refused)).toBe('VALIDATION');
		expect(refused.errors?.[0]?.extensions?.reason).toBe('HAS_STOCK');
		await prisma.stockItem.update({
			where: { id: row.id },
			data: { quantity: 0 },
		});
		expect((await gql(alice, DELETE, vars)).data?.deleteProduct).toBe(true);
	});

	it('org member sees the org catalog', async () => {
		const alice = await user('alice@example.com');
		const carol = await user('carol@example.com');
		await prisma.organization.create({
			data: { id: 'o1', name: 'Org', slug: 'o1', createdAt: new Date() },
		});
		for (const [u, role] of [
			[alice, 'owner'],
			[carol, 'member'],
		] as const) {
			await prisma.member.create({
				data: {
					id: `o1-${u.userId}`,
					organizationId: 'o1',
					userId: u.userId,
					role,
					createdAt: new Date(),
				},
			});
		}
		const [a, b] = await Promise.all(
			['A', 'B'].map((name) =>
				prisma.space.create({
					data: {
						organizationId: 'o1',
						name,
						mode: 'business',
						modules: [],
					},
				})
			)
		);
		const screw = await create(alice, a!.id, { name: 'Schraube M8' });
		await grant(b!.id, carol, 'viewer');
		expect(names(await gql(carol, LIST, { spaceId: b!.id }))).toEqual([
			'Schraube M8',
		]);
		const one = await gql(carol, ONE, { spaceId: b!.id, id: screw.id });
		expect(one.data?.product).toMatchObject({ id: screw.id });
	});

	it('stranger cannot read a product by id', async () => {
		const alice = await user('alice@example.com');
		const home = await privateSpace(alice);
		const milk = await create(alice, home, {
			name: 'Milch',
			codes: ['111'],
		});
		const eve = await user('eve@example.com');
		const own = await privateSpace(eve);
		for (const spaceId of [home, own]) {
			expect(codeOf(await gql(eve, ONE, { spaceId, id: milk.id }))).toBe(
				'NOT_FOUND'
			);
		}
		const byCode = await gql(eve, BY_CODE, { spaceId: own, code: '111' });
		expect(byCode.data?.productByCode).toBeNull();
		expect(codeOf(await gql(eve, LIST, { spaceId: home }))).toBe(
			'NOT_FOUND'
		);
	});

	it('member creates, manager edits, member cannot edit', async () => {
		const alice = await user('alice@example.com');
		const home = await privateSpace(alice);
		const bob = await user('bob@example.com');
		const vic = await user('vic@example.com');
		await grant(home, bob, 'member');
		await grant(home, vic, 'viewer');
		expect(
			codeOf(
				await gql(vic, CREATE, { spaceId: home, input: { name: 'X' } })
			)
		).toBe('A-FORBIDDEN');
		const p = await create(bob, home, {
			name: '  Äpfel ',
			tags: ['Obst'],
			codes: ['4006381 333931'],
		});
		expect(p).toMatchObject({
			name: 'Äpfel',
			tags: ['Obst'],
			codes: ['4006381333931'],
		});
		const vars = { spaceId: home, id: p.id };
		for (const res of [
			await gql(bob, UPDATE, {
				...vars,
				input: { name: 'Birnen', revision: 1 },
			}),
			await gql(bob, DELETE, { ...vars, revision: 1 }),
			await gql(bob, ADD_CODE, { ...vars, code: '42' }),
		]) {
			expect(codeOf(res)).toBe('A-FORBIDDEN');
		}
		const edited = await gql(alice, UPDATE, {
			...vars,
			input: { name: 'Birnen', category: 'Obst', revision: 1 },
		});
		expect(edited.data?.updateProduct).toMatchObject({
			name: 'Birnen',
			category: 'Obst',
			revision: 2,
		});
		const cleared = await gql(alice, UPDATE, {
			...vars,
			input: { category: null, revision: 2 },
		});
		expect(cleared.data?.updateProduct).toMatchObject({
			name: 'Birnen',
			category: null,
			revision: 3,
		});
		expect(
			(await gql(alice, DELETE, { ...vars, revision: 3 })).data
				?.deleteProduct
		).toBe(true);
		expect(names(await gql(alice, LIST, { spaceId: home }))).toEqual([]);
		expect(codeOf(await gql(alice, ONE, vars))).toBe('NOT_FOUND');
	});

	it('stale revision gives CONFLICT and changes nothing', async () => {
		const alice = await user('alice@example.com');
		const home = await privateSpace(alice);
		const p = await create(alice, home, { name: 'A' });
		const vars = { spaceId: home, id: p.id };
		await gql(alice, UPDATE, {
			...vars,
			input: { name: 'B', revision: 1 },
		});
		const res = await gql(alice, UPDATE, {
			...vars,
			input: { name: 'C', revision: 1 },
		});
		expect(codeOf(res)).toBe('CONFLICT');
		expect(res.errors?.[0]?.extensions.current).toMatchObject({
			id: p.id,
			name: 'B',
			codes: [],
			revision: 2,
		});
		expect(codeOf(await gql(alice, DELETE, { ...vars, revision: 1 }))).toBe(
			'CONFLICT'
		);
		const row = await prisma.product.findUniqueOrThrow({
			where: { id: p.id },
		});
		expect(row).toMatchObject({ name: 'B', revision: 2, deletedAt: null });
	});

	it('same code twice in one catalog is refused, in two catalogs allowed', async () => {
		const alice = await user('alice@example.com');
		const home = await privateSpace(alice);
		const a = await create(alice, home, { name: 'A' });
		const b = await create(alice, home, { name: 'B' });
		const added = await gql(alice, ADD_CODE, {
			spaceId: home,
			id: a.id,
			code: ' 4006381 333931 ',
		});
		expect(added.data?.addProductCode).toMatchObject({
			codes: ['4006381333931'],
			revision: 2,
		});
		const dup = await gql(alice, ADD_CODE, {
			spaceId: home,
			id: b.id,
			code: '4006381333931',
		});
		expect(codeOf(dup)).toBe('VALIDATION');
		expect(
			codeOf(
				await gql(alice, CREATE, {
					spaceId: home,
					input: { name: 'C', codes: ['4006381333931'] },
				})
			)
		).toBe('VALIDATION');
		expect(
			codeOf(
				await gql(alice, ADD_CODE, {
					spaceId: home,
					id: b.id,
					code: ' ',
				})
			)
		).toBe('VALIDATION');

		const eve = await user('eve@example.com');
		const own = await privateSpace(eve);
		await create(eve, own, { name: 'E', codes: ['4006381333931'] });
		const found = await gql(alice, BY_CODE, {
			spaceId: home,
			code: '4006381 333931',
		});
		expect(found.data?.productByCode).toMatchObject({ id: a.id });

		// Removing or deleting frees the code within the catalog.
		const removed = await gql(alice, REMOVE_CODE, {
			spaceId: home,
			id: a.id,
			code: '4006381333931',
		});
		expect(removed.data?.removeProductCode).toMatchObject({ codes: [] });
		await gql(alice, ADD_CODE, {
			spaceId: home,
			id: a.id,
			code: '4006381333931',
		});
		await gql(alice, DELETE, { spaceId: home, id: a.id, revision: 4 });
		const reused = await gql(alice, ADD_CODE, {
			spaceId: home,
			id: b.id,
			code: '4006381333931',
		});
		expect(reused.data?.addProductCode).toMatchObject({
			codes: ['4006381333931'],
		});
	});

	it('search finds by name part, tag and code', async () => {
		const alice = await user('alice@example.com');
		const home = await privateSpace(alice);
		await create(alice, home, { name: 'Vollmilch', tags: ['Kühlung'] });
		await create(alice, home, {
			name: 'Schraube M8',
			manufacturer: 'Würth',
			codes: ['A-12345'],
		});
		const search = async (s: string) =>
			names(await gql(alice, LIST, { spaceId: home, search: s }));
		expect(await search('MILCH')).toEqual(['Vollmilch']);
		expect(await search('kühl')).toEqual(['Vollmilch']);
		expect(await search('a-123')).toEqual(['Schraube M8']);
		expect(await search('würth')).toEqual(['Schraube M8']);
		expect(await search('nothing')).toEqual([]);
		expect(await search('')).toEqual(['Schraube M8', 'Vollmilch']);
		expect(
			codeOf(await gql(alice, LIST, { spaceId: home, take: 201 }))
		).toBe('VALIDATION');
	});

	it('findOrCreateByName reuses Äpfel regardless of case', async () => {
		const alice = await user('alice@example.com');
		const home = await privateSpace(alice);
		const apples = await create(alice, home, { name: 'Äpfel' });
		const key = `u:${alice.userId}`;
		const by = { userId: alice.userId, spaceId: home };
		const find = (ownerKey: string, name: string) =>
			prisma.$transaction((tx) =>
				findOrCreateByName(by, ownerKey, name, tx)
			);
		for (const name of ['äpfel', 'ÄPFEL', ' Äpfel ']) {
			expect((await find(key, name)).id).toBe(apples.id);
		}
		const other = await find(key, 'Apfel');
		expect(other.id).not.toBe(apples.id);
		expect((await find(key, 'apfel')).id).toBe(other.id);
		const eve = await user('eve@example.com');
		const evesApples = await find(`u:${eve.userId}`, 'Äpfel');
		expect(evesApples.id).not.toBe(apples.id);
	});

	it('visibility filter is combined with AND', async () => {
		const alice = await user('alice@example.com');
		const home = await privateSpace(alice);
		const ids: string[] = [];
		for (const name of ['Alpha', 'Beta', 'Gamma']) {
			ids.push((await create(alice, home, { name })).id);
		}
		const [a, b, c] = ids as [string, string, string];
		// The forms Task 5 will use: its own `id` and its own `OR`. Visible: Alpha.
		const visible = {
			...ownerWhere(`u:${alice.userId}`),
			id: { in: [a, b] },
			OR: [{ name: 'Alpha' }, { name: 'Gamma' }],
		};
		// What product(spaceId, id) and productByCode pass to findProduct.
		expect((await findProduct(visible, { id: a }))?.id).toBe(a);
		expect(await findProduct(visible, { id: b })).toBeNull();
		expect(await findProduct(visible, { id: c })).toBeNull();
		// What products(spaceId, search) passes to listProducts.
		for (const search of [null, 'a', 'beta', 'gamma']) {
			const found = await listProducts(visible, {
				search,
				take: 50,
				skip: 0,
			});
			expect(found.every((p) => p.id === a)).toBe(true);
		}
		expect(
			(
				await listProducts(visible, { search: 'a', take: 50, skip: 0 })
			).map((p) => p.id)
		).toEqual([a]);
	});
});
