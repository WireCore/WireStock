import { randomUUID } from 'node:crypto';
import * as mupdf from 'mupdf';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import prisma from '../src/database.js';
import { buildServer } from '../src/server.js';
import { resetDb } from './helpers/db.js';
import { signUpAndSignIn } from './helpers/session.js';
import { uuidv7 } from './helpers/uuid.js';

vi.setConfig({ testTimeout: 30_000 });

const app = buildServer();
beforeEach(resetDb);

type Auth = { token: string; userId: string };
type Res = {
	data?: Record<string, unknown> | null;
	errors?: {
		message: string;
		extensions: { code: string; reason?: string; current?: object };
	}[];
};
type Supplier = {
	id: string;
	name: string;
	customerNumber: string | null;
	email: string | null;
	leadTimeDays: number | null;
	productCount: number;
	revision: number;
};
type Entry = {
	supplier: Supplier;
	product: { id: string; name: string };
	orderNumber: string | null;
	price: string | null;
	leadTimeDays: number | null;
	preferred: boolean;
};
type Entries = { entries: Entry[]; hasMore: boolean };

const send = (auth: Auth, query: string, variables: object = {}) =>
	app.inject({
		method: 'POST',
		url: '/graphql',
		headers: { authorization: `Bearer ${auth.token}` },
		payload: { query, variables },
	});
const gql = async (...args: Parameters<typeof send>) =>
	(await send(...args)).json<Res>();
async function ok<T>(auth: Auth, query: string, variables: object = {}) {
	const res = await gql(auth, query, variables);
	expect(res.errors).toBeUndefined();
	return Object.values(res.data!)[0] as T;
}
const reasonOf = (res: Res) => {
	const e = res.errors?.[0]?.extensions;
	return e && (e.reason ?? e.code);
};

const SUPPLIER = `{ id name customerNumber email leadTimeDays productCount revision }`;
const ENTRY = `{ supplier ${SUPPLIER} product { id name } orderNumber price leadTimeDays preferred }`;
const LIST = `query ($spaceId: ID!, $search: String, $take: Int, $skip: Int) {
	suppliers(spaceId: $spaceId, search: $search, take: $take, skip: $skip) { suppliers ${SUPPLIER} hasMore } }`;
const ONE = `query ($spaceId: ID!, $id: ID!) { supplier(spaceId: $spaceId, id: $id) ${SUPPLIER} }`;
const ENTRIES = `query ($spaceId: ID!, $supplierId: ID, $productId: ID, $take: Int, $skip: Int) {
	supplierProducts(spaceId: $spaceId, supplierId: $supplierId, productId: $productId, take: $take, skip: $skip) {
		entries ${ENTRY} hasMore } }`;
const CREATE = `mutation ($spaceId: ID!, $input: CreateSupplierInput!) {
	createSupplier(spaceId: $spaceId, input: $input) ${SUPPLIER} }`;
const UPDATE = `mutation ($spaceId: ID!, $id: ID!, $input: UpdateSupplierInput!) {
	updateSupplier(spaceId: $spaceId, id: $id, input: $input) ${SUPPLIER} }`;
const DELETE = `mutation ($spaceId: ID!, $id: ID!, $revision: Int!) {
	deleteSupplier(spaceId: $spaceId, id: $id, revision: $revision) }`;
const SET = `mutation ($spaceId: ID!, $input: SupplierProductInput!) {
	setSupplierProduct(spaceId: $spaceId, input: $input) ${ENTRY} }`;
const REMOVE = `mutation ($spaceId: ID!, $supplierId: ID!, $productId: ID!) {
	removeSupplierProduct(spaceId: $spaceId, supplierId: $supplierId, productId: $productId) }`;
const PREFER = `mutation ($spaceId: ID!, $supplierId: ID!, $productId: ID!) {
	setPreferredSupplier(spaceId: $spaceId, supplierId: $supplierId, productId: $productId) ${ENTRY} }`;
const SPACE = `query ($id: ID!) { space(id: $id) { canSeePrices hasSuppliers } }`;
const LOG = `query ($spaceId: ID!) { auditLog(spaceId: $spaceId) { entries { changed what } } }`;
const BOOK = `mutation ($input: BookingInput!) { book(input: $input) {
	movement { lot { id supplier { id name } } } keptSuppliers { name } } }`;
const LOT_SUPPLIER = `mutation ($spaceId: ID!, $lotId: ID!, $supplierId: ID) {
	setLotSupplier(spaceId: $spaceId, lotId: $lotId, supplierId: $supplierId) { id supplier { name } } }`;
const TRACE = `query ($spaceId: ID!, $lotId: ID!) { lotTrace(spaceId: $spaceId, lotId: $lotId) {
	lot { supplier { id name } } } }`;
const PREVIEW = `query ($spaceId: ID!, $keepId: ID!, $dropId: ID!) {
	mergePreview(spaceId: $spaceId, keepId: $keepId, dropId: $dropId) { sharedSuppliers batchSuppliers { code keep drop } } }`;
const MERGE = `mutation ($spaceId: ID!, $keepId: ID!, $dropId: ID!) {
	mergeProducts(spaceId: $spaceId, keepId: $keepId, dropId: $dropId) { id } }`;

type Role = 'viewer' | 'member' | 'manager';

/// A price nobody without the right may meet, in no way it could be written.
const PRICE = '7.1234';
const LEAK = /7[.,]1234/;

