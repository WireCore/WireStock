import { readdirSync, readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import prisma from '../src/database.js';
import { underBookingLocks } from '../src/services/MinStockService.js';
import { lockCatalog } from '../src/services/ProductService.js';
import { purgeRemoved } from '../src/services/ShoppingService.js';
import { buildServer } from '../src/server.js';
import { resetDb } from './helpers/db.js';
import { signUpAndSignIn } from './helpers/session.js';
import { uuidv7 } from './helpers/uuid.js';

const app = buildServer();
beforeEach(resetDb);

type Auth = { token: string; userId: string };
type Item = {
	id: string;
	source: string;
	quantity: string | null;
	onHand: string | null;
	minQuantity: string | null;
	revision: number;
};
type Setting = Record<string, unknown> & { revision: number };
type Res = {
	data?: Record<string, unknown> | null;
	errors?: {
		message: string;
		extensions: { code: string; current?: unknown };
	}[];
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
async function ok<T>(auth: Auth, query: string, variables: object = {}) {
	const res = await gql(auth, query, variables);
	expect(res.errors).toBeUndefined();
	return Object.values(res.data!)[0] as T;
}
const codeOf = (res: Res) => res.errors?.[0]?.extensions.code;

const I = 'id source quantity onHand minQuantity revision';
const S =
	'spaceId productId minQuantity reorderQuantity reorderUnitId defaultLocationId revision';
const SET = `mutation ($spaceId: ID!, $productId: ID!, $input: ProductSettingInput!) {
	setProductSetting(spaceId: $spaceId, productId: $productId, input: $input) { ${S} }
}`;
const GET = `query ($spaceId: ID!, $productId: ID!) {
	productSetting(spaceId: $spaceId, productId: $productId) { ${S} }
}`;
const LOW = `query ($spaceId: ID!) { lowStock(spaceId: $spaceId) {
	product { name } onHand minQuantity suggestedQuantity suggestedUnit { name codes } location { name path { name } }
} }`;
const MARK = `mutation ($spaceId: ID!, $productId: ID!) {
	markAlmostEmpty(spaceId: $spaceId, productId: $productId) { ${I} }
}`;
const LIST = `query ($spaceId: ID!) { shoppingList(spaceId: $spaceId) { ${I} } }`;
const ADD = `mutation ($input: AddShoppingItemInput!) { addShoppingItem(input: $input) { ${I} } }`;
const EDIT = `mutation ($id: ID!, $input: UpdateShoppingItemInput!) {
	updateShoppingItem(id: $id, input: $input) { ${I} }
}`;
const REMOVE = `mutation ($id: ID!) { removeShoppingItem(id: $id) }`;
const CHECK = `mutation ($input: CheckShoppingItemInput!) { checkShoppingItem(input: $input) { ${I} } }`;
const UNCHECK = `mutation ($id: ID!) { uncheckShoppingItem(id: $id) { ${I} } }`;
const BOOK = `mutation ($input: BookingInput!) { book(input: $input) { movement { id } } }`;
const MODULES = `mutation ($id: ID!, $modules: [String!]) {
	updateSpace(id: $id, input: { modules: $modules }) { modules }
}`;
const CHANGES = `query ($spaceId: ID!, $since: String) {
	changes(spaceId: $spaceId, since: $since) { cursor settings { ${S} } products { id } deletedProductIds }
}`;

async function setup(modules = ['minStock', 'shopping']) {
	const user = (email: string) => signUpAndSignIn(app, { email });
	const owner = await user('owner@example.com');
	const { id: spaceId } = await prisma.space.create({
		data: {
			ownerUserId: owner.userId,
			name: 'Shop',
			mode: 'business',
			modules,
		},
	});
	const place = (name: string) =>
		prisma.location.create({ data: { spaceId, name, type: 'shelf' } });
	const shelf = await place('Shelf');
	const cellar = await place('Cellar');
	const p = await prisma.product.create({
		data: { ownerUserId: owner.userId, name: 'Milk', searchText: 'milk' },
	});
	const key = { spaceId, productId: p.id };
	const box = await prisma.productUnit.create({
		data: { productId: p.id, name: 'Karton', factor: '12' },
	});
	const booking = (type: string, quantity?: string, input: object = {}) => ({
		movementId: uuidv7(),
		type,
		quantity,
		...key,
		locationId: shelf.id,
		...input,
	});
	const book = (...args: Parameters<typeof booking>) =>
		ok(owner, BOOK, { input: booking(...args) });
	const set = async (input: object) => {
		const { revision } = await ok<Setting>(owner, GET, key);
		return ok<Setting>(owner, SET, {
			...key,
			input: { revision, ...input },
		});
	};
	const list = () => ok<Item[]>(owner, LIST, { spaceId });
	const low = () => ok<Record<string, unknown>[]>(owner, LOW, { spaceId });
	const mark = () => ok<Item>(owner, MARK, key);
	return {
		owner,
		user,
		spaceId,
		shelf,
		cellar,
		p,
		key,
		box,
		booking,
		book,
		set,
		list,
		low,
		mark,
	};
}

describe('product setting', () => {
	it('starts empty, keeps absent fields, clears with null', async () => {
		const { owner, key, box, shelf, set } = await setup();
		const empty = {
			...key,
			minQuantity: null,
			reorderQuantity: null,
			reorderUnitId: null,
			defaultLocationId: null,
		};
		expect(await ok(owner, GET, key)).toEqual({ ...empty, revision: 0 });
		const all = {
			minQuantity: '4',
			reorderQuantity: '2',
			reorderUnitId: box.id,
			defaultLocationId: shelf.id,
		};
		expect(await set(all)).toEqual({ ...key, ...all, revision: 1 });
		expect(await set({ minQuantity: '5' })).toMatchObject({
			...all,
			minQuantity: '5',
			revision: 2,
		});
		// The unit goes with the amount.
		expect(await set({ reorderQuantity: null })).toMatchObject({
			reorderUnitId: null,
			minQuantity: '5',
		});
		expect(
			await set({ minQuantity: null, defaultLocationId: null })
		).toEqual({ ...empty, revision: 4 });
	});

	it('refuses a stale revision with the current setting', async () => {
		const { owner, key, set } = await setup();
		await set({ minQuantity: '4' });
		for (const revision of [0, 2]) {
			const res = await gql(owner, SET, {
				...key,
				input: { minQuantity: '9', revision },
			});
			expect(codeOf(res)).toBe('CONFLICT');
			expect(res.errors![0]!.extensions.current).toMatchObject({
				...key,
				minQuantity: '4',
				revision: 1,
			});
		}
	});

	it('lets one of two parallel first settings win', async () => {
		const { owner, key } = await setup();
		const res = await Promise.all(
			['1', '2'].map((minQuantity) =>
				gql(owner, SET, { ...key, input: { minQuantity, revision: 0 } })
			)
		);
		expect(res.map(codeOf).sort()).toEqual(['CONFLICT', undefined]);
	});

	it('refuses bad amounts, foreign locations and units', async () => {
		const { owner, key, box, spaceId } = await setup();
		const space = await prisma.space.create({
			data: {
				ownerUserId: owner.userId,
				name: 'Other',
				mode: 'business',
				modules: [],
			},
		});
		const foreign = await prisma.location.create({
			data: { spaceId: space.id, name: 'X', type: 'shelf' },
		});
		const gone = await prisma.location.create({
			data: { spaceId, name: 'Y', type: 'shelf', deletedAt: new Date() },
		});
		const other = await prisma.product.create({
			data: { ownerUserId: owner.userId, name: 'B', searchText: 'b' },
		});
		const unit = await prisma.productUnit.create({
			data: { productId: other.id, name: 'Kiste', factor: '2' },
		});
		for (const input of [
			{ minQuantity: '0' },
			{ minQuantity: '-1' },
			{ reorderQuantity: '0' },
			{ defaultLocationId: foreign.id },
			{ defaultLocationId: gone.id },
			{ reorderQuantity: '1', reorderUnitId: unit.id },
			{ reorderQuantity: '1', reorderUnitId: '' },
			{ reorderQuantity: '999999999999999', reorderUnitId: box.id },
		]) {
			const res = await gql(owner, SET, {
				...key,
				input: { ...input, revision: 0 },
			});
			expect([input, codeOf(res)]).toEqual([input, 'VALIDATION']);
		}
		expect(await prisma.productSpaceSetting.count()).toBe(0);
	});

	it('converts the reorder amount when its unit is removed', async () => {
		const { owner, key, box, set, list } = await setup();
		await set({
			minQuantity: '30',
			reorderQuantity: '2',
			reorderUnitId: box.id,
		});
		// Two boxes do not cover 30, so three.
		expect(await list()).toMatchObject([{ quantity: '36' }]);
		await ok(
			owner,
			`mutation ($spaceId: ID!, $productId: ID!, $unitId: ID!) {
				removeProductUnit(spaceId: $spaceId, productId: $productId, unitId: $unitId) { id }
			}`,
			{ ...key, unitId: box.id }
		);
		expect(await ok(owner, GET, key)).toMatchObject({
			reorderQuantity: '24',
			reorderUnitId: null,
			revision: 2,
		});
		expect(await list()).toMatchObject([{ quantity: '30' }]);
	});

	it('follows a new unit factor', async () => {
		const { owner, key, box, set, list } = await setup();
		await set({
			minQuantity: '4',
			reorderQuantity: '2',
			reorderUnitId: box.id,
		});
		const update = (factor: string) =>
			gql(
				owner,
				`mutation ($spaceId: ID!, $productId: ID!, $unitId: ID!, $input: UpdateProductUnitInput!) {
					updateProductUnit(spaceId: $spaceId, productId: $productId, unitId: $unitId, input: $input) { id }
				}`,
				{ ...key, unitId: box.id, input: { factor } }
			);
		expect((await update('10')).errors).toBeUndefined();
		expect(await list()).toMatchObject([
			{ quantity: '20', source: 'minStock' },
		]);
		expect(codeOf(await update('999999999999999'))).toBe('VALIDATION');
	});

	it('loses its default location with the location', async () => {
		const { owner, key, cellar, set } = await setup();
		await set({ defaultLocationId: cellar.id });
		await ok(
			owner,
			`mutation ($id: ID!) { deleteLocation(id: $id, revision: 1) }`,
			{ id: cellar.id }
		);
		expect(await ok(owner, GET, key)).toMatchObject({
			defaultLocationId: null,
			revision: 2,
		});
	});

	it('is carried by changes and by the export', async () => {
		const { owner, spaceId, key, shelf, set } = await setup();
		await set({ minQuantity: '4.5', defaultLocationId: shelf.id });
		const changes = (since?: string) =>
			ok<{ cursor: string; settings: Setting[]; products: unknown[] }>(
				owner,
				CHANGES,
				{ spaceId, since }
			);
		const first = await changes();
		expect(first.settings).toMatchObject([{ ...key, minQuantity: '4.5' }]);
		const at = (date: string) =>
			Buffer.from(JSON.stringify({ s: '0', t: date })).toString(
				'base64url'
			);
		expect((await changes(at('2999-01-01'))).settings).toEqual([]);
		// The product comes along although it did not change itself.
		await prisma.$executeRaw`UPDATE \`Product\` SET updatedAt = '2020-01-01'`;
		expect((await changes(at('2021-01-01'))).products).toEqual([
			{ id: key.productId },
		]);
		const csv = await app.inject({
			method: 'GET',
			url: `/api/v1/spaces/${spaceId}/export/products.csv?locale=de`,
			headers: { authorization: `Bearer ${owner.token}` },
		});
		const [head, row] = csv.body.split('\r\n');
		expect(head).toMatch(/;Einheiten;Mindestbestand;Standard-Ort;/);
		expect(row).toMatch(/;4,5;Shelf;$/);
	});
});

describe('low stock', () => {
	it('sums all locations, negative rows included', async () => {
		const { book, set, low, shelf, cellar } = await setup();
		await set({ minQuantity: '4', defaultLocationId: shelf.id });
		await book('receive', '5');
		await book('consume', '3', { locationId: cellar.id });
		expect(await low()).toEqual([
			{
				product: { name: 'Milk' },
				onHand: '2',
				minQuantity: '4',
				suggestedQuantity: '2',
				suggestedUnit: null,
				location: { name: 'Shelf', path: [] },
			},
		]);
		await book('receive', '2');
		expect(await low()).toEqual([]);
	});

	it('suggests the reorder amount, or enough whole units', async () => {
		const { book, set, low, list, box } = await setup();
		await set({
			minQuantity: '4',
			reorderQuantity: '1.5',
			reorderUnitId: box.id,
		});
		const karton = { name: 'Karton', codes: [] };
		expect(await low()).toMatchObject([
			{ suggestedQuantity: '1.5', suggestedUnit: karton },
		]);
		expect(await list()).toMatchObject([{ quantity: '18' }]);
		await book('consume', '15');
		expect(await low()).toMatchObject([
			{ onHand: '-15', suggestedQuantity: '2', suggestedUnit: karton },
		]);
		expect(await list()).toMatchObject([{ quantity: '24' }]);
		// 24 are missing: exactly two boxes, not three.
		await book('consume', '5');
		expect(await low()).toMatchObject([{ suggestedQuantity: '2' }]);
		// The base unit is not rounded to whole ones.
		await set({ reorderQuantity: '1', reorderUnitId: null });
		await book('receive', '21.5');
		expect(await low()).toMatchObject([
			{ suggestedQuantity: '2.5', suggestedUnit: null },
		]);
	});
});

describe('automatic entries', () => {
	it('come below the minimum, follow the stock and go at the minimum', async () => {
		const { book, set, list, shelf, cellar } = await setup();
		await book('receive', '6');
		await set({ minQuantity: '4' });
		expect(await list()).toEqual([]);
		await book('consume', '2');
		expect(await list()).toEqual([]);
		await book('consume', '2');
		const [item] = await list();
		expect(item).toMatchObject({
			source: 'minStock',
			quantity: '2',
			onHand: '2',
			minQuantity: '4',
			revision: 1,
		});
		// Moving changes nothing.
		await book('move', '1', { toLocationId: cellar.id });
		expect(await list()).toEqual([item]);
		await book('consume', '1');
		expect(await list()).toMatchObject([
			{ id: item!.id, quantity: '3', revision: 2 },
		]);
		await book('receive', '3', { locationId: shelf.id });
		expect(await list()).toEqual([]);
	});

	it('follow the setting', async () => {
		const { set, list } = await setup();
		await set({ minQuantity: '4' });
		expect(await list()).toMatchObject([{ quantity: '4' }]);
		await set({ minQuantity: '5' });
		expect(await list()).toMatchObject([{ quantity: '5' }]);
		await set({ minQuantity: null });
		expect(await list()).toEqual([]);
	});

	it('leave a manual entry alone', async () => {
		const { owner, key, set, book, list } = await setup();
		await ok(owner, ADD, {
			input: { id: uuidv7(), ...key, quantity: '1' },
		});
		const before = await list();
		expect(before).toMatchObject([
			{ source: 'manual', onHand: null, minQuantity: null },
		]);
		await set({ minQuantity: '4' });
		await book('consume', '1');
		await book('receive', '9');
		expect(await list()).toEqual(before);
	});

	it('become manual when edited', async () => {
		const { owner, set, book, list } = await setup();
		await set({ minQuantity: '4' });
		const [item] = await list();
		const edited = await ok<Item>(owner, EDIT, {
			id: item!.id,
			input: { quantity: '10', revision: item!.revision },
		});
		expect(edited).toMatchObject({ source: 'manual', quantity: '10' });
		await book('consume', '1');
		await book('receive', '9');
		expect(await list()).toEqual([edited]);
	});

	it('stay away once removed, until the minimum was reached', async () => {
		const { owner, set, book, list } = await setup();
		await set({ minQuantity: '4' });
		await ok(owner, REMOVE, { id: (await list())[0]!.id });
		await book('receive', '3');
		await book('consume', '1');
		await set({ minQuantity: '5' });
		expect(await list()).toEqual([]);
		await book('receive', '3');
		expect(await list()).toEqual([]);
		await book('consume', '1');
		expect(await list()).toMatchObject([
			{ source: 'minStock', quantity: '1' },
		]);
	});

	it('are checked off with a receipt; the rest comes back', async () => {
		const { owner, set, list, shelf } = await setup();
		await set({ minQuantity: '4' });
		const check = async (quantity: string) => {
			const input = {
				id: (await list())[0]!.id,
				receive: {
					movementId: uuidv7(),
					locationId: shelf.id,
					quantity,
				},
			};
			await ok(owner, CHECK, { input });
			// A retry changes nothing.
			await ok(owner, CHECK, { input });
			return input.id;
		};
		await check('1');
		expect(await list()).toMatchObject([{ quantity: '3' }]);
		const id = await check('3');
		expect(await list()).toEqual([]);
		// Back by hand although nothing is missing: a manual line.
		await ok(owner, UNCHECK, { id });
		expect(await list()).toMatchObject([{ id, source: 'manual' }]);
	});

	it('are open once after unchecking', async () => {
		const { owner, set, book, list, mark } = await setup();
		await set({ minQuantity: '4' });
		const { id } = (await list())[0]!;
		// Without a receipt the product stays away, unchecking ends that.
		await ok(owner, CHECK, { input: { id } });
		await book('consume', '1');
		expect(await list()).toEqual([]);
		await ok(owner, UNCHECK, { id });
		expect(await list()).toMatchObject([
			{ id, source: 'minStock', quantity: '5' },
		]);
		// Another line asks for the product already: this one stays as manual.
		await ok(owner, CHECK, { input: { id } });
		await mark();
		expect(await ok(owner, UNCHECK, { id })).toMatchObject({
			source: 'manual',
		});
	});

	it('are made once by parallel bookings, also of two spaces', async () => {
		const { owner, set, book, booking, list, key } = await setup();
		await book('receive', '10');
		await set({ minQuantity: '10' });
		const second = await prisma.space.create({
			data: {
				ownerUserId: owner.userId,
				name: 'Second',
				mode: 'business',
				modules: ['minStock', 'shopping'],
			},
		});
		const there = await prisma.location.create({
			data: { spaceId: second.id, name: 'There', type: 'shelf' },
		});
		await ok(owner, SET, {
			spaceId: second.id,
			productId: key.productId,
			input: { minQuantity: '1', revision: 0 },
		});
		const res = await Promise.all(
			[1, 2, 3, 4, 5, 6].map((i) =>
				gql(owner, BOOK, {
					input: booking(
						'consume',
						'1',
						i % 2
							? {}
							: { spaceId: second.id, locationId: there.id }
					),
				})
			)
		);
		expect(res.flatMap((r) => r.errors ?? [])).toEqual([]);
		expect(await list()).toMatchObject([{ quantity: '3' }]);
		expect(
			await ok<Item[]>(owner, LIST, { spaceId: second.id })
		).toMatchObject([{ quantity: '4' }]);
	});

	it('survive parallel edits of units, settings and entries', async () => {
		const { owner, key, box, set, booking } = await setup();
		await set({
			minQuantity: '100',
			reorderQuantity: '1',
			reorderUnitId: box.id,
		});
		const work: Promise<Res>[] = [];
		for (let i = 0; i < 8; i++) {
			work.push(
				gql(owner, BOOK, { input: booking('consume', '1') }),
				gql(owner, MARK, key),
				gql(
					owner,
					`mutation ($spaceId: ID!, $productId: ID!, $unitId: ID!, $input: UpdateProductUnitInput!) {
						updateProductUnit(spaceId: $spaceId, productId: $productId, unitId: $unitId, input: $input) { id }
					}`,
					{
						...key,
						unitId: box.id,
						input: { factor: String(10 + i) },
					}
				),
				gql(owner, MODULES, {
					id: key.spaceId,
					modules: ['minStock', 'shopping'],
				})
			);
		}
		const res = await Promise.all(work);
		expect(res.flatMap((r) => r.errors ?? [])).toEqual([]);
		expect(await prisma.shoppingItem.count()).toBe(1);
	});

	it('wait for the catalog lock, which unit changes hold alone', async () => {
		const { owner, spaceId } = await setup();
		let entered = false;
		let waiting: Promise<void> | undefined;
		await prisma.$transaction(async (tx) => {
			await lockCatalog(tx, `u:${owner.userId}`);
			waiting = underBookingLocks(spaceId, async () => {
				entered = true;
			});
			await new Promise((resolve) => setTimeout(resolve, 500));
			expect(entered).toBe(false);
		});
		await waiting;
		expect(entered).toBe(true);
	});

	it('give way at once to a line added or unchecked by hand', async () => {
		const { owner, key, set, list, mark } = await setup();
		const input = { id: uuidv7(), ...key };
		await set({ minQuantity: '4' });
		await ok(owner, ADD, { input });
		expect(await list()).toMatchObject([
			{ id: input.id, source: 'manual' },
		]);
		// Checked off without a receipt: snoozed, so "almost empty" is new.
		await ok(owner, CHECK, { input: { id: input.id } });
		expect(await mark()).toMatchObject({ source: 'almostEmpty' });
		// A retry of the add changes nothing.
		const before = await prisma.shoppingItem.findMany();
		await ok(owner, ADD, { input });
		expect(await prisma.shoppingItem.findMany()).toEqual(before);
		await ok(owner, UNCHECK, { id: input.id });
		expect(await list()).toMatchObject([
			{ id: input.id, source: 'manual' },
		]);
	});

	it.each(['removed', 'checked off'])(
		'stay away when a line of any kind is %s without a receipt',
		async (how) => {
			const { owner, key, set, book, list, mark } = await setup();
			await set({ minQuantity: '4' });
			const finish = (id: string) =>
				how === 'removed'
					? ok(owner, REMOVE, { id })
					: ok(owner, CHECK, { input: { id } });
			const refill = async () => {
				await book('consume', '1');
				expect(await list()).toEqual([]);
				await book('receive', '9');
				await book('adjust', '0');
				expect(await list()).toMatchObject([{ source: 'minStock' }]);
			};
			// Edited, then almost empty, then added by hand.
			const [item] = await list();
			await ok(owner, EDIT, {
				id: item!.id,
				input: { quantity: '9', revision: item!.revision },
			});
			await finish(item!.id);
			await refill();
			await finish((await list())[0]!.id);
			await finish((await mark()).id);
			await refill();
			const id = uuidv7();
			await ok(owner, ADD, { input: { id, ...key } });
			await finish(id);
			await refill();
		}
	);

	it('are still checked off by a phone that was offline', async () => {
		const { owner, key, set, book, list, shelf } = await setup();
		await set({ minQuantity: '4' });
		const { id, revision } = (await list())[0]!;
		await book('receive', '4');
		expect(await list()).toEqual([]);
		const all = `query ($spaceId: ID!) { shoppingList(spaceId: $spaceId, includeChecked: true) { id } }`;
		expect(await ok(owner, all, key)).toEqual([]);
		// Gone for everything but a check-off.
		for (const [query, vars] of [
			[REMOVE, { id }],
			[UNCHECK, { id }],
			[EDIT, { id, input: { quantity: '1', revision } }],
		] as const) {
			expect(codeOf(await gql(owner, query, vars))).toBe('NOT_FOUND');
		}
		const checked = `mutation ($input: CheckShoppingItemInput!) {
			checkShoppingItem(input: $input) { id checkedAt checkedById }
		}`;
		const plain = await ok<Record<string, unknown>>(owner, checked, {
			input: { id },
		});
		expect(plain).toMatchObject({ id, checkedById: owner.userId });
		expect(plain.checkedAt).toEqual(expect.any(String));
		expect(await ok(owner, all, key)).toEqual([]);
		const receive = {
			movementId: uuidv7(),
			locationId: shelf.id,
			quantity: '2',
		};
		const first = await ok(owner, checked, { input: { id, receive } });
		expect(await ok(owner, checked, { input: { id, receive } })).toEqual(
			first
		);
		const stock = await prisma.stockItem.findFirstOrThrow();
		expect(stock.quantity.toString()).toBe('6');
		expect(await ok(owner, all, key)).toEqual([{ id }]);
		const other = await gql(owner, checked, {
			input: { id, receive: { ...receive, movementId: uuidv7() } },
		});
		expect(codeOf(other)).toBe('VALIDATION');
	});

	it('are deleted 90 days after they went', async () => {
		const { set, book, list } = await setup();
		await set({ minQuantity: '4' });
		await book('receive', '4');
		await book('consume', '1');
		const [open] = await list();
		const days = (n: number) => new Date(Date.now() + n * 86_400_000);
		await purgeRemoved(days(89));
		expect(await prisma.shoppingItem.count()).toBe(2);
		await purgeRemoved(days(91));
		expect(await prisma.shoppingItem.findMany()).toMatchObject([
			{ id: open!.id },
		]);
	});

	it('a replayed booking does not write a second time', async () => {
		const { owner, set, booking, list } = await setup();
		await set({ minQuantity: '4' });
		const input = booking('consume', '1');
		await ok(owner, BOOK, { input });
		// As if the entry had never been written: only a booking brings it.
		await prisma.shoppingItem.deleteMany();
		await ok(owner, BOOK, { input });
		expect(await list()).toEqual([]);
	});

	it.each([['minStock'], ['shopping']])(
		'need both modules, not only %s',
		async (only) => {
			const { owner, spaceId, set, book, list, low } = await setup([
				only,
			]);
			await set({ minQuantity: '4' });
			await book('consume', '1');
			expect(await list()).toEqual([]);
			expect(await low()).toHaveLength(only === 'minStock' ? 1 : 0);
			const modules = (names: string[]) =>
				ok(owner, MODULES, { id: spaceId, modules: names });
			await modules(['minStock', 'shopping']);
			expect(await list()).toMatchObject([
				{ source: 'minStock', quantity: '5' },
			]);
			await modules([only]);
			expect(await list()).toEqual([]);
		}
	);

	it('go with a deleted product', async () => {
		const { owner, key, set, book, list, low } = await setup();
		await set({ minQuantity: '4' });
		await book('receive', '1');
		await book('consume', '1');
		await ok(
			owner,
			`mutation ($spaceId: ID!, $id: ID!) { deleteProduct(spaceId: $spaceId, id: $id, revision: 1) }`,
			{ spaceId: key.spaceId, id: key.productId }
		);
		expect(await list()).toEqual([]);
		expect(await low()).toEqual([]);
		expect(await prisma.shoppingSnooze.count()).toBe(0);
	});

	it('go with a deleted space', async () => {
		const { owner, spaceId, box, shelf, set, list } = await setup();
		await set({
			minQuantity: '4',
			reorderQuantity: '1',
			reorderUnitId: box.id,
			defaultLocationId: shelf.id,
		});
		await ok(owner, REMOVE, { id: (await list())[0]!.id });
		await ok(owner, `mutation ($id: ID!) { deleteSpace(id: $id) }`, {
			id: spaceId,
		});
		expect(await prisma.productSpaceSetting.count()).toBe(0);
		expect(await prisma.shoppingSnooze.count()).toBe(0);
	});
});

describe('almost empty', () => {
	it('adds one entry that goes when stock is added', async () => {
		const { mark, book, list, cellar } = await setup(['shopping']);
		await book('receive', '3');
		const item = await mark();
		expect(item).toMatchObject({
			source: 'almostEmpty',
			quantity: null,
			onHand: '3',
			minQuantity: null,
		});
		expect(await mark()).toEqual(item);
		await book('consume', '1');
		await book('move', '1', { toLocationId: cellar.id });
		await book('consume', '4');
		// Correcting a negative row to nothing is no new stock.
		await book('adjust', '0');
		expect(await list()).toHaveLength(1);
		await book('receive', '1');
		expect(await list()).toEqual([]);
	});

	it('hands over to the minimum when too little was added', async () => {
		const { mark, set, book, list } = await setup();
		await book('receive', '4');
		await set({ minQuantity: '4', reorderQuantity: '6' });
		expect(await mark()).toMatchObject({ quantity: '6' });
		await book('consume', '3');
		expect(await list()).toMatchObject([{ source: 'almostEmpty' }]);
		await book('receive', '1');
		expect(await list()).toMatchObject([{ source: 'minStock' }]);
	});

	it('is undone without a snooze and needs the list', async () => {
		const { owner, spaceId, key, mark, list } = await setup();
		await ok(owner, REMOVE, { id: (await mark()).id });
		expect(await list()).toEqual([]);
		expect(await prisma.shoppingSnooze.count()).toBe(0);
		await ok(owner, MODULES, { id: spaceId, modules: [] });
		expect(codeOf(await gql(owner, MARK, key))).toBe('VALIDATION');
	});
});

it('tells a guest about a product known only by its setting, and its end', async () => {
	const { owner, user, spaceId, key, set } = await setup();
	const guest = await user('guest@example.com');
	await prisma.spaceGrant.create({
		data: { spaceId, userId: guest.userId, role: 'viewer' },
	});
	type Changes = {
		cursor: string;
		settings: unknown[];
		products: { id: string }[];
		deletedProductIds: string[];
	};
	const changes = (since?: string) =>
		ok<Changes>(guest, CHANGES, { spaceId, since });
	expect((await changes()).products).toEqual([]);
	await set({ minQuantity: '4' });
	const synced = await changes();
	expect(synced.products).toEqual([{ id: key.productId }]);
	expect(
		await ok(
			guest,
			`query ($spaceId: ID!) { products(spaceId: $spaceId) { id } }`,
			{ spaceId }
		)
	).toEqual([{ id: key.productId }]);
	await ok(
		owner,
		`mutation ($spaceId: ID!, $id: ID!) { deleteProduct(spaceId: $spaceId, id: $id, revision: 1) }`,
		{ spaceId, id: key.productId }
	);
	expect(await changes(synced.cursor)).toMatchObject({
		settings: [],
		products: [],
		deletedProductIds: [key.productId],
	});
});

it('loads the products of a list in one query', async () => {
	const { owner, spaceId } = await setup();
	for (const name of ['A', 'B', 'C']) {
		const { id } = await prisma.product.create({
			data: { ownerUserId: owner.userId, name, searchText: name },
		});
		await prisma.shoppingItem.create({
			data: {
				id: uuidv7(),
				spaceId,
				productId: id,
				name,
				createdById: owner.userId,
			},
		});
	}
	const spy = vi.spyOn(prisma.product, 'findMany');
	const list = await ok<unknown[]>(
		owner,
		`query ($spaceId: ID!) { shoppingList(spaceId: $spaceId) { product { name } } }`,
		{ spaceId }
	);
	expect(list).toHaveLength(3);
	expect(list).toContainEqual({ product: { name: 'B' } });
	expect(spy).toHaveBeenCalledTimes(1);
	spy.mockRestore();
});

it('decides by role', async () => {
	const { owner, user, spaceId, key, set } = await setup();
	const N = 'A-FORBIDDEN';
	const rows: [string | null, (string | undefined)[]][] = [
		['viewer', [undefined, undefined, N, N]],
		['member', [undefined, undefined, undefined, N]],
		['manager', [undefined, undefined, undefined, undefined]],
		[null, Array<string>(4).fill('NOT_FOUND')],
	];
	// A product with a setting is visible, even without stock.
	const { revision } = await set({ minQuantity: '4' });
	for (const [role, expected] of rows) {
		const who = await user(`${role}@example.com`);
		if (role) {
			await prisma.spaceGrant.create({
				data: {
					spaceId,
					userId: who.userId,
					role: role as 'viewer',
				},
			});
		}
		const got = [
			codeOf(await gql(who, LOW, { spaceId })),
			codeOf(await gql(who, GET, key)),
			codeOf(await gql(who, MARK, key)),
			codeOf(
				await gql(who, SET, {
					...key,
					input: { minQuantity: '3', revision },
				})
			),
		];
		expect([role, got]).toEqual([role, expected]);
	}
	expect(await ok(owner, GET, key)).toMatchObject({ minQuantity: '3' });
});

it('the migration switches minStock on for business spaces only', async () => {
	const { owner } = await setup();
	const make = (mode: 'business' | 'household', modules: string[]) =>
		prisma.space.create({
			data: { ownerUserId: owner.userId, name: mode, mode, modules },
		});
	const spaces = [
		await make('business', ['units']),
		await make('business', ['minStock']),
		await make('household', ['expiry']),
	];
	const dir = new URL('../prisma/migrations/', import.meta.url);
	const name = readdirSync(dir).find((d) => d.endsWith('_min_stock'))!;
	const sql = readFileSync(new URL(`${name}/migration.sql`, dir), 'utf8');
	await prisma.$executeRawUnsafe(/^UPDATE [^;]+;/m.exec(sql)![0]);
	const modules = await Promise.all(
		spaces.map((s) =>
			prisma.space.findUniqueOrThrow({ where: { id: s.id } })
		)
	);
	expect(modules.map((s) => s.modules)).toEqual([
		['units', 'minStock'],
		['minStock'],
		['expiry'],
	]);
});
