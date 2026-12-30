import { beforeEach, describe, expect, it } from 'vitest';
import prisma from '../src/database.js';
import { KNOWN_UNITS } from '../src/services/ShoppingService.js';
import { buildServer } from '../src/server.js';
import { resetDb } from './helpers/db.js';
import { signUpAndSignIn } from './helpers/session.js';
import { uuidv7 } from './helpers/uuid.js';

const app = buildServer();

type Auth = { token: string; userId: string };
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

const codeOf = (res: Res) => res.errors?.[0]?.extensions.code;

const FIELDS =
	'id spaceId name quantity note unit createdById checkedAt checkedById revision product { id name }';
const LIST = `query ($spaceId: ID!, $includeChecked: Boolean) {
	shoppingList(spaceId: $spaceId, includeChecked: $includeChecked) { ${FIELDS} }
}`;
const ADD = `mutation ($input: AddShoppingItemInput!) {
	addShoppingItem(input: $input) { ${FIELDS} }
}`;
const UPDATE = `mutation ($id: ID!, $input: UpdateShoppingItemInput!) {
	updateShoppingItem(id: $id, input: $input) { ${FIELDS} }
}`;
const CHECK = `mutation ($input: CheckShoppingItemInput!) {
	checkShoppingItem(input: $input) { ${FIELDS} }
}`;
const UNCHECK = `mutation ($id: ID!) { uncheckShoppingItem(id: $id) { ${FIELDS} } }`;
const REMOVE = `mutation ($id: ID!) { removeShoppingItem(id: $id) }`;
const CLEAR = `mutation ($spaceId: ID!) { clearCheckedShoppingItems(spaceId: $spaceId) }`;
const CREATE_LOCATION = `mutation ($input: CreateLocationInput!) {
	createLocation(input: $input) { id }
}`;
const CREATE_PRODUCT = `mutation ($spaceId: ID!, $input: CreateProductInput!) {
	createProduct(spaceId: $spaceId, input: $input) { id }
}`;

const user = (email: string) => signUpAndSignIn(app, { email });

async function setup() {
	const alice = await user('alice@example.com');
	const space = await prisma.space.create({
		data: {
			ownerUserId: alice.userId,
			name: 'Home',
			mode: 'household',
			modules: [],
		},
	});
	const loc = await gql(alice, CREATE_LOCATION, {
		input: { spaceId: space.id, name: 'Fridge', type: 'fridge' },
	});
	return {
		alice,
		spaceId: space.id,
		fridge: (loc.data!.createLocation as { id: string }).id,
	};
}

async function add(auth: Auth, input: Record<string, unknown>) {
	const res = await gql(auth, ADD, { input: { id: uuidv7(), ...input } });
	expect(res.errors).toBeUndefined();
	return res.data!.addShoppingItem as {
		id: string;
		checkedAt: string | null;
	};
}