async function setup({ org = false, modules = ['orders', 'batches'] } = {}) {
	const owner = await signUpAndSignIn(app, { email: 'owner@example.com' });
	const organizationId = org ? randomUUID() : null;
	if (organizationId) {
		await prisma.organization.create({
			data: {
				id: organizationId,
				name: 'Brandt',
				slug: organizationId,
				createdAt: new Date(),
			},
		});
		await prisma.member.create({
			data: {
				id: randomUUID(),
				organizationId,
				userId: owner.userId,
				role: 'owner',
				createdAt: new Date(),
			},
		});
	}
	const catalog = organizationId
		? { organizationId }
		: { ownerUserId: owner.userId };
	const space = async (name: string, on = modules) =>
		(
			await prisma.space.create({
				data: { ...catalog, name, mode: 'business', modules: on },
			})
		).id;
	const product = async (name: string, more: object = {}) =>
		(
			await prisma.product.create({
				data: {
					...catalog,
					name,
					searchText: name.toLowerCase(),
					...more,
				},
			})
		).id;
	const spaceId = await space('Lager');
	const shelf = (
		await prisma.location.create({
			data: { spaceId, name: 'Regal', type: 'shelf' },
		})
	).id;
	const supplier = (name: string, input: object = {}) =>
		ok<Supplier>(owner, CREATE, { spaceId, input: { name, ...input } });
	const assign = (supplierId: string, productId: string, input = {}) =>
		ok<Entry>(owner, SET, {
			spaceId,
			input: { supplierId, productId, ...input },
		});
	const entriesOf = async (of: object, auth: Auth = owner) =>
		(await ok<Entries>(auth, ENTRIES, { spaceId, ...of })).entries;
	const guest = async (
		role?: Role,
		{ to = spaceId, orgRole = org ? 'member' : null, name = '' } = {}
	) => {
		const user = await signUpAndSignIn(app, {
			email: `${name || (role ?? 'stranger')}@example.com`,
		});
		if (organizationId && orgRole)
			await prisma.member.create({
				data: {
					id: randomUUID(),
					organizationId,
					userId: user.userId,
					role: orgRole,
					createdAt: new Date(),
				},
			});
		if (role)
			await prisma.spaceGrant.create({
				data: { spaceId: to, userId: user.userId, role },
			});
		return user;
	};
	const receive = (productId: string, input: object = {}) =>
		gql(owner, BOOK, {
			input: {
				movementId: uuidv7(),
				spaceId,
				type: 'receive',
				productId,
				locationId: shelf,
				quantity: '1',
				...input,
			},
		});
	const file = async (path: string, auth: Auth = owner, of = spaceId) => {
		const res = await app.inject({
			method: 'GET',
			url: `/api/v1/spaces/${of}/${path}`,
			headers: { authorization: `Bearer ${auth.token}` },
		});
		expect(res.statusCode).toBe(200);
		return res;
	};
	const lines = async (...args: Parameters<typeof file>) =>
		(await file(...args)).body
			.replace(/^\uFEFF/, '')
			.trim()
			.split('\r\n');
	return {
		owner,
		organizationId,
		spaceId,
		shelf,
		space,
		product,
		supplier,
		assign,
		entriesOf,
		guest,
		receive,
		file,
		lines,
	};
}

describe('suppliers', () => {
	it('are kept with checked fields and a revision', async () => {
		const t = await setup();
		const made = await t.supplier('  Kabel & Co ', {
			customerNumber: ' 10-4471 ',
			email: ' bestellung@example.com ',
			leadTimeDays: 2,
		});
		expect(made).toMatchObject({
			name: 'Kabel & Co',
			customerNumber: '10-4471',
			email: 'bestellung@example.com',
			leadTimeDays: 2,
			productCount: 0,
			revision: 1,
		});
		const update = (input: object) =>
			gql(t.owner, UPDATE, { spaceId: t.spaceId, id: made.id, input });
		const changed = await update({
			revision: 1,
			email: null,
			leadTimeDays: 0,
		});
		expect(changed.data?.updateSupplier).toMatchObject({
			name: 'Kabel & Co',
			customerNumber: '10-4471',
			email: null,
			leadTimeDays: 0,
			revision: 2,
		});
		const stale = await update({ revision: 1, name: 'X' });
		expect(reasonOf(stale)).toBe('CONFLICT');
		expect(stale.errors![0]!.extensions.current).toMatchObject({
			name: 'Kabel & Co',
			revision: 2,
		});
	});

	it.each([
		[{ name: ' ' }, 'VALIDATION'],
		[{ name: 'x'.repeat(256) }, 'VALIDATION'],
		[{ name: 'A', email: 'nobody' }, 'EMAIL'],
		[{ name: 'A', email: 'a@b.de, c@d.de' }, 'EMAIL'],
		[{ name: 'A', leadTimeDays: -1 }, 'VALIDATION'],
		[{ name: 'A', leadTimeDays: 366 }, 'VALIDATION'],
	])('refuse %j', async (input, reason) => {
		const t = await setup();
		const res = await gql(t.owner, CREATE, { spaceId: t.spaceId, input });
		expect(reasonOf(res)).toBe(reason);
		expect(await prisma.supplier.count()).toBe(0);
	});

	it('have one name in the catalog, ignoring case but not accents', async () => {
		const t = await setup();
		const müller = await t.supplier('Müller');
		const taken = await gql(t.owner, CREATE, {
			spaceId: t.spaceId,
			input: { name: 'MÜLLER' },
		});
		expect(reasonOf(taken)).toBe('SUPPLIER_TAKEN');
		const other = await t.supplier('Muller');
		const rename = await gql(t.owner, UPDATE, {
			spaceId: t.spaceId,
			id: other.id,
			input: { name: 'müller', revision: 1 },
		});
		expect(reasonOf(rename)).toBe('SUPPLIER_TAKEN');
		// Its own name in another case is no clash, a deleted one frees it.
		await ok(t.owner, UPDATE, {
			spaceId: t.spaceId,
			id: müller.id,
			input: { name: 'MÜLLER', revision: 1 },
		});
		await ok(t.owner, DELETE, {
			spaceId: t.spaceId,
			id: müller.id,
			revision: 2,
		});
		await t.supplier('Müller');
	});

	it('have one name however its accents are written', async () => {
		const t = await setup();
		const apart = ' Mu\u0308ller ';
		expect(await t.supplier(apart)).toMatchObject({ name: 'M\u00fcller' });
		for (const name of ['M\u00fcller', 'MU\u0308LLER'])
			expect(
				reasonOf(
					await gql(t.owner, CREATE, {
						spaceId: t.spaceId,
						input: { name },
					})
				)
			).toBe('SUPPLIER_TAKEN');
		const found = await ok<{ suppliers: Supplier[] }>(t.owner, LIST, {
			spaceId: t.spaceId,
			search: apart,
		});
		expect(found.suppliers).toHaveLength(1);
	});

	it('are created once by two at the same time', async () => {
		const t = await setup();
		const all = await Promise.all(
			['Nord', 'NORD'].map((name) =>
				gql(t.owner, CREATE, { spaceId: t.spaceId, input: { name } })
			)
		);
		expect(all.filter((r) => !r.errors)).toHaveLength(1);
		expect(await prisma.supplier.count()).toBe(1);
	});

	it('are found by name, paged, with their articles', async () => {
		const t = await setup();
		const nord = await t.supplier('Nord');
		await t.supplier('Hansen');
		await t.supplier('Kabel');
		for (const name of ['B', 'A', 'C'])
			await t.assign(nord.id, await t.product(name));
		type Page = { suppliers: Supplier[]; hasMore: boolean };
		const list = async (args: object) => {
			const page = await ok<Page>(t.owner, LIST, {
				spaceId: t.spaceId,
				...args,
			});
			return [
				page.suppliers.map((s) => `${s.name} ${s.productCount}`),
				page.hasMore,
			];
		};
		expect(await list({})).toEqual([
			['Hansen 0', 'Kabel 0', 'Nord 3'],
			false,
		]);
		expect(await list({ take: 2 })).toEqual([
			['Hansen 0', 'Kabel 0'],
			true,
		]);
		expect(await list({ take: 2, skip: 2 })).toEqual([['Nord 3'], false]);
		expect(await list({ search: ' NOR ' })).toEqual([['Nord 3'], false]);
		const of = { spaceId: t.spaceId, supplierId: nord.id };
		const page = await ok<Entries>(t.owner, ENTRIES, { ...of, take: 2 });
		expect(page.entries.map((e) => e.product.name)).toEqual(['A', 'B']);
		expect(page.hasMore).toBe(true);
		const rest = await ok<Entries>(t.owner, ENTRIES, { ...of, skip: 2 });
		expect(rest.entries.map((e) => e.product.name)).toEqual(['C']);
		for (const args of [{ take: 0 }, { take: 201 }, { skip: -1 }])
			expect(
				reasonOf(
					await gql(t.owner, LIST, { spaceId: t.spaceId, ...args })
				)
			).toBe('VALIDATION');
		// About one supplier or one product, never all.
		expect(
			reasonOf(await gql(t.owner, ENTRIES, { spaceId: t.spaceId }))
		).toBe('VALIDATION');
	});
});

