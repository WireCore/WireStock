import { readdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import prisma from '../src/database.js';
import { buildServer } from '../src/server.js';
import {
	addCode,
	addUnit as createUnit,
	findProduct,
	removeCode,
	setImage,
} from '../src/services/ProductService.js';
import { resetDb } from './helpers/db.js';
import { signUpAndSignIn } from './helpers/session.js';
import { uuidv7 } from './helpers/uuid.js';

const app = buildServer();
beforeEach(resetDb);

type Auth = { token: string; userId: string };
type Unit = { id: string; name: string; factor: string; codes: string[] };
type Product = {
	id: string;
	revision: number;
	codes: string[];
	units: Unit[];
};
type Movement = {
	quantity: string;
	unitName: string | null;
	unitQuantity: string | null;
};
type Res = {
	data?: Record<string, unknown> | null;
	errors?: { message: string; extensions: { code: string } }[];
};

async function gql(auth: Auth, query: string, variables: object = {}) {
	const res = await app.inject({
		method: 'POST',
		url: '/graphql',
		headers: { authorization: `Bearer ${auth.token}` },
		payload: { query, variables },
	});
	return res.json<Res>();
}
async function ok(auth: Auth, query: string, variables: object = {}) {
	const res = await gql(auth, query, variables);
	expect(res.errors).toBeUndefined();
	return res.data!;
}
const codeOf = (res: Res) => res.errors?.[0]?.extensions.code;

const P = 'id revision codes units { id name factor codes }';
const M = 'movement { quantity unitName unitQuantity }';
const ADD = `mutation ($spaceId: ID!, $productId: ID!, $input: AddProductUnitInput!) {
	addProductUnit(spaceId: $spaceId, productId: $productId, input: $input) { ${P} }
}`;
const UPDATE = `mutation ($spaceId: ID!, $productId: ID!, $unitId: ID!, $input: UpdateProductUnitInput!) {
	updateProductUnit(spaceId: $spaceId, productId: $productId, unitId: $unitId, input: $input) { ${P} }
}`;
const REMOVE = `mutation ($spaceId: ID!, $productId: ID!, $unitId: ID!) {
	removeProductUnit(spaceId: $spaceId, productId: $productId, unitId: $unitId) { ${P} }
}`;
const ADD_CODE = `mutation ($spaceId: ID!, $id: ID!, $code: String!, $unitId: ID) {
	addProductCode(spaceId: $spaceId, id: $id, code: $code, unitId: $unitId) { ${P} }
}`;
const UPDATE_PRODUCT = `mutation ($spaceId: ID!, $id: ID!, $input: UpdateProductInput!) {
	updateProduct(spaceId: $spaceId, id: $id, input: $input) { ${P} }
}`;
const PRODUCTS = `query ($spaceId: ID!) { products(spaceId: $spaceId) { ${P} } }`;
const BOOK = `mutation ($input: BookingInput!) { book(input: $input) { ${M} } }`;
const LOOKUP = `query ($spaceId: ID!, $code: String!) {
	lookupCode(spaceId: $spaceId, code: $code) { product { id } unit { id name factor } }
}`;
const CHANGES = `query ($spaceId: ID!, $since: String) {
	changes(spaceId: $spaceId, since: $since) { cursor products { ${P} } }
}`;

async function setup() {
	const user = (email: string) => signUpAndSignIn(app, { email });
	const owner = await user('owner@example.com');
	const space = await prisma.space.create({
		data: {
			ownerUserId: owner.userId,
			name: 'Shop',
			mode: 'business',
			modules: [],
		},
	});
	const spaceId = space.id;
	const location = await prisma.location.create({
		data: { spaceId, name: 'Shelf', type: 'shelf' },
	});
	const product = (name: string) =>
		prisma.product.create({
			data: { ownerUserId: owner.userId, name, searchText: name },
		});
	const p = await product('Cola');
	const addUnit = async (
		name: string,
		factor: string,
		code?: string,
		productId = p.id
	) => {
		const data = await ok(owner, ADD, {
			spaceId,
			productId,
			input: { name, factor, code },
		});
		const units = (data.addProductUnit as Product).units;
		return units.find((u) => u.name === name)!;
	};
	const booking = (input: object) => ({
		movementId: uuidv7(),
		spaceId,
		type: 'receive',
		productId: p.id,
		locationId: location.id,
		...input,
	});
	const book = async (input: object) =>
		(
			(await ok(owner, BOOK, { input: booking(input) })).book as {
				movement: Movement;
			}
		).movement;
	return {
		owner,
		user,
		spaceId,
		location,
		p,
		product,
		addUnit,
		booking,
		book,
	};
}

describe('product units', () => {
	it('adds, updates and removes units with their codes', async () => {
		const { owner, spaceId, p, addUnit } = await setup();
		const box = await addUnit('Karton', '120', '4000 1');
		expect(box).toMatchObject({ factor: '120', codes: ['40001'] });
		const ids = { spaceId, productId: p.id, unitId: box.id };
		await ok(owner, ADD_CODE, {
			spaceId,
			id: p.id,
			code: '40002',
			unitId: box.id,
		});
		const updated = (
			await ok(owner, UPDATE, { ...ids, input: { factor: '100.5' } })
		).updateProductUnit as Product;
		expect(updated).toMatchObject({
			revision: 4,
			codes: ['40001', '40002'],
		});
		expect(updated.units).toEqual([
			{
				id: box.id,
				name: 'Karton',
				factor: '100.5',
				codes: ['40001', '40002'],
			},
		]);
		const removed = (await ok(owner, REMOVE, ids))
			.removeProductUnit as Product;
		expect(removed).toMatchObject({ revision: 5, codes: [], units: [] });
		expect(await prisma.productCode.count()).toBe(0);
	});

	it('refuses bad names, factors, a 21st unit and a taken code', async () => {
		const { owner, spaceId, p, product, addUnit } = await setup();
		const add = (name: string, factor: string, code?: string) =>
			gql(owner, ADD, {
				spaceId,
				productId: p.id,
				input: { name, factor, code },
			});
		const box = await addUnit('Karton', '120', '40001');
		for (const [name, factor] of [
			['', '1'],
			['x'.repeat(33), '1'],
			['karton', '2'],
			['STÜCK', '2'],
			['Zero', '0'],
			['Minus', '-1'],
		] as const) {
			expect(codeOf(await add(name, factor))).toBe('VALIDATION');
		}
		const other = await product('Fanta');
		expect(
			codeOf(
				await gql(owner, ADD, {
					spaceId,
					productId: other.id,
					input: { name: 'Kiste', factor: '2', code: '40001' },
				})
			)
		).toBe('VALIDATION');
		expect(await prisma.productUnit.count()).toBe(1);
		// A unit of another product.
		expect(
			codeOf(
				await gql(owner, ADD_CODE, {
					spaceId,
					id: other.id,
					code: '40009',
					unitId: box.id,
				})
			)
		).toBe('VALIDATION');
		expect(
			codeOf(
				await gql(owner, UPDATE, {
					spaceId,
					productId: other.id,
					unitId: box.id,
					input: { factor: '2' },
				})
			)
		).toBe('VALIDATION');
		// The base unit cannot be renamed to a unit's name.
		expect(
			codeOf(
				await gql(owner, UPDATE_PRODUCT, {
					spaceId,
					id: p.id,
					input: { baseUnit: 'KARTON', revision: 2 },
				})
			)
		).toBe('VALIDATION');
		// Only the database's collation sees these two as one name.
		expect((await add('Kartón', '2')).errors?.[0]?.message).toBe(
			'Unit name already used'
		);
		expect((await add('Kiste', '2', '40001')).errors?.[0]?.message).toBe(
			'Code already in this catalog'
		);
		for (let i = 1; i < 20; i++) await addUnit(`U${i}`, '2');
		expect(codeOf(await add('U20', '2'))).toBe('VALIDATION');
	});

	it('allows managers only', async () => {
		const { owner, user, spaceId, p, addUnit } = await setup();
		const unit = await addUnit('Karton', '120');
		const calls = [
			[ADD, { input: { name: 'Kiste', factor: '2' } }],
			[UPDATE, { unitId: unit.id, input: { factor: '2' } }],
			[REMOVE, { unitId: unit.id }],
		] as [string, object][];
		calls.push([ADD_CODE, { id: p.id, code: '1', unitId: unit.id }]);
		for (const [role, refusal] of [
			['viewer', 'A-FORBIDDEN'],
			['member', 'A-FORBIDDEN'],
			[null, 'NOT_FOUND'],
		] as const) {
			const who = await user(`${role}@example.com`);
			if (role) {
				await prisma.spaceGrant.create({
					data: { spaceId, userId: who.userId, role },
				});
			}
			for (const [query, vars] of calls) {
				const res = await gql(who, query, {
					spaceId,
					productId: p.id,
					...vars,
				});
				expect(codeOf(res)).toBe(refusal);
			}
		}
		const manager = await user('manager@example.com');
		await prisma.spaceGrant.create({
			data: { spaceId, userId: manager.userId, role: 'manager' },
		});
		for (const [query, vars] of [calls[3]!, ...calls.slice(0, 3)]) {
			await ok(manager, query, { spaceId, productId: p.id, ...vars });
		}
		await ok(owner, PRODUCTS, { spaceId });
	});

	it('moves a code of the same product between it and its units', async () => {
		const { owner, spaceId, p, product, addUnit } = await setup();
		const box = await addUnit('Karton', '120');
		const code = async (id: string, unitId?: string) =>
			gql(owner, ADD_CODE, { spaceId, id, code: '40001', unitId });
		const unitCodes = async (id: string, unitId?: string) => {
			const res = await code(id, unitId);
			expect(res.errors).toBeUndefined();
			const after = res.data!.addProductCode as Product;
			expect(after.codes).toEqual(['40001']);
			return after.units[0]?.codes;
		};
		expect(await unitCodes(p.id)).toEqual([]);
		expect(await unitCodes(p.id, box.id)).toEqual(['40001']);
		expect(await unitCodes(p.id)).toEqual([]);
		const other = await product('Fanta');
		expect(codeOf(await code(other.id))).toBe('VALIDATION');
		expect(codeOf(await code(p.id, ''))).toBe('VALIDATION');
		expect(await prisma.productCode.count()).toBe(1);
	});

	it('keeps image writes and parallel unit and code changes apart', async () => {
		const { p, addUnit, owner, spaceId } = await setup();
		const by = { userId: owner.userId, spaceId };
		await addUnit('Karton', '120');
		const product = (await findProduct({ id: p.id }))!;
		// One image write after the other (they collide among themselves),
		// all of them against parallel unit and code changes.
		const images = async () => {
			for (let i = 0; i < 40; i++)
				await setImage(by, product, `file${i}`);
		};
		const work: Promise<unknown>[] = [images()];
		for (let i = 0; i < 15; i++) {
			work.push(
				addCode(by, product, `7${i}`),
				addCode(by, product, `8${i}`).then(() =>
					removeCode(by, product, `8${i}`)
				),
				createUnit(by, product, { name: `U${i}`, factor: '2' })
			);
		}
		const failed = (await Promise.allSettled(work)).flatMap((r) =>
			r.status === 'rejected' ? [String(r.reason)] : []
		);
		expect(failed).toEqual([]);
	});

	it('names the unit but not the hidden product of a scanned code', async () => {
		const { user, spaceId, addUnit } = await setup();
		await addUnit('Karton', '120', '40001');
		const member = await user('member@example.com');
		await prisma.spaceGrant.create({
			data: { spaceId, userId: member.userId, role: 'member' },
		});
		expect(
			(await ok(member, LOOKUP, { spaceId, code: '40001' })).lookupCode
		).toMatchObject({
			product: null,
			unit: { name: 'Karton', factor: '120' },
		});
	});

	it('returns the units with a CONFLICT', async () => {
		const { owner, spaceId, p, addUnit } = await setup();
		const box = await addUnit('Karton', '120', '40001');
		const res = await gql(owner, UPDATE_PRODUCT, {
			spaceId,
			id: p.id,
			input: { name: 'New', revision: 1 },
		});
		expect(res.errors?.[0]?.extensions).toMatchObject({
			code: 'CONFLICT',
			current: {
				units: [
					{
						id: box.id,
						name: 'Karton',
						factor: '120',
						codes: ['40001'],
					},
				],
			},
		});
	});

	it('loads the units of a list in one query', async () => {
		const { owner, spaceId, product, addUnit } = await setup();
		await addUnit('Karton', '120');
		for (const name of ['A', 'B']) {
			await addUnit('Kiste', '2', undefined, (await product(name)).id);
		}
		const spy = vi.spyOn(prisma.productUnit, 'findMany');
		const data = await ok(owner, PRODUCTS, { spaceId });
		expect((data.products as Product[]).map((x) => x.units.length)).toEqual(
			[1, 1, 1]
		);
		expect(spy).toHaveBeenCalledTimes(1);
		spy.mockRestore();
	});

	it('lookupCode tells the unit and changes carry unit edits', async () => {
		const { owner, spaceId, p, addUnit } = await setup();
		const before = (await ok(owner, CHANGES, { spaceId })).changes as {
			cursor: string;
		};
		// Past the cursor's 10 s margin.
		await prisma.product.update({
			where: { id: p.id },
			data: { updatedAt: new Date(Date.now() - 60_000) },
		});
		const box = await addUnit('Karton', '120', '40001');
		await ok(owner, ADD_CODE, { spaceId, id: p.id, code: '50001' });
		expect(
			(await ok(owner, LOOKUP, { spaceId, code: '40001' })).lookupCode
		).toEqual({
			product: { id: p.id },
			unit: { id: box.id, name: 'Karton', factor: '120' },
		});
		expect(
			(await ok(owner, LOOKUP, { spaceId, code: '50001' })).lookupCode
		).toEqual({ product: { id: p.id }, unit: null });
		const after = (
			await ok(owner, CHANGES, { spaceId, since: before.cursor })
		).changes as { products: Product[] };
		expect(after.products[0]?.units[0]?.name).toBe('Karton');
	});
});

describe('booking in a unit', () => {
	it('converts every type and rounds half up', async () => {
		const { addUnit, book, spaceId } = await setup();
		const box = await addUnit('Karton', '120');
		const half = await addUnit('Drittel', '0.333');
		const unitId = box.id;
		expect(await book({ unitId, quantity: '2' })).toEqual({
			quantity: '240',
			unitName: 'Karton',
			unitQuantity: '2',
		});
		expect(
			await book({ type: 'consume', unitId, quantity: '0.5' })
		).toMatchObject({ quantity: '-60', unitQuantity: '0.5' });
		const target = await prisma.location.create({
			data: { spaceId, name: 'Cellar', type: 'room' },
		});
		expect(
			await book({
				type: 'move',
				unitId,
				quantity: '1',
				toLocationId: target.id,
			})
		).toMatchObject({ quantity: '120', unitQuantity: '1' });
		// 180 - 120 = 60 left; counted 1 Karton.
		expect(
			await book({ type: 'adjust', unitId, quantity: '1' })
		).toMatchObject({ quantity: '60', unitQuantity: '1' });
		expect(
			await book({ type: 'adjust', unitId, quantity: '0' })
		).toMatchObject({ quantity: '-120', unitQuantity: '0' });
		// 0.5 * 0.333 = 0.1665 -> 0.167
		expect(await book({ unitId: half.id, quantity: '0.5' })).toMatchObject({
			quantity: '0.167',
		});
		expect(await book({ quantity: '1' })).toEqual({
			quantity: '1',
			unitName: null,
			unitQuantity: null,
		});
	});

	it('refuses foreign units, a zero result, overflow and empty', async () => {
		const { owner, product, addUnit, booking } = await setup();
		const box = await addUnit('Karton', '120');
		const tiny = await addUnit('Prise', '0.001');
		const other = await product('Fanta');
		const foreign = await addUnit('Kiste', '2', undefined, other.id);
		for (const input of [
			{ unitId: foreign.id, quantity: '1' },
			{ unitId: 'nope', quantity: '1' },
			{ unitId: tiny.id, quantity: '0.4' },
			{ unitId: box.id, quantity: '999999999999999' },
			{ type: 'empty', unitId: box.id },
		]) {
			const res = await gql(owner, BOOK, { input: booking(input) });
			expect(codeOf(res)).toBe('VALIDATION');
		}
		expect(await prisma.movement.count()).toBe(0);
	});

	it('replays a retry and keeps history when the factor changes', async () => {
		const { owner, spaceId, p, addUnit, booking } = await setup();
		const box = await addUnit('Karton', '120');
		const input = booking({ unitId: box.id, quantity: '2' });
		await ok(owner, BOOK, { input });
		await ok(owner, UPDATE, {
			spaceId,
			productId: p.id,
			unitId: box.id,
			input: { factor: '10' },
		});
		const again = await ok(owner, BOOK, { input });
		expect((again.book as { movement: Movement }).movement.quantity).toBe(
			'240'
		);
		expect(await prisma.movement.count()).toBe(1);
		const res = await gql(owner, BOOK, {
			input: { ...input, unitId: undefined },
		});
		expect(codeOf(res)).toBe('VALIDATION');
	});

	it('converts with the factor the person saw', async () => {
		const { owner, spaceId, p, addUnit, booking, book } = await setup();
		const box = await addUnit('Karton', '120');
		const seen = { unitId: box.id, unitFactor: '120', quantity: '2' };
		await ok(owner, UPDATE, {
			spaceId,
			productId: p.id,
			unitId: box.id,
			input: { factor: '100' },
		});
		expect(await book(seen)).toEqual({
			quantity: '240',
			unitName: 'Karton',
			unitQuantity: '2',
		});
		const input = booking(seen);
		await ok(owner, BOOK, { input });
		// Another factor is another booking.
		expect(
			codeOf(
				await gql(owner, BOOK, {
					input: { ...input, unitFactor: '100' },
				})
			)
		).toBe('VALIDATION');
		await ok(owner, REMOVE, { spaceId, productId: p.id, unitId: box.id });
		// A stored booking still replays; a queued one still arrives.
		await ok(owner, BOOK, { input });
		expect(await book(seen)).toEqual({
			quantity: '240',
			unitName: null,
			unitQuantity: null,
		});
		expect(await prisma.movement.count()).toBe(3);
		for (const bad of [
			{ unitId: box.id, quantity: '1' },
			{ unitId: box.id, unitFactor: '0', quantity: '1' },
			{ unitId: box.id, unitFactor: '-2', quantity: '1' },
			{ unitFactor: '2', quantity: '1' },
			{ unitId: '', quantity: '1' },
			{ unitId: '', unitFactor: '2', quantity: '1' },
			{ type: 'empty', unitId: '' },
		]) {
			const res = await gql(owner, BOOK, { input: booking(bad) });
			expect(codeOf(res)).toBe('VALIDATION');
		}
		expect(await prisma.movement.count()).toBe(3);
	});

	it('keeps the hash of a booking without a unit', async () => {
		const { owner, spaceId, p, location, booking } = await setup();
		const input = booking({ quantity: '2' });
		await ok(owner, BOOK, { input });
		// Computed as releases without units did.
		const hash = createHash('sha256')
			.update(
				JSON.stringify([
					owner.userId,
					{
						spaceId,
						type: 'receive',
						productId: p.id,
						productName: null,
						code: null,
						locationId: location.id,
						toLocationId: null,
						quantity: '2',
						expiresOn: null,
						note: null,
						occurredAt: null,
					},
				])
			)
			.digest('hex');
		const stored = await prisma.movement.findUniqueOrThrow({
			where: { id: input.movementId },
		});
		expect(stored.payloadHash).toBe(hash);
	});

	it('receives a shopping item in a unit', async () => {
		const { owner, spaceId, p, location, addUnit } = await setup();
		const box = await addUnit('Karton', '120');
		const id = uuidv7();
		await ok(
			owner,
			`mutation ($input: AddShoppingItemInput!) { addShoppingItem(input: $input) { id } }`,
			{ input: { id, spaceId, productId: p.id } }
		);
		await ok(
			owner,
			`mutation ($input: CheckShoppingItemInput!) { checkShoppingItem(input: $input) { id } }`,
			{
				input: {
					id,
					receive: {
						movementId: uuidv7(),
						locationId: location.id,
						quantity: '2',
						unitId: box.id,
						// The factor seen, not today's.
						unitFactor: '100',
					},
				},
			}
		);
		const movement = await prisma.movement.findFirstOrThrow();
		expect(movement.quantity?.toString()).toBe('200');
		expect(movement.unitName).toBe('Karton');
	});

	it('exports the unit columns', async () => {
		const { owner, spaceId, addUnit, book } = await setup();
		await addUnit('Packung', '12');
		const box = await addUnit('Karton', '120.5');
		await book({ unitId: box.id, quantity: '1.5' });
		const csv = async (kind: string) =>
			(
				await app.inject({
					method: 'GET',
					url: `/api/v1/spaces/${spaceId}/export/${kind}.csv?locale=de`,
					headers: { authorization: `Bearer ${owner.token}` },
				})
			).body.split('\r\n');
		const [head, row] = await csv('movements');
		expect(head).toMatch(/;Notiz;Einheit;Menge in Einheit$/);
		expect(row).toMatch(/;Karton;1,5$/);
		const [productHead, productRow] = await csv('products');
		expect(productHead).toMatch(/;Einheiten;Mindestbestand;Standard-Ort;/);
		expect(productRow).toMatch(/;"Packung=12;Karton=120,5";;;$/);
	});
});

it('the migration switches units on for business spaces only', async () => {
	const { owner } = await setup();
	const make = (mode: 'business' | 'household', modules: string[]) =>
		prisma.space.create({
			data: { ownerUserId: owner.userId, name: mode, mode, modules },
		});
	const spaces = [
		await make('business', ['shopping']),
		await make('business', ['units']),
		await make('household', ['expiry']),
	];
	const dir = new URL('../prisma/migrations/', import.meta.url);
	const name = readdirSync(dir).find((d) => d.endsWith('_units'))!;
	const sql = readFileSync(new URL(`${name}/migration.sql`, dir), 'utf8');
	const update = /^UPDATE [^;]+;/m.exec(sql)![0];
	await prisma.$executeRawUnsafe(update);
	const modules = await Promise.all(
		spaces.map((s) =>
			prisma.space.findUniqueOrThrow({ where: { id: s.id } })
		)
	);
	expect(modules.map((s) => s.modules)).toEqual([
		['shopping', 'units'],
		['units'],
		['expiry'],
	]);
});