describe('shopping list', () => {
	beforeEach(resetDb);

	it('adding by name does not create a product', async () => {
		const { alice, spaceId } = await setup();
		const item = await add(alice, {
			spaceId,
			name: 'Milch',
			quantity: '2',
		});
		expect(item).toMatchObject({ name: 'Milch', quantity: '2' });
		expect(await prisma.product.count()).toBe(0);
		const list = await gql(alice, LIST, { spaceId });
		expect(list.data!.shoppingList).toHaveLength(1);
	});

	it('adding the same id twice keeps one item, a foreign product is refused', async () => {
		const { alice, spaceId } = await setup();
		const id = uuidv7();
		await gql(alice, ADD, { input: { id, spaceId, name: 'Brot' } });
		const again = await gql(alice, ADD, {
			input: { id, spaceId, name: 'Brot' },
		});
		expect(again.errors).toBeUndefined();
		expect(await prisma.shoppingItem.count()).toBe(1);

		const bob = await user('bob@example.com');
		const bobSpace = await prisma.space.create({
			data: {
				ownerUserId: bob.userId,
				name: 'B',
				mode: 'household',
				modules: [],
			},
		});
		const foreign = await gql(bob, CREATE_PRODUCT, {
			spaceId: bobSpace.id,
			input: { name: 'Secret' },
		});
		const res = await gql(alice, ADD, {
			input: {
				id: uuidv7(),
				spaceId,
				productId: (foreign.data!.createProduct as { id: string }).id,
			},
		});
		expect(codeOf(res)).toBe('VALIDATION');
	});

	it('the units are the ones of the app', () => {
		expect(KNOWN_UNITS).toEqual([
			'Stück',
			'Packung',
			'kg',
			'g',
			'l',
			'ml',
			'm',
		]);
	});

	it('a free-text line keeps its unit, trimmed; empty and too long are handled', async () => {
		const { alice, spaceId } = await setup();
		const item = await add(alice, {
			spaceId,
			name: 'Mandarinen',
			quantity: '1.5',
			unit: ' kg ',
		});
		expect(item).toMatchObject({ unit: 'kg' });
		expect(
			await add(alice, { spaceId, name: 'A', unit: '  ' })
		).toMatchObject({ unit: null });
		for (const unit of ['KG', 'Kiste', 'x'.repeat(21)]) {
			const bad = await gql(alice, ADD, {
				input: { id: uuidv7(), spaceId, name: 'B', unit },
			});
			expect(codeOf(bad)).toBe('VALIDATION');
		}
		const upd = await gql(alice, UPDATE, {
			id: item.id,
			input: { unit: 'g', revision: 1 },
		});
		expect(upd.data!.updateShoppingItem).toMatchObject({ unit: 'g' });
		const clear = await gql(alice, UPDATE, {
			id: item.id,
			input: { unit: null, revision: 2 },
		});
		expect(clear.data!.updateShoppingItem).toMatchObject({ unit: null });
	});

	it('a product line refuses a unit on add and update', async () => {
		const { alice, spaceId } = await setup();
		const created = await gql(alice, CREATE_PRODUCT, {
			spaceId,
			input: { name: 'Butter' },
		});
		const productId = (created.data!.createProduct as { id: string }).id;
		const res = await gql(alice, ADD, {
			input: { id: uuidv7(), spaceId, productId, unit: 'kg' },
		});
		expect(codeOf(res)).toBe('VALIDATION');
		const item = await add(alice, { spaceId, productId });
		expect(item).toMatchObject({ unit: null });
		const upd = await gql(alice, UPDATE, {
			id: item.id,
			input: { unit: 'kg', revision: 1 },
		});
		expect(codeOf(upd)).toBe('VALIDATION');
	});

	it('checking off a free-text line with a unit creates the product with it', async () => {
		const { alice, spaceId, fridge } = await setup();
		const kg = await add(alice, {
			spaceId,
			name: 'Mandarinen',
			unit: 'kg',
		});
		for (const item of [kg]) {
			const res = await gql(alice, CHECK, {
				input: {
					id: item.id,
					receive: {
						movementId: uuidv7(),
						locationId: fridge,
						quantity: '1',
					},
				},
			});
			expect(res.errors).toBeUndefined();
		}
		const units = await prisma.product.findMany({
			orderBy: { name: 'asc' },
			select: { name: true, baseUnit: true },
		});
		expect(units).toEqual([{ name: 'Mandarinen', baseUnit: 'kg' }]);
	});

	it('a check-off answers with the rows of its receipt, also when repeated', async () => {
		const { alice, spaceId, fridge } = await setup();
		const query = CHECK.replace(
			'product {',
			'bookedStockItems { quantity product { name } location { id } } product {'
		);
		const item = await add(alice, { spaceId, name: 'Milch' });
		const input = {
			id: item.id,
			receive: {
				movementId: uuidv7(),
				locationId: fridge,
				quantity: '2',
			},
		};
		for (let i = 0; i < 2; i++) {
			const res = await gql(alice, query, { input });
			expect(res.data!.checkShoppingItem).toMatchObject({
				bookedStockItems: [
					{
						quantity: '2',
						product: { name: 'Milch' },
						location: { id: fridge },
					},
				],
			});
		}
		const plain = await add(alice, { spaceId, name: 'Brot' });
		const res = await gql(alice, query, { input: { id: plain.id } });
		expect(res.data!.checkShoppingItem).toMatchObject({
			bookedStockItems: null,
		});
	});

	it('an item with a product takes its name', async () => {
		const { alice, spaceId } = await setup();
		const created = await gql(alice, CREATE_PRODUCT, {
			spaceId,
			input: { name: 'Butter' },
		});
		const productId = (created.data!.createProduct as { id: string }).id;
		const item = await add(alice, { spaceId, productId });
		expect(item).toMatchObject({
			name: 'Butter',
			product: { id: productId, name: 'Butter' },
		});
	});

	it('a product the viewer cannot see in the catalog is not shown', async () => {
		const { alice, spaceId } = await setup();
		const created = await gql(alice, CREATE_PRODUCT, {
			spaceId,
			input: { name: 'Secret' },
		});
		const productId = (created.data!.createProduct as { id: string }).id;
		await add(alice, { spaceId, productId });
		const bob = await user('bob@example.com');
		await prisma.spaceGrant.create({
			data: { spaceId, userId: bob.userId, role: 'viewer' },
		});
		const list = await gql(bob, LIST, { spaceId });
		expect(list.errors).toBeUndefined();
		expect(list.data!.shoppingList).toMatchObject([
			{ name: 'Secret', product: null },
		]);
		expect(
			(await gql(alice, LIST, { spaceId })).data!.shoppingList
		).toMatchObject([{ product: { id: productId } }]);
	});

	it('viewer cannot add', async () => {
		const { alice, spaceId } = await setup();
		const bob = await user('bob@example.com');
		await prisma.spaceGrant.create({
			data: { spaceId, userId: bob.userId, role: 'viewer' },
		});
		const item = await add(alice, { spaceId, name: 'Milch' });
		const res = await gql(bob, ADD, {
			input: { id: uuidv7(), spaceId, name: 'Eier' },
		});
		expect(codeOf(res)).toBe('A-FORBIDDEN');
		expect(
			(await gql(bob, LIST, { spaceId })).data!.shoppingList
		).toHaveLength(1);
		expect(codeOf(await gql(bob, CHECK, { input: { id: item.id } }))).toBe(
			'A-FORBIDDEN'
		);
		expect(codeOf(await gql(bob, REMOVE, { id: item.id }))).toBe(
			'A-FORBIDDEN'
		);
	});

	it('a stranger sees nothing', async () => {
		const { alice, spaceId } = await setup();
		const item = await add(alice, { spaceId, name: 'Milch' });
		const eve = await user('eve@example.com');
		expect(codeOf(await gql(eve, LIST, { spaceId }))).toBe('NOT_FOUND');
		expect(codeOf(await gql(eve, CHECK, { input: { id: item.id } }))).toBe(
			'NOT_FOUND'
		);
	});

	it('updates with a revision and reports a conflict', async () => {
		const { alice, spaceId } = await setup();
		const item = await add(alice, { spaceId, name: 'Milch' });
		const ok = await gql(alice, UPDATE, {
			id: item.id,
			input: { name: 'Hafermilch', quantity: '3', revision: 1 },
		});
		expect(ok.data!.updateShoppingItem).toMatchObject({
			name: 'Hafermilch',
			quantity: '3',
			revision: 2,
		});
		const stale = await gql(alice, UPDATE, {
			id: item.id,
			input: { name: 'x', revision: 1 },
		});
		expect(codeOf(stale)).toBe('CONFLICT');
	});

	it('checks off, unchecks and lists checked ones on request', async () => {
		const { alice, spaceId } = await setup();
		const item = await add(alice, { spaceId, name: 'Milch' });
		const checked = await gql(alice, CHECK, { input: { id: item.id } });
		expect(checked.data!.checkShoppingItem).toMatchObject({
			checkedById: alice.userId,
		});
		expect(
			(await gql(alice, LIST, { spaceId })).data!.shoppingList
		).toHaveLength(0);
		expect(
			(await gql(alice, LIST, { spaceId, includeChecked: true })).data!
				.shoppingList
		).toHaveLength(1);
		const back = await gql(alice, UNCHECK, { id: item.id });
		expect(back.data!.uncheckShoppingItem).toMatchObject({
			checkedAt: null,
		});
	});

	it('checking off with receive books once and checks the item in one transaction', async () => {
		const { alice, spaceId, fridge } = await setup();
		const item = await add(alice, { spaceId, name: 'Milch' });
		const receive = {
			movementId: uuidv7(),
			locationId: fridge,
			quantity: '2',
			expiresOn: '2027-01-31',
		};
		const res = await gql(alice, CHECK, {
			input: { id: item.id, receive },
		});
		expect(res.errors).toBeUndefined();
		expect(res.data!.checkShoppingItem).toMatchObject({
			checkedById: alice.userId,
		});
		expect(await prisma.product.count()).toBe(1);
		const rows = await prisma.stockItem.findMany();
		expect(rows).toHaveLength(1);
		expect(rows[0]!.quantity.toString()).toBe('2');
		expect(await prisma.movement.count()).toBe(1);

		// A failing booking leaves the item unchecked.
		const other = await add(alice, { spaceId, name: 'Brot' });
		const bad = await gql(alice, CHECK, {
			input: {
				id: other.id,
				receive: {
					movementId: uuidv7(),
					locationId: uuidv7(),
					quantity: '1',
				},
			},
		});
		expect(codeOf(bad)).toBe('VALIDATION');
		expect(
			(
				await prisma.shoppingItem.findUniqueOrThrow({
					where: { id: other.id },
				})
			).checkedAt
		).toBeNull();
		expect(await prisma.movement.count()).toBe(1);
	});

	it('rolls the check-off back when the booking fails after it', async () => {
		const { alice, spaceId, fridge } = await setup();
		const item = await add(alice, { spaceId, name: 'Milch' });
		const original = prisma.$transaction.bind(prisma);
		// The booking's last read fails, after the item was marked.
		(prisma as unknown as { $transaction: unknown }).$transaction = (
			fn: (tx: unknown) => Promise<unknown>,
			opts: unknown
		) =>
			(original as (f: unknown, o: unknown) => Promise<unknown>)(
				(tx: Record<string, unknown>) =>
					fn(
						new Proxy(tx, {
							get(target, key) {
								if (key !== 'movement')
									return Reflect.get(target, key);
								return new Proxy(target.movement as object, {
									get(m, k) {
										if (k === 'findUniqueOrThrow') {
											return () =>
												Promise.reject(
													new Error('boom')
												);
										}
										const v = Reflect.get(m, k) as unknown;
										return typeof v === 'function'
											? (
													v as (
														...a: unknown[]
													) => unknown
												).bind(m)
											: v;
									},
								});
							},
						})
					),
				opts
			);
		try {
			const res = await gql(alice, CHECK, {
				input: {
					id: item.id,
					receive: {
						movementId: uuidv7(),
						locationId: fridge,
						quantity: '1',
					},
				},
			});
			expect(res.errors).toBeDefined();
		} finally {
			(prisma as unknown as { $transaction: unknown }).$transaction =
				original;
		}
		expect(
			(
				await prisma.shoppingItem.findUniqueOrThrow({
					where: { id: item.id },
				})
			).checkedAt
		).toBeNull();
		expect(await prisma.movement.count()).toBe(0);
		expect(await prisma.stockItem.count()).toBe(0);
		expect(await prisma.product.count()).toBe(0);
	});

	it('sending the same check-off twice books once', async () => {
		const { alice, spaceId, fridge } = await setup();
		const item = await add(alice, { spaceId, name: 'Milch' });
		const input = {
			id: item.id,
			receive: {
				movementId: uuidv7(),
				locationId: fridge,
				quantity: '2',
			},
		};
		const first = await gql(alice, CHECK, { input });
		const second = await gql(alice, CHECK, { input });
		expect(second.errors).toBeUndefined();
		expect(second.data).toEqual(first.data);
		expect(await prisma.movement.count()).toBe(1);
		expect(
			(await prisma.stockItem.findMany())[0]!.quantity.toString()
		).toBe('2');
		// Another booking for an already checked item is refused.
		const third = await gql(alice, CHECK, {
			input: {
				id: item.id,
				receive: {
					movementId: uuidv7(),
					locationId: fridge,
					quantity: '2',
				},
			},
		});
		expect(codeOf(third)).toBe('VALIDATION');
		expect(await prisma.movement.count()).toBe(1);
	});

	it('uses the product of the item when receiving', async () => {
		const { alice, spaceId, fridge } = await setup();
		const created = await gql(alice, CREATE_PRODUCT, {
			spaceId,
			input: { name: 'Butter' },
		});
		const productId = (created.data!.createProduct as { id: string }).id;
		const item = await add(alice, { spaceId, productId });
		await gql(alice, CHECK, {
			input: {
				id: item.id,
				receive: {
					movementId: uuidv7(),
					locationId: fridge,
					quantity: '1',
				},
			},
		});
		expect(await prisma.product.count()).toBe(1);
		expect((await prisma.stockItem.findFirstOrThrow()).productId).toBe(
			productId
		);
	});

	it('clear removes only checked items', async () => {
		const { alice, spaceId } = await setup();
		const a = await add(alice, { spaceId, name: 'A' });
		await add(alice, { spaceId, name: 'B' });
		await gql(alice, CHECK, { input: { id: a.id } });
		const res = await gql(alice, CLEAR, { spaceId });
		expect(res.data!.clearCheckedShoppingItems).toBe(1);
		const left = await prisma.shoppingItem.findMany();
		expect(left.map((i) => i.name)).toEqual(['B']);
	});

	it('removes an item', async () => {
		const { alice, spaceId } = await setup();
		const item = await add(alice, { spaceId, name: 'A' });
		expect(
			(await gql(alice, REMOVE, { id: item.id })).data!.removeShoppingItem
		).toBe(true);
		expect(await prisma.shoppingItem.count()).toBe(0);
	});
});