describe('articles of a supplier', () => {
	it('keep order number, price and lead time; what is left out stays', async () => {
		const t = await setup();
		const nord = await t.supplier('Nord');
		const cable = await t.product('Kabel');
		expect(
			await t.assign(nord.id, cable, {
				orderNumber: ' EN-1 ',
				price: '0.7425',
				leadTimeDays: 5,
			})
		).toMatchObject({
			supplier: { id: nord.id, productCount: 1 },
			product: { id: cable },
			orderNumber: 'EN-1',
			price: '0.7425',
			leadTimeDays: 5,
			preferred: true,
		});
		expect(await t.assign(nord.id, cable, { price: '0' })).toMatchObject({
			orderNumber: 'EN-1',
			price: '0',
			leadTimeDays: 5,
		});
		expect(
			await t.assign(nord.id, cable, { price: null, leadTimeDays: null })
		).toMatchObject({
			orderNumber: 'EN-1',
			price: null,
			leadTimeDays: null,
			preferred: true,
		});
		expect(await prisma.supplierProduct.count()).toBe(1);
	});

	it.each([
		{ price: '-1' },
		{ price: '1.23456' },
		{ price: '1,5' },
		{ price: '123456789012345' },
		{ leadTimeDays: 366 },
		{ orderNumber: 'x'.repeat(256) },
	])('refuse %j', async (input) => {
		const t = await setup();
		const nord = await t.supplier('Nord');
		const res = await gql(t.owner, SET, {
			spaceId: t.spaceId,
			input: {
				supplierId: nord.id,
				productId: await t.product('Kabel'),
				...input,
			},
		});
		expect(reasonOf(res)).toBe('VALIDATION');
		expect(await prisma.supplierProduct.count()).toBe(0);
	});

	it('have at most one preferred supplier, the first one at the start', async () => {
		const t = await setup();
		const cable = await t.product('Kabel');
		const [a, b] = [await t.supplier('A'), await t.supplier('B')];
		await t.assign(a.id, cable);
		await t.assign(b.id, cable);
		const preferred = async () =>
			(await t.entriesOf({ productId: cable }))
				.filter((e) => e.preferred)
				.map((e) => e.supplier.name);
		expect(await preferred()).toEqual(['A']);
		const of = { spaceId: t.spaceId, productId: cable };
		await ok(t.owner, PREFER, { ...of, supplierId: b.id });
		expect(await preferred()).toEqual(['B']);
		// The preferred one comes first.
		expect(
			(await t.entriesOf({ productId: cable })).map(
				(e) => e.supplier.name
			)
		).toEqual(['B', 'A']);
		// Nobody is chosen for the person once it goes.
		await ok(t.owner, REMOVE, { ...of, supplierId: b.id });
		expect(await preferred()).toEqual([]);
		// One that is not assigned cannot be preferred.
		expect(
			reasonOf(await gql(t.owner, PREFER, { ...of, supplierId: b.id }))
		).toBe('NOT_FOUND');
		// Changing the one there is chooses nobody, the next one assigned is.
		await t.assign(a.id, cable, { orderNumber: 'X' });
		expect(await preferred()).toEqual([]);
		await t.assign(b.id, cable);
		expect(await preferred()).toEqual(['B']);
	});

	it('keep one preferred when several are assigned at once', async () => {
		const t = await setup();
		const cable = await t.product('Kabel');
		const all = [];
		for (const name of ['A', 'B', 'C', 'D'])
			all.push(await t.supplier(name));
		await Promise.all(all.map((s) => t.assign(s.id, cable)));
		const preferred = () =>
			prisma.supplierProduct.count({ where: { preferred: true } });
		expect(await prisma.supplierProduct.count()).toBe(4);
		expect(await preferred()).toBe(1);
		await Promise.all(
			all.map((s) =>
				ok(t.owner, PREFER, {
					spaceId: t.spaceId,
					productId: cable,
					supplierId: s.id,
				})
			)
		);
		expect(await preferred()).toBe(1);
	});

	it('are not changed over what somebody else changed meanwhile', async () => {
		const t = await setup();
		const nord = await t.supplier('Nord');
		const cable = await t.product('Kabel');
		await t.assign(nord.id, cable, { orderNumber: 'A', price: '2.4' });
		const seen = { orderNumber: 'A', price: '2.40', leadTimeDays: null };
		const set = (input: object) =>
			gql(t.owner, SET, {
				spaceId: t.spaceId,
				input: {
					supplierId: nord.id,
					productId: cable,
					seen,
					...input,
				},
			});
		await t.assign(nord.id, cable, { price: '3.1' });
		// Another field: both changes stay.
		expect((await set({ orderNumber: 'B' })).errors).toBeUndefined();
		const now = { orderNumber: 'B', price: '3.1', leadTimeDays: null };
		expect(await t.entriesOf({ productId: cable })).toMatchObject([now]);
		// The same field: refused, with what it is now.
		const refused = await set({ price: '2.5' });
		expect(reasonOf(refused)).toBe('CONFLICT');
		expect(refused.errors![0]!.extensions.current).toEqual(now);
		expect(await t.entriesOf({ productId: cable })).toMatchObject([now]);
		// Both meant the same.
		expect((await set({ price: '3.10' })).errors).toBeUndefined();
		// Not assigned any more: it does not come back by an edit.
		await ok(t.owner, REMOVE, {
			spaceId: t.spaceId,
			supplierId: nord.id,
			productId: cable,
		});
		const gone = await set({ leadTimeDays: 2 });
		expect(reasonOf(gone)).toBe('CONFLICT');
		expect(gone.errors![0]!.extensions.current).toBeNull();
		expect(await prisma.supplierProduct.count()).toBe(0);
	});

	it('leave the product as it is for the app', async () => {
		const t = await setup();
		const cable = await t.product('Kabel');
		const before = await prisma.product.findUnique({
			where: { id: cable },
		});
		await t.assign((await t.supplier('A')).id, cable, { price: '1' });
		expect(
			await prisma.product.findUnique({ where: { id: cable } })
		).toEqual(before);
	});

	it('keep the price when the base unit gets another name, and go with the product', async () => {
		const t = await setup();
		const cable = await t.product('Kabel');
		const nord = await t.supplier('Nord');
		await t.assign(nord.id, cable, { price: '2.4' });
		await ok(
			t.owner,
			`mutation ($spaceId: ID!, $id: ID!, $input: UpdateProductInput!) {
				updateProduct(spaceId: $spaceId, id: $id, input: $input) { id } }`,
			{
				spaceId: t.spaceId,
				id: cable,
				input: { baseUnit: 'm', revision: 1 },
			}
		);
		expect(await t.entriesOf({ productId: cable })).toMatchObject([
			{ price: '2.4' },
		]);
		await ok(
			t.owner,
			`mutation ($spaceId: ID!, $id: ID!) { deleteProduct(spaceId: $spaceId, id: $id, revision: 2) }`,
			{ spaceId: t.spaceId, id: cable }
		);
		expect(await t.entriesOf({ supplierId: nord.id })).toEqual([]);
		expect(await prisma.supplierProduct.count()).toBe(0);
	});
});

