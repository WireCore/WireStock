import { beforeEach, describe, expect, it } from 'vitest';
import prisma from '../src/database.js';
import { buildServer } from '../src/server.js';
import { resetDb } from './helpers/db.js';
import { signUpAndSignIn } from './helpers/session.js';
import { uuidv7 } from './helpers/uuid.js';

const app = buildServer();

type Auth = { token: string; userId: string };
type Item = {
	id: string;
	quantity: string;
	expiresOn: string | null;
	needsReview: boolean;
	product: { id: string; name: string; codes: string[] };
	location: { id: string };
};
type Movement = {
	id: string;
	type: string;
	quantity: string | null;
	userId: string;
	product: { id: string } | null;
	fromLocation: { id: string } | null;
	toLocation: { id: string } | null;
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

const codeOf = (res: Res) => res.errors?.[0]?.extensions.code;

const ITEM =
	'id quantity expiresOn needsReview product { id name codes } location { id }';
const BOOK = `mutation ($input: BookingInput!) {
	book(input: $input) {
		movement { id type quantity userId product { id } fromLocation { id } toLocation { id } }
		stockItems { ${ITEM} }
	}
}`;
const STOCK = `query ($spaceId: ID!, $locationId: ID, $includeSublocations: Boolean, $search: String, $expiringWithinDays: Int, $sort: StockSort) {
	stock(spaceId: $spaceId, locationId: $locationId, includeSublocations: $includeSublocations, search: $search, expiringWithinDays: $expiringWithinDays, sort: $sort) { ${ITEM} }
}`;
const TOTALS = `query ($spaceId: ID!, $search: String) {
	stockTotals(spaceId: $spaceId, search: $search) { quantity product { name } }
}`;
const HISTORY = `query ($spaceId: ID!, $productId: ID, $locationId: ID, $userId: ID, $take: Int, $before: ID) {
	movements(spaceId: $spaceId, productId: $productId, locationId: $locationId, userId: $userId, take: $take, before: $before) { id type quantity userId }
}`;
const CREATE_LOCATION = `mutation ($input: CreateLocationInput!) {
	createLocation(input: $input) { id }
}`;
const MOVE_LOCATION = `mutation ($input: MoveLocationInput!) {
	moveLocation(input: $input) { id parent { id } }
}`;
const CREATE_PRODUCT = `mutation ($spaceId: ID!, $input: CreateProductInput!) {
	createProduct(spaceId: $spaceId, input: $input) { id }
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

async function location(
	auth: Auth,
	input: Record<string, unknown>
): Promise<string> {
	const res = await gql(auth, CREATE_LOCATION, { input });
	expect(res.errors).toBeUndefined();
	return (res.data!.createLocation as { id: string }).id;
}

/// Alice's Home with Kitchen > Fridge.
async function setup() {
	const alice = await user('alice@example.com');
	const spaceId = await privateSpace(alice);
	const kitchen = await location(alice, {
		spaceId,
		name: 'Kitchen',
		type: 'room',
	});
	const fridge = await location(alice, {
		spaceId,
		parentId: kitchen,
		name: 'Fridge',
		type: 'fridge',
	});
	return { alice, spaceId, kitchen, fridge };
}

async function book(auth: Auth, input: Record<string, unknown>) {
	return gql(auth, BOOK, { input: { movementId: uuidv7(), ...input } });
}

async function booked(auth: Auth, input: Record<string, unknown>) {
	const res = await book(auth, input);
	expect(res.errors).toBeUndefined();
	return res.data!.book as { movement: Movement; stockItems: Item[] };
}

const rows = (productId: string) =>
	prisma.stockItem.findMany({
		where: { productId },
		orderBy: { expiresOn: 'asc' },
	});
const quantities = async (productId: string) =>
	(await rows(productId)).map((r) => [
		r.expiresOn?.toISOString().slice(0, 10) ?? null,
		r.quantity.toString(),
	]);

describe('stock', () => {
	beforeEach(resetDb);

	it('receive with a free-text name creates the product and the stock', async () => {
		const { alice, spaceId, fridge } = await setup();
		const { movement, stockItems } = await booked(alice, {
			spaceId,
			type: 'receive',
			productName: 'Milch',
			locationId: fridge,
			quantity: '2',
		});
		expect(movement).toMatchObject({
			type: 'receive',
			quantity: '2',
			userId: alice.userId,
			toLocation: { id: fridge },
		});
		expect(stockItems).toEqual([
			expect.objectContaining({
				quantity: '2',
				expiresOn: null,
				needsReview: false,
				product: expect.objectContaining({ name: 'Milch' }),
				location: { id: fridge },
			}),
		]);
		expect(await prisma.product.count()).toBe(1);
		// A second free-text receive of the same name reuses the product.
		await booked(alice, {
			spaceId,
			type: 'receive',
			productName: 'milch',
			locationId: fridge,
			quantity: '1.5',
		});
		expect(await prisma.product.count()).toBe(1);
		expect(await quantities(movement.product!.id)).toEqual([[null, '3.5']]);
	});

	it('receive with an unknown code and a name creates a product with that code', async () => {
		const { alice, spaceId, fridge } = await setup();
		const first = await booked(alice, {
			spaceId,
			type: 'receive',
			code: '4006381 333931',
			productName: 'Stift',
			locationId: fridge,
			quantity: '1',
		});
		expect(first.stockItems[0]?.product).toMatchObject({
			name: 'Stift',
			codes: ['4006381333931'],
		});
		const second = await booked(alice, {
			spaceId,
			type: 'receive',
			code: '4006381333931',
			locationId: fridge,
			quantity: '1',
		});
		expect(second.movement.product?.id).toBe(first.movement.product?.id);
		expect(await prisma.product.count()).toBe(1);
		const unknown = await book(alice, {
			spaceId,
			type: 'receive',
			code: '999',
			locationId: fridge,
			quantity: '1',
		});
		expect(codeOf(unknown)).toBe('VALIDATION');
	});

	it('receive twice with the same best-before date adds to one row', async () => {
		const { alice, spaceId, fridge } = await setup();
		const input = {
			spaceId,
			type: 'receive',
			productName: 'Joghurt',
			locationId: fridge,
			quantity: '2',
			expiresOn: '2027-01-10',
		};
		const { movement } = await booked(alice, input);
		await booked(alice, input);
		await booked(alice, { ...input, expiresOn: '2027-01-20' });
		expect(await quantities(movement.product!.id)).toEqual([
			['2027-01-10', '4'],
			['2027-01-20', '2'],
		]);
	});

	it('consume takes the earliest best-before date first', async () => {
		const { alice, spaceId, fridge } = await setup();
		const receive = (quantity: string, expiresOn: string | null) =>
			booked(alice, {
				spaceId,
				type: 'receive',
				productName: 'Joghurt',
				locationId: fridge,
				quantity,
				expiresOn,
			});
		const { movement } = await receive('1', null);
		await receive('2', '2027-01-20');
		await receive('2', '2027-01-10');
		const productId = movement.product!.id;
		const consumed = await booked(alice, {
			spaceId,
			type: 'consume',
			productId,
			locationId: fridge,
			quantity: '3',
		});
		expect(consumed.movement).toMatchObject({
			type: 'consume',
			quantity: '-3',
			fromLocation: { id: fridge },
		});
		expect(await quantities(productId)).toEqual([
			[null, '1'],
			['2027-01-10', '0'],
			['2027-01-20', '1'],
		]);
		// With a best-before date only that row.
		await booked(alice, {
			spaceId,
			type: 'consume',
			productId,
			locationId: fridge,
			quantity: '1',
			expiresOn: '2027-01-20',
		});
		expect(await quantities(productId)).toEqual([
			[null, '1'],
			['2027-01-10', '0'],
			['2027-01-20', '0'],
		]);
	});

	it('consuming more than is there leaves a negative quantity and needsReview', async () => {
		const { alice, spaceId, fridge } = await setup();
		const { movement } = await booked(alice, {
			spaceId,
			type: 'receive',
			productName: 'Milch',
			locationId: fridge,
			quantity: '1',
			expiresOn: '2027-01-10',
		});
		const productId = movement.product!.id;
		await booked(alice, {
			spaceId,
			type: 'receive',
			productId,
			locationId: fridge,
			quantity: '1',
			expiresOn: '2027-01-20',
		});
		const { stockItems } = await booked(alice, {
			spaceId,
			type: 'consume',
			productId,
			locationId: fridge,
			quantity: '3.5',
		});
		expect(await quantities(productId)).toEqual([
			['2027-01-10', '0'],
			['2027-01-20', '-1.5'],
		]);
		expect(
			stockItems.find((i) => i.expiresOn === '2027-01-20')
		).toMatchObject({ quantity: '-1.5', needsReview: true });
		// A count clears the review mark.
		await booked(alice, {
			spaceId,
			type: 'adjust',
			productId,
			locationId: fridge,
			quantity: '0',
			expiresOn: '2027-01-20',
		});
		expect((await rows(productId)).map((r) => r.needsReview)).toEqual([
			false,
			false,
		]);
	});

	it('same movement id twice books once', async () => {
		const { alice, spaceId, fridge } = await setup();
		const input = {
			movementId: uuidv7(),
			spaceId,
			type: 'receive',
			productName: 'Milch',
			locationId: fridge,
			quantity: '2',
			occurredAt: '2026-12-17T08:00:00.000Z',
		};
		const first = await booked(alice, input);
		const second = await booked(alice, input);
		expect(second.movement.id).toBe(input.movementId);
		expect(second.stockItems).toEqual(first.stockItems);
		expect(await prisma.movement.count()).toBe(1);
		expect(await quantities(first.movement.product!.id)).toEqual([
			[null, '2'],
		]);
	});

	it('same movement id with another payload gives VALIDATION', async () => {
		const { alice, spaceId, fridge } = await setup();
		const input = {
			movementId: uuidv7(),
			spaceId,
			type: 'receive',
			productName: 'Milch',
			locationId: fridge,
			quantity: '2',
		};
		const first = await booked(alice, input);
		const res = await book(alice, { ...input, quantity: '3' });
		expect(codeOf(res)).toBe('VALIDATION');
		expect(await prisma.movement.count()).toBe(1);
		expect(await quantities(first.movement.product!.id)).toEqual([
			[null, '2'],
		]);
	});

	it('move splits stock between locations', async () => {
		const { alice, spaceId, kitchen, fridge } = await setup();
		const { movement } = await booked(alice, {
			spaceId,
			type: 'receive',
			productName: 'Milch',
			locationId: fridge,
			quantity: '5',
			expiresOn: '2027-01-10',
		});
		const productId = movement.product!.id;
		const moved = await booked(alice, {
			spaceId,
			type: 'move',
			productId,
			locationId: fridge,
			toLocationId: kitchen,
			quantity: '2',
		});
		expect(moved.movement).toMatchObject({
			type: 'move',
			quantity: '2',
			fromLocation: { id: fridge },
			toLocation: { id: kitchen },
		});
		const where = async (locationId: string) =>
			(
				await prisma.stockItem.findMany({
					where: { productId, locationId },
				})
			).map((r) => [
				r.expiresOn?.toISOString().slice(0, 10),
				r.quantity.toString(),
			]);
		expect(await where(fridge)).toEqual([['2027-01-10', '3']]);
		expect(await where(kitchen)).toEqual([['2027-01-10', '2']]);
		expect(moved.stockItems.map((i) => i.quantity).sort()).toEqual([
			'2',
			'3',
		]);
	});

	it('empty sets the row to zero', async () => {
		const { alice, spaceId, fridge } = await setup();
		const { movement } = await booked(alice, {
			spaceId,
			type: 'receive',
			productName: 'Milch',
			locationId: fridge,
			quantity: '3',
		});
		const productId = movement.product!.id;
		const emptied = await booked(alice, {
			spaceId,
			type: 'empty',
			productId,
			locationId: fridge,
		});
		expect(emptied.movement).toMatchObject({
			type: 'empty',
			quantity: '-3',
		});
		expect(await quantities(productId)).toEqual([[null, '0']]);
	});

	it('empty without a date clears every row of the product at the location', async () => {
		const { alice, spaceId, kitchen, fridge } = await setup();
		const receive = (expiresOn: string | null, locationId = fridge) =>
			booked(alice, {
				spaceId,
				type: 'receive',
				productName: 'Joghurt',
				locationId,
				quantity: '2',
				expiresOn,
			});
		const { movement } = await receive('2027-01-10');
		await receive('2027-01-20');
		await receive(null);
		await receive(null, kitchen);
		const productId = movement.product!.id;
		const emptied = await booked(alice, {
			spaceId,
			type: 'empty',
			productId,
			locationId: fridge,
		});
		expect(emptied.movement.quantity).toBe('-6');
		const left = await prisma.stockItem.findMany({
			where: { productId, NOT: { quantity: 0 } },
		});
		expect(left.map((r) => [r.locationId, r.quantity.toString()])).toEqual([
			[kitchen, '2'],
		]);
	});

	/// Milch in the fridge: an undated row (2) and one of 2027-01-10 (2).
	async function twoRows() {
		const base = await setup();
		const receive = (expiresOn: string | null) =>
			booked(base.alice, {
				spaceId: base.spaceId,
				type: 'receive',
				productName: 'Milch',
				locationId: base.fridge,
				quantity: '2',
				expiresOn,
			});
		const { movement, stockItems } = await receive(null);
		await receive('2027-01-10');
		return {
			...base,
			productId: movement.product!.id,
			undated: stockItems[0]!.id,
		};
	}

	it('empty on the undated row leaves the dated row', async () => {
		const { alice, spaceId, fridge, productId, undated } = await twoRows();
		const emptied = await booked(alice, {
			spaceId,
			type: 'empty',
			productId,
			locationId: fridge,
			stockItemId: undated,
		});
		expect(emptied.movement.quantity).toBe('-2');
		expect(await quantities(productId)).toEqual([
			[null, '0'],
			['2027-01-10', '2'],
		]);
	});

	it('consume on a row with stockItemId takes only that row', async () => {
		const { alice, spaceId, kitchen, fridge, productId, undated } =
			await twoRows();
		await booked(alice, {
			spaceId,
			type: 'consume',
			productId,
			locationId: fridge,
			stockItemId: undated,
			quantity: '3',
		});
		expect(await quantities(productId)).toEqual([
			[null, '-1'],
			['2027-01-10', '2'],
		]);
		expect((await rows(productId))[0]?.needsReview).toBe(true);
		// Move and adjust act on that row too.
		await booked(alice, {
			spaceId,
			type: 'adjust',
			productId,
			locationId: fridge,
			stockItemId: undated,
			quantity: '2',
		});
		await booked(alice, {
			spaceId,
			type: 'move',
			productId,
			locationId: fridge,
			toLocationId: kitchen,
			stockItemId: undated,
			quantity: '1',
		});
		const left = await prisma.stockItem.findMany({
			where: { productId },
			orderBy: [{ locationId: 'asc' }, { expiresOn: 'asc' }],
		});
		expect(
			left.map((r) => [
				r.locationId === fridge ? 'fridge' : 'kitchen',
				r.expiresOn?.toISOString().slice(0, 10) ?? null,
				r.quantity.toString(),
			])
		).toEqual(
			expect.arrayContaining([
				['fridge', null, '1'],
				['fridge', '2027-01-10', '2'],
				['kitchen', null, '1'],
			])
		);
	});

	it('a stockItemId of another product or location gives VALIDATION', async () => {
		const { alice, spaceId, kitchen, fridge, productId, undated } =
			await twoRows();
		const other = await booked(alice, {
			spaceId,
			type: 'receive',
			productName: 'Brot',
			locationId: fridge,
			quantity: '1',
		});
		for (const input of [
			{ locationId: kitchen, stockItemId: undated },
			{ locationId: fridge, stockItemId: other.stockItems[0]!.id },
			{ locationId: fridge, stockItemId: 'nope' },
			{
				locationId: fridge,
				stockItemId: undated,
				expiresOn: '2027-01-10',
			},
		]) {
			const res = await book(alice, {
				spaceId,
				type: 'consume',
				productId,
				quantity: '1',
				...input,
			});
			expect(codeOf(res)).toBe('VALIDATION');
		}
		const receive = await book(alice, {
			spaceId,
			type: 'receive',
			productId,
			locationId: fridge,
			stockItemId: undated,
			quantity: '1',
		});
		expect(codeOf(receive)).toBe('VALIDATION');
		// The row is part of the payload: a retry with another row is refused.
		const movementId = uuidv7();
		const input = {
			movementId,
			spaceId,
			type: 'consume',
			productId,
			locationId: fridge,
			quantity: '1',
		};
		expect((await gql(alice, BOOK, { input })).errors).toBeUndefined();
		const again = await gql(alice, BOOK, {
			input: { ...input, stockItemId: undated },
		});
		expect(codeOf(again)).toBe('VALIDATION');
	});

	it('toLocationId is refused for consume', async () => {
		const { alice, spaceId, kitchen, fridge } = await setup();
		const { movement } = await booked(alice, {
			spaceId,
			type: 'receive',
			productName: 'Milch',
			locationId: fridge,
			quantity: '2',
		});
		const productId = movement.product!.id;
		for (const type of ['consume', 'receive', 'adjust', 'empty']) {
			const res = await book(alice, {
				spaceId,
				type,
				productId,
				locationId: fridge,
				toLocationId: kitchen,
				quantity: '1',
			});
			expect(codeOf(res)).toBe('VALIDATION');
		}
		expect(await prisma.stockItem.count()).toBe(1);
	});

	it('adjust stores the difference as movement', async () => {
		const { alice, spaceId, fridge } = await setup();
		const { movement } = await booked(alice, {
			spaceId,
			type: 'receive',
			productName: 'Milch',
			locationId: fridge,
			quantity: '3',
		});
		const productId = movement.product!.id;
		const adjust = (quantity: string) =>
			booked(alice, {
				spaceId,
				type: 'adjust',
				productId,
				locationId: fridge,
				quantity,
			});
		expect((await adjust('5')).movement).toMatchObject({
			type: 'adjust',
			quantity: '2',
		});
		expect((await adjust('1')).movement.quantity).toBe('-4');
		expect(await quantities(productId)).toEqual([[null, '1']]);
	});

	it('container move keeps quantities and records a container_move', async () => {
		const { alice, spaceId, kitchen, fridge } = await setup();
		const box = await location(alice, {
			spaceId,
			parentId: kitchen,
			name: 'Cool bag',
			type: 'container',
			movable: true,
		});
		const { movement } = await booked(alice, {
			spaceId,
			type: 'receive',
			productName: 'Milch',
			locationId: box,
			quantity: '2',
		});
		const movementId = uuidv7();
		const res = await gql(alice, MOVE_LOCATION, {
			input: { id: box, movementId, toParentId: fridge },
		});
		expect(res.errors).toBeUndefined();
		expect(res.data?.moveLocation).toMatchObject({
			parent: { id: fridge },
		});
		expect(await quantities(movement.product!.id)).toEqual([[null, '2']]);
		expect(
			await prisma.movement.findUniqueOrThrow({
				where: { id: movementId },
			})
		).toMatchObject({
			type: 'container_move',
			movedLocationId: box,
			fromLocationId: kitchen,
			toLocationId: fridge,
			userId: alice.userId,
		});
		// The box's stock now counts under the fridge.
		const underFridge = await gql(alice, STOCK, {
			spaceId,
			locationId: fridge,
		});
		expect(underFridge.data?.stock).toHaveLength(1);
	});

	it('a container move replayed with the same movement id moves once', async () => {
		const { alice, spaceId, kitchen, fridge } = await setup();
		const box = await location(alice, {
			spaceId,
			name: 'Box',
			type: 'container',
			movable: true,
		});
		const input = { id: box, movementId: uuidv7(), toParentId: kitchen };
		for (let i = 0; i < 2; i++) {
			const res = await gql(alice, MOVE_LOCATION, { input });
			expect(res.errors).toBeUndefined();
		}
		expect(await prisma.movement.count()).toBe(1);
		expect(
			await prisma.location.findUniqueOrThrow({ where: { id: box } })
		).toMatchObject({ parentId: kitchen, revision: 2 });
		const other = await gql(alice, MOVE_LOCATION, {
			input: { ...input, toParentId: fridge },
		});
		expect(codeOf(other)).toBe('VALIDATION');
	});

	it('parallel container moves cannot form a cycle', async () => {
		const { alice, spaceId } = await setup();
		const a = await location(alice, {
			spaceId,
			name: 'A',
			type: 'container',
			movable: true,
		});
		const b = await location(alice, {
			spaceId,
			name: 'B',
			type: 'container',
			movable: true,
		});
		const results = await Promise.all([
			gql(alice, MOVE_LOCATION, {
				input: { id: a, movementId: uuidv7(), toParentId: b },
			}),
			gql(alice, MOVE_LOCATION, {
				input: { id: b, movementId: uuidv7(), toParentId: a },
			}),
		]);
		// One wins; the other would close a cycle.
		expect(results.map(codeOf).filter(Boolean)).toEqual(['VALIDATION']);
		expect(await prisma.movement.count()).toBe(1);
	});

	it('viewer cannot book', async () => {
		const { spaceId, fridge } = await setup();
		const bob = await user('bob@example.com');
		await grant(spaceId, bob, 'viewer');
		const res = await book(bob, {
			spaceId,
			type: 'receive',
			productName: 'Milch',
			locationId: fridge,
			quantity: '1',
		});
		expect(codeOf(res)).toBe('A-FORBIDDEN');
		const eve = await user('eve@example.com');
		const stranger = await book(eve, {
			spaceId,
			type: 'receive',
			productName: 'Milch',
			locationId: fridge,
			quantity: '1',
		});
		expect(codeOf(stranger)).toBe('NOT_FOUND');
		expect(await prisma.movement.count()).toBe(0);
	});

	it('booking rules are checked', async () => {
		const { alice, spaceId, fridge, kitchen } = await setup();
		const other = await privateSpace(alice, 'Cellar');
		const foreign = await location(alice, {
			spaceId: other,
			name: 'Shelf',
			type: 'shelf',
		});
		const bad = [
			{ type: 'receive', productName: 'Milch', quantity: '1' },
			{
				type: 'receive',
				productName: 'Milch',
				locationId: fridge,
				quantity: '0',
			},
			{ type: 'receive', locationId: fridge, quantity: '1' },
			{
				type: 'receive',
				productName: 'Milch',
				locationId: foreign,
				quantity: '1',
			},
			{ type: 'consume', productName: 'Milch', locationId: fridge },
			{
				type: 'move',
				productName: 'Milch',
				locationId: fridge,
				toLocationId: kitchen,
			},
		];
		for (const input of bad) {
			expect(codeOf(await book(alice, { spaceId, ...input }))).toBe(
				'VALIDATION'
			);
		}
		const noUuid = await gql(alice, BOOK, {
			input: {
				movementId: 'nope',
				spaceId,
				type: 'receive',
				productName: 'Milch',
				locationId: fridge,
				quantity: '1',
			},
		});
		expect(codeOf(noUuid)).toBe('VALIDATION');
		expect(await prisma.movement.count()).toBe(0);
	});

	it('a bad Decimal or Date variable answers VALIDATION', async () => {
		const { alice, spaceId, fridge } = await setup();
		const input = {
			spaceId,
			type: 'receive',
			productName: 'Milch',
			locationId: fridge,
			quantity: '1',
		};
		expect(codeOf(await book(alice, { ...input, quantity: '1,5' }))).toBe(
			'VALIDATION'
		);
		expect(
			codeOf(await book(alice, { ...input, expiresOn: '2027-02-30' }))
		).toBe('VALIDATION');
	});

	it('stock of a sublocation shows under the parent with includeSublocations', async () => {
		const { alice, spaceId, kitchen, fridge } = await setup();
		await booked(alice, {
			spaceId,
			type: 'receive',
			productName: 'Milch',
			locationId: fridge,
			quantity: '1',
		});
		const under = await gql(alice, STOCK, { spaceId, locationId: kitchen });
		expect((under.data?.stock as Item[]).map((i) => i.location.id)).toEqual(
			[fridge]
		);
		const only = await gql(alice, STOCK, {
			spaceId,
			locationId: kitchen,
			includeSublocations: false,
		});
		expect(only.data?.stock).toEqual([]);
	});

	it('stock filters by search and best-before and sums per product', async () => {
		const { alice, spaceId, kitchen, fridge } = await setup();
		const soon = new Date(Date.now() + 3 * 86400000)
			.toISOString()
			.slice(0, 10);
		await booked(alice, {
			spaceId,
			type: 'receive',
			productName: 'Milch',
			locationId: fridge,
			quantity: '1',
			expiresOn: soon,
		});
		await booked(alice, {
			spaceId,
			type: 'receive',
			productName: 'Milch',
			locationId: kitchen,
			quantity: '2',
			expiresOn: '2099-01-01',
		});
		await booked(alice, {
			spaceId,
			type: 'receive',
			productName: 'Brot',
			locationId: kitchen,
			quantity: '1',
		});
		const names = async (vars: Record<string, unknown>) =>
			(
				(await gql(alice, STOCK, { spaceId, ...vars })).data
					?.stock as Item[]
			).map((i) => `${i.product.name}@${i.expiresOn}`);
		expect(await names({})).toEqual([
			'Brot@null',
			`Milch@${soon}`,
			'Milch@2099-01-01',
		]);
		expect(await names({ search: 'mil' })).toHaveLength(2);
		expect(await names({ expiringWithinDays: 7 })).toEqual([
			`Milch@${soon}`,
		]);
		expect(await names({ sort: 'EXPIRES_ON' })).toEqual([
			`Milch@${soon}`,
			'Milch@2099-01-01',
			'Brot@null',
		]);
		const totals = await gql(alice, TOTALS, { spaceId });
		expect(totals.data?.stockTotals).toEqual([
			{ quantity: '1', product: { name: 'Brot' } },
			{ quantity: '3', product: { name: 'Milch' } },
		]);
	});

	it('movements expose the user name and list the space users', async () => {
		const { alice, spaceId, fridge } = await setup();
		const bob = await user('bob@example.com');
		await grant(spaceId, bob, 'viewer');
		await booked(alice, {
			spaceId,
			type: 'receive',
			productName: 'Milch',
			locationId: fridge,
			quantity: '2',
		});
		const res = await gql(
			bob,
			`query ($spaceId: ID!) {
				movements(spaceId: $spaceId) { user { id name } }
				movementUsers(spaceId: $spaceId) { id name }
			}`,
			{ spaceId }
		);
		expect(res.errors).toBeUndefined();
		const row = await prisma.user.findUniqueOrThrow({
			where: { id: alice.userId },
		});
		const who = { id: alice.userId, name: row.name };
		expect(res.data).toEqual({
			movements: [{ user: who }],
			movementUsers: [who],
		});
		// No e-mail is exposed.
		const bad = await gql(
			bob,
			`query ($spaceId: ID!) { movements(spaceId: $spaceId) { user { email } } }`,
			{ spaceId }
		);
		expect(bad.errors).toBeDefined();
	});

	it('history lists movements newest first and filters by user', async () => {
		const { alice, spaceId, fridge } = await setup();
		const bob = await user('bob@example.com');
		await grant(spaceId, bob, 'member');
		const { movement } = await booked(alice, {
			spaceId,
			type: 'receive',
			productName: 'Milch',
			locationId: fridge,
			quantity: '2',
		});
		const productId = movement.product!.id;
		await booked(bob, {
			spaceId,
			type: 'consume',
			productId,
			locationId: fridge,
			quantity: '1',
		});
		const all = await gql(alice, HISTORY, { spaceId });
		expect(
			(all.data?.movements as Movement[]).map((m) => [m.type, m.userId])
		).toEqual([
			['consume', bob.userId],
			['receive', alice.userId],
		]);
		const bobs = await gql(alice, HISTORY, { spaceId, userId: bob.userId });
		expect((bobs.data?.movements as Movement[]).map((m) => m.type)).toEqual(
			['consume']
		);
		const [newest] = all.data?.movements as Movement[];
		const older = await gql(alice, HISTORY, {
			spaceId,
			take: 1,
			before: newest!.id,
		});
		expect(
			(older.data?.movements as Movement[]).map((m) => m.type)
		).toEqual(['receive']);
		const byPlace = await gql(alice, HISTORY, {
			spaceId,
			productId,
			locationId: fridge,
		});
		expect(byPlace.data?.movements).toHaveLength(2);
	});

	it('a member without catalog sight books onto an existing product by code', async () => {
		const { alice, spaceId, fridge } = await setup();
		const cellar = await privateSpace(alice, 'Cellar');
		const created = await gql(alice, CREATE_PRODUCT, {
			spaceId: cellar,
			input: { name: 'Stift', codes: ['4006381333931'] },
		});
		const productId = (created.data!.createProduct as { id: string }).id;
		const bob = await user('bob@example.com');
		await grant(spaceId, bob, 'member');
		const { movement } = await booked(bob, {
			spaceId,
			type: 'receive',
			code: '4006381333931',
			productName: 'Kuli',
			locationId: fridge,
			quantity: '1',
		});
		expect(movement.product?.id).toBe(productId);
		expect(await prisma.product.count()).toBe(1);
	});

	it('two parallel receives with the same new name create one product', async () => {
		const { alice, spaceId, fridge } = await setup();
		const cellar = await privateSpace(alice, 'Cellar');
		const shelf = await location(alice, {
			spaceId: cellar,
			name: 'Shelf',
			type: 'shelf',
		});
		const results = await Promise.all([
			book(alice, {
				spaceId,
				type: 'receive',
				productName: 'Hafermilch',
				locationId: fridge,
				quantity: '1',
			}),
			book(alice, {
				spaceId: cellar,
				type: 'receive',
				productName: 'Hafermilch',
				locationId: shelf,
				quantity: '1',
			}),
			book(alice, {
				spaceId,
				type: 'receive',
				productName: 'hafermilch',
				locationId: fridge,
				quantity: '1',
			}),
		]);
		expect(results.map((r) => r.errors)).toEqual([
			undefined,
			undefined,
			undefined,
		]);
		expect(await prisma.product.count()).toBe(1);
		expect(await prisma.stockItem.count()).toBe(2);
	});

	it('deleting a space removes its stock and movements', async () => {
		const { alice, spaceId, fridge } = await setup();
		await booked(alice, {
			spaceId,
			type: 'receive',
			productName: 'Milch',
			locationId: fridge,
			quantity: '1',
		});
		const res = await gql(
			alice,
			'mutation ($id: ID!) { deleteSpace(id: $id) }',
			{ id: spaceId }
		);
		expect(res.errors).toBeUndefined();
		expect(await prisma.stockItem.count()).toBe(0);
		expect(await prisma.movement.count()).toBe(0);
	});
});