describe('deleting a supplier', () => {
	it('takes its articles along and keeps its name on the batches', async () => {
		const t = await setup();
		const flour = await t.product('Mehl', { tracking: 'batch' });
		const nord = await t.supplier('Nord');
		await t.assign(nord.id, flour);
		const booked = await t.receive(flour, {
			lotCode: 'L1',
			supplierId: nord.id,
		});
		const { lot } = (
			booked.data!.book as { movement: { lot: { id: string } } }
		).movement;
		const of = { spaceId: t.spaceId, id: nord.id };
		expect(
			reasonOf(await gql(t.owner, DELETE, { ...of, revision: 9 }))
		).toBe('CONFLICT');
		expect(await ok(t.owner, DELETE, { ...of, revision: 1 })).toBe(true);
		expect(await t.entriesOf({ productId: flour })).toEqual([]);
		expect(reasonOf(await gql(t.owner, ONE, of))).toBe('NOT_FOUND');
		expect(
			await ok(t.owner, TRACE, { spaceId: t.spaceId, lotId: lot.id })
		).toEqual({ lot: { supplier: { id: nord.id, name: 'Nord' } } });
	});

	it('does not hold up deleting the organization', async () => {
		const t = await setup({ org: true });
		await t.assign((await t.supplier('Nord')).id, await t.product('Kabel'));
		await prisma.space.deleteMany();
		const res = await app.inject({
			method: 'POST',
			url: '/api/auth/organization/delete',
			headers: { authorization: `Bearer ${t.owner.token}` },
			payload: { organizationId: t.organizationId },
		});
		expect(res.statusCode).toBe(200);
		expect(await prisma.supplier.count()).toBe(0);
	});
});

describe('the supplier of a batch', () => {
	const supplierOf = (code: string) =>
		prisma.lot
			.findFirstOrThrow({ where: { code }, include: { supplier: true } })
			.then((l) => l.supplier?.name ?? null);

	it('comes with the first receipt that names one', async () => {
		const t = await setup();
		const flour = await t.product('Mehl', { tracking: 'batch' });
		const [nord, sued] = [
			await t.supplier('Nord'),
			await t.supplier('Süd'),
		];
		await t.receive(flour, { lotCode: 'L1' });
		expect(await supplierOf('L1')).toBeNull();
		const input = { lotCode: 'L1', supplierId: nord.id };
		expect((await t.receive(flour, input)).errors).toBeUndefined();
		expect(await supplierOf('L1')).toBe('Nord');
		// Again the same, and without one.
		expect((await t.receive(flour, input)).errors).toBeUndefined();
		expect(
			(await t.receive(flour, { lotCode: 'L1' })).errors
		).toBeUndefined();
		expect((await t.receive(flour, input)).data!.book).toMatchObject({
			keptSuppliers: [],
		});
		// With another one it is booked, the batch keeps its own and says so,
		// also to a repeated request.
		const other = {
			movementId: uuidv7(),
			lotCode: 'L1',
			supplierId: sued.id,
		};
		for (let i = 0; i < 2; i++)
			expect((await t.receive(flour, other)).data!.book).toMatchObject({
				movement: { lot: { supplier: { name: 'Nord' } } },
				keptSuppliers: [{ name: 'Nord' }],
			});
		expect(await supplierOf('L1')).toBe('Nord');
		const { quantity } = await prisma.stockItem.findFirstOrThrow();
		expect(quantity.toString()).toBe('6');
	});

	it('of several devices is set where there is none', async () => {
		const t = await setup({ modules: ['orders', 'serials'] });
		const drill = await t.product('Bohrer', { tracking: 'serial' });
		const [nord, sued] = [
			await t.supplier('Nord'),
			await t.supplier('Süd'),
		];
		await t.receive(drill, { lotCode: 'S1', supplierId: nord.id });
		await prisma.stockItem.updateMany({ data: { quantity: 0 } });
		const res = await t.receive(drill, {
			quantity: '2',
			lotCodes: ['S2', 'S1'],
			supplierId: sued.id,
		});
		expect(res.data!.book).toMatchObject({
			keptSuppliers: [{ name: 'Nord' }],
		});
		expect(await supplierOf('S1')).toBe('Nord');
		expect(await supplierOf('S2')).toBe('Süd');
	});

	it('is set, changed and cleared by a manager, and the change log tells', async () => {
		const t = await setup();
		const flour = await t.product('Mehl', { tracking: 'batch' });
		const [nord, sued] = [
			await t.supplier('Nord'),
			await t.supplier('Süd'),
		];
		await t.receive(flour, { lotCode: 'L1' });
		const { id: lotId } = await prisma.lot.findFirstOrThrow();
		const set = (supplierId: string | null) =>
			gql(t.owner, LOT_SUPPLIER, {
				spaceId: t.spaceId,
				lotId,
				supplierId,
			});
		const steps = [
			[nord.id, 'Nord'],
			// The same again is no change.
			[nord.id, 'Nord'],
			[sued.id, 'Süd'],
			[null, null],
		] as const;
		for (const [id, name] of steps) {
			expect((await set(id)).data!.setLotSupplier).toEqual({
				id: lotId,
				supplier: name && { name },
			});
			expect(await supplierOf('L1')).toBe(name);
		}
		// Three changes: the same again does not touch the product either.
		expect(
			await prisma.product.findUniqueOrThrow({ where: { id: flour } })
		).toMatchObject({ revision: 4 });
		await prisma.user.updateMany({ data: { locale: 'de' } });
		const { entries } = await ok<{
			entries: { changed: string; what: string[] }[];
		}>(t.owner, LOG, { spaceId: t.spaceId });
		expect(entries.filter((e) => e.changed === 'Mehl').reverse()).toEqual(
			['– → „Nord“', '„Nord“ → „Süd“', '„Süd“ → –'].map((x) => ({
				changed: 'Mehl',
				what: [`Lieferant von L1: ${x}`],
			}))
		);
		// Neither one that is gone nor a foreign one.
		await ok(t.owner, DELETE, {
			spaceId: t.spaceId,
			id: sued.id,
			revision: 1,
		});
		const stranger = await signUpAndSignIn(app, { email: 's@example.com' });
		const foreign = await prisma.supplier.create({
			data: { ownerUserId: stranger.userId, name: 'Fremd' },
		});
		for (const id of [sued.id, foreign.id])
			expect(reasonOf(await set(id))).toBe('SUPPLIER_GONE');
		expect(await supplierOf('L1')).toBeNull();
		// Nor of a batch the caller cannot find.
		expect(
			reasonOf(
				await gql(t.owner, LOT_SUPPLIER, {
					spaceId: t.spaceId,
					lotId: randomUUID(),
					supplierId: nord.id,
				})
			)
		).toBe('NOT_FOUND');
	});

	it('is refused without a batch, with the module off and when it is gone or foreign', async () => {
		const t = await setup();
		const flour = await t.product('Mehl', { tracking: 'batch' });
		const nord = await t.supplier('Nord');
		expect(reasonOf(await t.receive(flour, { supplierId: nord.id }))).toBe(
			'VALIDATION'
		);
		const stranger = await signUpAndSignIn(app, { email: 's@example.com' });
		const foreign = await prisma.supplier.create({
			data: { ownerUserId: stranger.userId, name: 'Fremd' },
		});
		const refused = async (supplierId: string) =>
			reasonOf(await t.receive(flour, { lotCode: 'L2', supplierId }));
		expect(await refused(foreign.id)).toBe('SUPPLIER_GONE');
		await prisma.space.updateMany({ data: { modules: ['batches'] } });
		expect(await refused(nord.id)).toBe('MODULE_OFF');
		// Nothing of a refused receipt stays.
		expect(await prisma.lot.count()).toBe(0);
	});

	it('comes with the check-off of the shopping list too', async () => {
		const t = await setup({ modules: ['orders', 'batches', 'shopping'] });
		const flour = await t.product('Mehl', { tracking: 'batch' });
		const nord = await t.supplier('Nord');
		await t.receive(flour, {
			lotCode: 'L0',
			supplierId: (await t.supplier('Süd')).id,
		});
		const check = async (lotCode: string) => {
			const id = uuidv7();
			await ok(
				t.owner,
				`mutation ($input: AddShoppingItemInput!) { addShoppingItem(input: $input) { id } }`,
				{ input: { id, spaceId: t.spaceId, productId: flour } }
			);
			return ok(
				t.owner,
				`mutation ($input: CheckShoppingItemInput!) { checkShoppingItem(input: $input) { keptSuppliers { name } } }`,
				{
					input: {
						id,
						receive: {
							movementId: uuidv7(),
							locationId: t.shelf,
							quantity: '1',
							lotCode,
							supplierId: nord.id,
						},
					},
				}
			);
		};
		expect(await check('L1')).toEqual({ keptSuppliers: [] });
		expect(await supplierOf('L1')).toBe('Nord');
		expect(await check('L0')).toEqual({ keptSuppliers: [{ name: 'Süd' }] });
		expect(await supplierOf('L0')).toBe('Süd');
	});

	it('stands in the files of the tracing, only where there is one', async () => {
		const t = await setup();
		const flour = await t.product('Mehl', { tracking: 'batch' });
		const nord = await t.supplier('Nord');
		await t.receive(flour, { lotCode: 'L1', supplierId: nord.id });
		await t.receive(flour, { lotCode: 'L2' });
		// Also once the module is off.
		await prisma.space.updateMany({ data: { modules: [] } });
		const files = async (code: string) => {
			const { id } = await prisma.lot.findFirstOrThrow({
				where: { code },
			});
			const pdf = await t.file(`lots/${id}/trace.pdf?locale=de`);
			const text = mupdf.Document.openDocument(
				pdf.rawPayload,
				'application/pdf'
			)
				.loadPage(0)
				.toStructuredText('')
				.asText();
			return {
				csv: await t.lines(`lots/${id}/trace.csv?locale=de`),
				text,
			};
		};
		const one = await files('L1');
		expect(one.csv[0]).toMatch(/;Notiz;Lieferant$/);
		expect(one.csv[1]).toMatch(/;Nord$/);
		expect(one.text).toContain('Lieferant');
		expect(one.text).toContain('Nord');
		const none = await files('L2');
		expect(none.csv[0]).toMatch(/;Notiz$/);
		expect(none.text).not.toContain('Lieferant');
	});

	it('is not told of a device that is where the caller may not look', async () => {
		const t = await setup({ modules: ['orders', 'serials'] });
		const drill = await t.product('Bohrer', { tracking: 'serial' });
		const nord = await t.supplier('Nord');
		await t.receive(drill, { lotCode: 'S1', supplierId: nord.id });
		const away = await t.space('Fahrzeug');
		// Known in the van, in stock in the store.
		await prisma.productSpaceSetting.create({
			data: { spaceId: away, productId: drill },
		});
		const viewer = await t.guest('viewer', { to: away });
		const query = `query ($spaceId: ID!, $codes: [String!]) { devices(spaceId: $spaceId, codes: $codes) {
			devices { status lot { supplier { name } } } } }`;
		expect(
			await ok(viewer, query, { spaceId: away, codes: ['S1'] })
		).toEqual({
			devices: [{ status: 'elsewhere', lot: { supplier: null } }],
		});
		expect(
			await ok(t.owner, query, { spaceId: away, codes: ['S1'] })
		).toMatchObject({ devices: [{ lot: { supplier: { name: 'Nord' } } }] });
	});
});

describe('access', () => {
	/// Every query and mutation, on what is there for it.
	async function operations(t: Awaited<ReturnType<typeof setup>>) {
		const { spaceId } = t;
		const nord = await t.supplier('Nord');
		const gone = await t.supplier('Weg');
		const cable = await t.product('Kabel');
		const lamp = await t.product('Lampe');
		await t.assign(nord.id, cable);
		// Seen by guests of the space.
		await prisma.productSpaceSetting.createMany({
			data: [cable, lamp].map((productId) => ({ spaceId, productId })),
		});
		const flour = await t.product('Mehl', { tracking: 'batch' });
		await t.receive(flour, { lotCode: 'L1' });
		const { id: lotId } = await prisma.lot.findFirstOrThrow();
		const pair = { spaceId, supplierId: nord.id, productId: cable };
		const read: [string, string, object][] = [
			['suppliers', LIST, { spaceId }],
			['supplier', ONE, { spaceId, id: nord.id }],
			['its products', ENTRIES, { spaceId, supplierId: nord.id }],
			['those of a product', ENTRIES, { spaceId, productId: cable }],
		];
		const write: [string, string, object][] = [
			['create', CREATE, { spaceId, input: { name: 'Neu' } }],
			[
				'update',
				UPDATE,
				{ spaceId, id: nord.id, input: { name: 'N', revision: 1 } },
			],
			[
				'assign',
				SET,
				{ spaceId, input: { supplierId: nord.id, productId: lamp } },
			],
			['prefer', PREFER, pair],
			['batch', LOT_SUPPLIER, { spaceId, lotId, supplierId: nord.id }],
			['remove', REMOVE, pair],
			['delete', DELETE, { spaceId, id: gone.id, revision: 1 }],
		];
		const results = async (auth: Auth, of: typeof read) => {
			const found: Record<string, string> = {};
			for (const [name, query, variables] of of)
				found[name] =
					reasonOf(await gql(auth, query, variables)) ?? 'ok';
			return found;
		};
		const each = (of: typeof read, what: string) =>
			Object.fromEntries(of.map(([name]) => [name, what]));
		return { read, write, results, each };
	}

	it.each([false, true])(
		'viewers and members read, managers edit, strangers find nothing (organization: %s)',
		async (org) => {
			const t = await setup({ org });
			const { read, write, results, each } = await operations(t);
			const expected = [
				[undefined, 'NOT_FOUND', 'NOT_FOUND'],
				['viewer', 'ok', 'A-FORBIDDEN'],
				['member', 'ok', 'A-FORBIDDEN'],
				['manager', 'ok', 'ok'],
			] as const;
			for (const [role, reads, writes] of expected) {
				const user = await t.guest(role, {
					orgRole: org && role ? 'member' : null,
				});
				expect(await results(user, read)).toEqual(each(read, reads));
				expect(await results(user, write)).toEqual(each(write, writes));
			}
			const nobody = { token: 'x', userId: '' };
			for (const of of [read, write])
				expect(await results(nobody, of)).toEqual(each(of, 'A-AUTH'));
		}
	);

	it('needs the module in the space it goes through', async () => {
		const t = await setup();
		const { read, write, results, each } = await operations(t);
		await prisma.space.update({
			where: { id: t.spaceId },
			data: { modules: [] },
		});
		for (const of of [read, write])
			expect(await results(t.owner, of)).toEqual(each(of, 'MODULE_OFF'));
		// Nothing went, and the export still has it.
		expect(await prisma.supplierProduct.count()).toBe(1);
		expect(await t.lines('export/suppliers.csv?locale=de')).toHaveLength(3);
		expect(await ok(t.owner, SPACE, { id: t.spaceId })).toEqual({
			canSeePrices: true,
			hasSuppliers: true,
		});
	});

	it('names nothing of another owner', async () => {
		const t = await setup();
		const nord = await t.supplier('Nord');
		const cable = await t.product('Kabel');
		const other = await signUpAndSignIn(app, { email: 'o@example.com' });
		const theirs = (
			await prisma.space.create({
				data: {
					ownerUserId: other.userId,
					name: 'X',
					mode: 'business',
					modules: ['orders'],
				},
			})
		).id;
		const own = await prisma.product.create({
			data: { ownerUserId: other.userId, name: 'P', searchText: 'p' },
		});
		const mine = await prisma.supplier.create({
			data: { ownerUserId: other.userId, name: 'M' },
		});
		for (const [query, vars] of [
			[ONE, { id: nord.id }],
			[ENTRIES, { supplierId: nord.id }],
			[ENTRIES, { productId: cable }],
			[UPDATE, { id: nord.id, input: { revision: 1 } }],
			[DELETE, { id: nord.id, revision: 1 }],
			[SET, { input: { supplierId: nord.id, productId: own.id } }],
			[SET, { input: { supplierId: mine.id, productId: cable } }],
			[PREFER, { supplierId: nord.id, productId: own.id }],
			[REMOVE, { supplierId: mine.id, productId: cable }],
		] as const)
			expect(
				reasonOf(await gql(other, query, { spaceId: theirs, ...vars }))
			).toBe('NOT_FOUND');
		expect(await ok(other, SPACE, { id: theirs })).toMatchObject({
			canSeePrices: true,
		});
	});

	it('of a shared private catalog tells nothing of products elsewhere', async () => {
		const t = await setup();
		const nord = await t.supplier('Nord');
		const [here, hidden] = [
			await t.product('Hier'),
			await t.product('Fern'),
		];
		await t.assign(nord.id, here);
		await t.assign(nord.id, hidden);
		await prisma.productSpaceSetting.create({
			data: { spaceId: t.spaceId, productId: here },
		});
		const viewer = await t.guest('viewer');
		const list = await ok<{ suppliers: Supplier[] }>(viewer, LIST, {
			spaceId: t.spaceId,
		});
		expect(list.suppliers).toMatchObject([{ productCount: 1 }]);
		expect(
			await ok(viewer, ONE, { spaceId: t.spaceId, id: nord.id })
		).toMatchObject({ productCount: 1 });
		const entries = await t.entriesOf({ supplierId: nord.id }, viewer);
		expect(entries).toMatchObject([
			{ product: { name: 'Hier' }, supplier: { productCount: 1 } },
		]);
		expect(
			reasonOf(
				await gql(viewer, ENTRIES, {
					spaceId: t.spaceId,
					productId: hidden,
				})
			)
		).toBe('NOT_FOUND');
		const csv = (await t.file('export/suppliers.csv', viewer)).body;
		expect(csv).toContain('Hier');
		expect(csv).not.toContain('Fern');
		// One who sees nothing of it still finds the supplier.
		await prisma.productSpaceSetting.deleteMany();
		expect(await t.lines('export/suppliers.csv?locale=de', viewer)).toEqual(
			[
				expect.stringMatching(/^Lieferant;/),
				expect.stringMatching(/^Nord;/),
			]
		);
	});
});

describe('prices', () => {
	/// Everything a person can ask for that touches a supplier's article.
	async function everything(
		t: Awaited<ReturnType<typeof setup>>,
		auth: Auth,
		of: { supplierId: string; productId: string; lotId: string }
	) {
		const { spaceId } = t;
		const texts: string[] = [];
		for (const [query, vars] of [
			[LIST, {}],
			[ONE, { id: of.supplierId }],
			[ENTRIES, { supplierId: of.supplierId }],
			[ENTRIES, { productId: of.productId }],
			[TRACE, { lotId: of.lotId }],
			[LOG, {}],
			[
				`query ($spaceId: ID!, $productId: ID!) {
					productChanges(spaceId: $spaceId, productId: $productId) { fields { field person } } }`,
				{ productId: of.productId },
			],
			[
				`query ($spaceId: ID!) { changes(spaceId: $spaceId) {
					products { id name } lots { id code supplier { name } } } }`,
				{},
			],
			[
				SET,
				{
					input: {
						supplierId: of.supplierId,
						productId: of.productId,
						orderNumber: 'X',
					},
				},
			],
			[UPDATE, { id: of.supplierId, input: { name: 'X', revision: 99 } }],
			[DELETE, { id: of.supplierId, revision: 99 }],
		] as const)
			texts.push((await send(auth, query, { spaceId, ...vars })).body);
		for (const path of [
			'export/suppliers.csv?locale=de',
			'export/suppliers.csv?locale=en',
			'export/products.csv',
			'export/stock.csv',
			'export/movements.csv',
			'changes.csv',
			`lots/${of.lotId}/trace.csv`,
		])
			texts.push(
				(
					await app.inject({
						method: 'GET',
						url: `/api/v1/spaces/${spaceId}/${path}`,
						headers: { authorization: `Bearer ${auth.token}` },
					})
				).body
			);
		return texts;
	}

	async function priced(org: boolean) {
		const t = await setup({ org });
		const nord = await t.supplier('Nord');
		const flour = await t.product('Mehl', { tracking: 'batch' });
		await t.assign(nord.id, flour, { price: '1' });
		await t.assign(nord.id, flour, { price: PRICE });
		await t.receive(flour, { lotCode: 'L1', supplierId: nord.id });
		const { id: lotId } = await prisma.lot.findFirstOrThrow();
		return {
			t,
			of: { supplierId: nord.id, productId: flour, lotId },
		};
	}

	it.each([false, true])(
		'reach nobody who manages nothing (organization: %s)',
		async (org) => {
			const { t, of } = await priced(org);
			for (const role of ['viewer', 'member'] as const) {
				const user = await t.guest(role);
				const texts = await everything(t, user, of);
				expect(texts.filter((x) => LEAK.test(x))).toEqual([]);
				expect(await ok(user, SPACE, { id: t.spaceId })).toMatchObject({
					canSeePrices: false,
				});
				expect(
					await t.entriesOf({ productId: of.productId }, user)
				).toMatchObject([{ price: null, preferred: true }]);
				const [head] = await t.lines(
					'export/suppliers.csv?locale=de',
					user
				);
				expect(head).not.toMatch(/preis/i);
				// Refused, not ignored.
				const set = await gql(user, SET, {
					spaceId: t.spaceId,
					input: {
						supplierId: of.supplierId,
						productId: of.productId,
						price: '3',
					},
				});
				expect(reasonOf(set)).toBe('A-FORBIDDEN');
			}
			expect(
				(
					await prisma.supplierProduct.findFirstOrThrow()
				).price!.toString()
			).toBe(PRICE);
			// The same questions do find it for who may.
			const texts = await everything(t, t.owner, of);
			expect(texts.filter((x) => LEAK.test(x)).length).toBeGreaterThan(5);
		}
	);

	it('are for the managers of any space of the catalog and the admins of the organization', async () => {
		const { t, of } = await priced(true);
		const other = await t.space('Fahrzeug', []);
		const van = await t.guest('manager', { to: other, name: 'van' });
		await prisma.spaceGrant.create({
			data: { spaceId: t.spaceId, userId: van.userId, role: 'viewer' },
		});
		const admin = await t.guest(undefined, {
			orgRole: 'admin',
			name: 'admin',
		});
		for (const user of [van, admin]) {
			expect(
				await t.entriesOf({ productId: of.productId }, user)
			).toMatchObject([{ price: PRICE }]);
			expect(await ok(user, SPACE, { id: t.spaceId })).toMatchObject({
				canSeePrices: true,
			});
		}
		// A manager of another catalog is nobody here.
		const elsewhere = await t.guest('member', { name: 'elsewhere' });
		await prisma.space.create({
			data: {
				ownerUserId: elsewhere.userId,
				name: 'Privat',
				mode: 'business',
				modules: ['orders'],
			},
		});
		expect(
			await t.entriesOf({ productId: of.productId }, elsewhere)
		).toMatchObject([{ price: null }]);
	});
});

describe('export', () => {
	it('has a line for each article, and one for a supplier without any', async () => {
		const t = await setup();
		const nord = await t.supplier('Nord; Süd', {
			customerNumber: '10-4471',
			email: 'n@example.com',
			leadTimeDays: 2,
		});
		await t.supplier('=Leer');
		await t.assign(nord.id, await t.product('Kabel', { baseUnit: 'm' }), {
			orderNumber: 'EN-1',
			price: '0.7425',
			leadTimeDays: 5,
		});
		await t.assign(nord.id, await t.product('Lampe'));
		const [head, ...rows] = await t.lines('export/suppliers.csv?locale=de');
		expect(head).toBe(
			'Lieferant;Kundennummer;E-Mail für Bestellungen;Übliche Lieferzeit in Tagen;Artikel;Bestellnummer;Lieferzeit in Tagen;Bevorzugt;Nettopreis in EUR;Preis je'
		);
		expect(rows.sort()).toEqual([
			'"Nord; Süd";10-4471;n@example.com;2;Kabel;EN-1;5;ja;0,7425;m',
			'"Nord; Süd";10-4471;n@example.com;2;Lampe;;;ja;;Stück',
			"'=Leer;;;;;;;;;",
		]);
		expect((await t.lines('export/suppliers.csv?locale=en'))[0]).toBe(
			'Supplier,Customer number,E-mail for orders,Usual lead time in days,Product,Order number,Lead time in days,Preferred,Net price in EUR,Price per'
		);
	});
});

describe('a large export', () => {
	it('keeps the lines of a supplier together and misses none', async () => {
		const t = await setup();
		const of = { ownerUserId: t.owner.userId };
		const id = (n: number) =>
			`00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
		const many = (count: number) => [...Array(count).keys()];
		// More suppliers and more lines than are read at once.
		await prisma.supplier.createMany({
			data: many(501).map((n) => ({ ...of, id: id(n), name: `S${n}` })),
		});
		await prisma.product.createMany({
			data: many(600).map((n) => ({
				...of,
				id: id(n),
				name: `P${n}`,
				searchText: 'p',
			})),
		});
		const lines = [...many(600).map((n) => [3, n]), [7, 0], [500, 1]] as [
			number,
			number,
		][];
		await prisma.supplierProduct.createMany({
			data: lines.map(([s, p]) => ({
				supplierId: id(s),
				productId: id(p),
			})),
		});
		const rows = (await t.lines('export/suppliers.csv?locale=de'))
			.slice(1)
			.map((l) => l.split(';'));
		const names = rows.map((r) => r[0]!);
		// Each supplier in one block.
		expect(names.filter((n, i) => n !== names[i - 1])).toHaveLength(501);
		const pairs = rows.filter((r) => r[4]).map((r) => `${r[0]} ${r[4]}`);
		expect(pairs.sort()).toEqual(
			lines.map(([s, p]) => `S${s} P${p}`).sort()
		);
		expect(rows).toHaveLength(602 + 498);
	});
});

describe('the change log', () => {
	it('tells of suppliers and their articles in words', async () => {
		const t = await setup();
		const nord = await t.supplier('Nord', { leadTimeDays: 2 });
		const süd = await t.supplier('Süd');
		const cable = await t.product('Kabel', { baseUnit: 'm' });
		await t.assign(nord.id, cable, { price: '0.7425' });
		await t.assign(nord.id, cable, { price: '0.8', orderNumber: 'EN-1' });
		// The same again is no change.
		await t.assign(nord.id, cable, { price: '0.80' });
		await t.assign(süd.id, cable);
		const pair = { spaceId: t.spaceId, productId: cable };
		await ok(t.owner, PREFER, { ...pair, supplierId: süd.id });
		await ok(t.owner, PREFER, { ...pair, supplierId: süd.id });
		await ok(t.owner, REMOVE, { ...pair, supplierId: nord.id });
		await ok(t.owner, UPDATE, {
			spaceId: t.spaceId,
			id: nord.id,
			input: { revision: 1, name: 'Nordwest', leadTimeDays: 3 },
		});
		await ok(t.owner, DELETE, {
			spaceId: t.spaceId,
			id: nord.id,
			revision: 2,
		});
		await prisma.user.updateMany({ data: { locale: 'de' } });
		const { entries } = await ok<{
			entries: { changed: string; what: string[] }[];
		}>(t.owner, LOG, { spaceId: t.spaceId });
		expect(
			entries
				.reverse()
				.map((e) =>
					[e.changed, ...e.what].map((x) => x.replace(/\s/g, ' '))
				)
		).toEqual([
			['Nord', 'Lieferant angelegt'],
			['Süd', 'Lieferant angelegt'],
			['Nord', 'Artikel „Kabel“ zugeordnet', 'Preis: – → 0,7425 € / m'],
			[
				'Nord',
				'Artikel „Kabel“',
				'Bestellnummer: – → „EN-1“',
				'Preis: 0,7425 € / m → 0,80 € / m',
			],
			['Süd', 'Artikel „Kabel“ zugeordnet'],
			['Süd', 'Bevorzugt für den Artikel „Kabel“'],
			['Nord', 'Artikel „Kabel“ nicht mehr zugeordnet'],
			[
				'Nordwest',
				'Name: „Nord“ → „Nordwest“',
				'Übliche Lieferzeit: 2 Tage → 3 Tage',
			],
			['Nordwest', 'Lieferant gelöscht'],
		]);
	});
});

describe('merging products', () => {
	it('moves the suppliers, keeps the entry of the kept product and says so before', async () => {
		const t = await setup();
		const [keep, drop] = [await t.product('A'), await t.product('B')];
		const [both, only] = [
			await t.supplier('Beide'),
			await t.supplier('Nur B'),
		];
		await t.assign(both.id, keep, { price: '1', orderNumber: 'K' });
		await t.assign(only.id, drop, { price: '3', orderNumber: 'O' });
		await t.assign(both.id, drop, { price: '2', orderNumber: 'D' });
		const pair = { spaceId: t.spaceId, keepId: keep, dropId: drop };
		expect(await ok(t.owner, PREVIEW, pair)).toEqual({
			sharedSuppliers: ['Beide'],
			batchSuppliers: [],
		});
		await ok(t.owner, MERGE, pair);
		expect(await t.entriesOf({ productId: keep })).toMatchObject([
			{
				supplier: { name: 'Beide' },
				orderNumber: 'K',
				price: '1',
				preferred: true,
			},
			// It was the preferred one of the other product.
			{
				supplier: { name: 'Nur B' },
				orderNumber: 'O',
				price: '3',
				preferred: false,
			},
		]);
		expect(await prisma.supplierProduct.count()).toBe(2);
	});

	it('takes the preferred one along to a product without', async () => {
		const t = await setup();
		const [keep, drop] = [await t.product('A'), await t.product('B')];
		await t.assign((await t.supplier('X')).id, drop);
		await t.assign((await t.supplier('Y')).id, drop);
		const pair = { spaceId: t.spaceId, keepId: keep, dropId: drop };
		expect(await ok(t.owner, PREVIEW, pair)).toEqual({
			sharedSuppliers: [],
			batchSuppliers: [],
		});
		await ok(t.owner, MERGE, pair);
		expect(await t.entriesOf({ productId: keep })).toMatchObject([
			{ supplier: { name: 'X' }, preferred: true },
			{ supplier: { name: 'Y' }, preferred: false },
		]);
	});

	it('gives a batch both have the supplier that is known', async () => {
		const t = await setup();
		const tracking = { tracking: 'batch' };
		const [keep, drop] = [
			await t.product('A', tracking),
			await t.product('B', tracking),
		];
		const nord = await t.supplier('Nord');
		await t.receive(keep, { lotCode: 'L1' });
		await t.receive(drop, { lotCode: 'L1', supplierId: nord.id });
		await ok(t.owner, MERGE, {
			spaceId: t.spaceId,
			keepId: keep,
			dropId: drop,
		});
		expect(
			await prisma.lot.findFirst({ where: { productId: keep } })
		).toMatchObject({ supplierId: nord.id });
	});

	it('says before which batches lose their supplier', async () => {
		const t = await setup();
		const tracking = { tracking: 'batch' };
		const [keep, drop] = [
			await t.product('A', tracking),
			await t.product('B', tracking),
		];
		const [nord, sued] = [
			await t.supplier('Nord'),
			await t.supplier('Süd'),
		];
		for (const [product, lotCode, supplierId] of [
			[keep, 'L1', nord.id],
			[drop, 'L1', sued.id],
			// Nothing gets lost with the same one, or where only one is known.
			[keep, 'L2', nord.id],
			[drop, 'L2', nord.id],
			[keep, 'L3', null],
			[drop, 'L3', sued.id],
			[drop, 'L4', sued.id],
		] as const)
			await t.receive(product, {
				lotCode,
				...(supplierId && { supplierId }),
			});
		const pair = { spaceId: t.spaceId, keepId: keep, dropId: drop };
		expect(await ok(t.owner, PREVIEW, pair)).toEqual({
			sharedSuppliers: [],
			batchSuppliers: [{ code: 'L1', keep: 'Nord', drop: 'Süd' }],
		});
		await ok(t.owner, MERGE, pair);
		const lots = await prisma.lot.findMany({
			where: { productId: keep },
			include: { supplier: true },
			orderBy: { code: 'asc' },
		});
		expect(lots.map((l) => `${l.code} ${l.supplier?.name}`)).toEqual([
			'L1 Nord',
			'L2 Nord',
			'L3 Süd',
			'L4 Süd',
		]);
	});
});
