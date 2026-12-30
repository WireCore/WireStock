import { randomUUID } from 'node:crypto';
import * as mupdf from 'mupdf';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import prisma from '../src/database.js';
import type { RowChange } from '../src/services/CountState.js';
import { buildServer } from '../src/server.js';
import { toolsFor } from '../src/mcp/tools.js';
import { resetDb } from './helpers/db.js';
import { signUpAndSignIn } from './helpers/session.js';
import { uuidv7 } from './helpers/uuid.js';

vi.setConfig({ testTimeout: 30_000 });

const app = buildServer();
beforeEach(resetDb);

type Auth = { token: string; userId: string };
type Extensions = {
	code: string;
	reason?: string;
	codes?: string[];
	expiresOn?: string;
};
type Res = {
	data?: Record<string, unknown> | null;
	errors?: { message: string; extensions: Extensions }[];
};
type Lot = { id: string; code: string; kind: string; expiresOn: string | null };
type Part = {
	lot: Lot | null;
	expiresOn: string | null;
	openedOn: string | null;
	quantity: string;
};
type Item = {
	id: string;
	quantity: string;
	expiresOn: string | null;
	openedOn: string | null;
	needsReview: boolean;
	lotId: string | null;
	lot: Lot | null;
	location: { id: string };
};
type Booked = {
	lotMissing: boolean;
	movement: { id: string; quantity: string; lot: Lot | null; parts: Part[] };
	stockItems: Item[];
};
type Line = {
	expected: string;
	counted: string | null;
	correction: string | null;
	skipped: string | null;
	rows: {
		lot: Lot | null;
		expected: string;
		counted: string | null;
		correction: string;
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
const reasonOf = (res: Res) => {
	const e = res.errors?.[0]?.extensions;
	return e && (e.reason ?? e.code);
};

const LOT = 'lot { id code kind expiresOn }';
const PART = `{ ${LOT} expiresOn openedOn quantity }`;
const ITEM = `{ id quantity expiresOn openedOn needsReview lotId ${LOT} location { id } }`;
const BOOK = `mutation ($input: BookingInput!) { book(input: $input) {
	lotMissing movement { id quantity ${LOT} parts ${PART} } stockItems ${ITEM} } }`;
const PLAN = `query ($spaceId: ID!, $productId: ID!, $locationId: ID!, $quantity: Decimal!, $lotId: ID) {
	withdrawalPlan(spaceId: $spaceId, productId: $productId, locationId: $locationId, quantity: $quantity, lotId: $lotId) ${PART} }`;
const STOCK = `query ($spaceId: ID!) { stock(spaceId: $spaceId) ${ITEM} }`;
const HISTORY = `query ($spaceId: ID!) { movements(spaceId: $spaceId) { type ${LOT} parts ${PART} } }`;
const MOVE = `mutation ($input: MoveStockInput!) { moveStock(input: $input) { movements { ${LOT} } skippedStockItemIds } }`;
const CREATE = `mutation ($spaceId: ID!, $input: CreateProductInput!) {
	createProduct(spaceId: $spaceId, input: $input) { id tracking } }`;
const UPDATE = `mutation ($spaceId: ID!, $id: ID!, $input: UpdateProductInput!) {
	updateProduct(spaceId: $spaceId, id: $id, input: $input) { id tracking revision } }`;
const MERGE = `mutation ($spaceId: ID!, $keepId: ID!, $dropId: ID!) {
	mergeProducts(spaceId: $spaceId, keepId: $keepId, dropId: $dropId) { id } }`;
const PREVIEW = `query ($spaceId: ID!, $keepId: ID!, $dropId: ID!) {
	mergePreview(spaceId: $spaceId, keepId: $keepId, dropId: $dropId) { result { stock } } }`;
const LOOKUP = `query ($spaceId: ID!, $code: String!) { lookupCode(spaceId: $spaceId, code: $code) {
	product { id } ${LOT} stockItem { spaceId location { id } } existsInCatalog } }`;
const CHANGES = `query ($spaceId: ID!, $since: String) { changes(spaceId: $spaceId, since: $since) {
	cursor lots { id productId code kind expiresOn } stockItems { id lotId quantity } } }`;
const START = `mutation ($id: ID!, $spaceId: ID!, $locationIds: [ID!]!) {
	startCount(id: $id, spaceId: $spaceId, locationIds: $locationIds) { id } }`;
const LINE = `{ expected counted correction skipped rows { ${LOT} expected counted correction } }`;
const COUNT = `mutation ($input: CountLineInput!) { countLine(input: $input) ${LINE} }`;
const SESSION = `query ($id: ID!) { countSession(id: $id) { revision lines ${LINE} } }`;
const step = (name: string) =>
	`mutation ($id: ID!, $revision: Int!) { ${name}Count(id: $id, revision: $revision) { id } }`;
const IMPORT = `mutation ($input: ImportRowsInput!) { importRows(input: $input) { outcome reason } }`;
const IMPORT_PREVIEW = `query ($spaceId: ID!, $rows: [ImportRowInput!]!) {
	importPreview(spaceId: $spaceId, rows: $rows) { rows { stockNow stockAfter otherStock reason } } }`;

/// Minutes from now (negative: ago).
const at = (minutes: number) =>
	new Date(Date.now() + minutes * 60_000).toISOString();

const JAN = '2027-01-01';
const FEB = '2027-02-01';

async function setup(
	tracking = 'batch',
	modules = ['batches', 'serials', 'inventory', 'expiry']
) {
	const owner = await signUpAndSignIn(app, { email: 'owner@example.com' });
	const space = async (name: string) => {
		const { id } = await prisma.space.create({
			data: {
				ownerUserId: owner.userId,
				name,
				mode: 'business',
				modules,
			},
		});
		return id;
	};
	const place = async (spaceId: string, name: string) =>
		(
			await prisma.location.create({
				data: { spaceId, name, type: 'shelf' },
			})
		).id;
	const spaceId = await space('Lager');
	const shelf = await place(spaceId, 'Regal 1');
	const other = await place(spaceId, 'Regal 2');
	const product = async (name: string, data: object = {}) =>
		(
			await prisma.product.create({
				data: {
					ownerUserId: owner.userId,
					name,
					searchText: name.toLowerCase(),
					tracking,
					...data,
				},
			})
		).id;
	const salmon = await product('Lachs');
	const booking = (type: string, quantity?: string, input: object = {}) => ({
		movementId: uuidv7(),
		spaceId,
		locationId: shelf,
		productId: salmon,
		type,
		quantity,
		...input,
	});
	type Args = Parameters<typeof booking>;
	const book = (...args: Args) =>
		ok<Booked>(owner, BOOK, { input: booking(...args) });
	const refused = async (...args: Args) => {
		const res = await gql(owner, BOOK, { input: booking(...args) });
		expect(res.data?.book).toBeUndefined();
		return res.errors![0]!.extensions;
	};
	const plan = (quantity: string, lotId?: string) =>
		gql(owner, PLAN, {
			spaceId,
			productId: salmon,
			locationId: shelf,
			quantity,
			lotId,
		});
	/// "L1 5" of every row that holds something; without a lot "- 5".
	const stock = async (locationId = shelf, productId = salmon) =>
		(
			await prisma.stockItem.findMany({
				where: { productId, locationId, quantity: { not: 0 } },
				include: { lot: true },
			})
		)
			.map((r) => `${r.lot?.code ?? '-'} ${r.quantity.toString()}`)
			.sort();
	const lotId = async (code: string, productId = salmon) =>
		(await prisma.lot.findFirstOrThrow({ where: { code, productId } })).id;
	/// A session that has been running for an hour.
	const start = async (locationIds = [shelf]) => {
		const id = randomUUID();
		await ok(owner, START, { id, spaceId, locationIds });
		await prisma.countSession.update({
			where: { id },
			data: { startedAt: new Date(at(-60)) },
		});
		return id;
	};
	const countInput = (countId: string, input: object) => ({
		id: uuidv7(),
		countId,
		productId: salmon,
		locationId: shelf,
		...input,
	});
	const count = (countId: string, input: object) =>
		ok<Line>(owner, COUNT, { input: countInput(countId, input) });
	const close = async (id: string) => {
		for (const name of ['submit', 'close']) {
			const { revision } = await ok<{ revision: number }>(
				owner,
				SESSION,
				{ id }
			);
			await ok(owner, step(name), { id, revision });
		}
	};
	const guest = async (role?: 'viewer' | 'member' | 'manager') => {
		const user = await signUpAndSignIn(app, {
			email: `${role ?? 'stranger'}@example.com`,
		});
		if (role)
			await prisma.spaceGrant.create({
				data: { spaceId, userId: user.userId, role },
			});
		return user;
	};
	return {
		owner,
		spaceId,
		space,
		place,
		shelf,
		other,
		product,
		salmon,
		booking,
		book,
		refused,
		plan,
		stock,
		lotId,
		start,
		countInput,
		count,
		close,
		guest,
	};
}

const partsText = (parts: Part[]) =>
	parts.map((p) => `${p.lot?.code ?? '-'} ${p.quantity}`);

describe('batches', () => {
	it('keep their own rows, found by the code without case and spaces', async () => {
		const t = await setup();
		const first = await t.book('receive', '4.2', {
			lotCode: ' L26-1207 ',
			expiresOn: JAN,
		});
		expect(first).toMatchObject({
			lotMissing: false,
			movement: { lot: { code: 'L26-1207', kind: 'batch' } },
			stockItems: [{ expiresOn: JAN, needsReview: false }],
		});
		await t.book('receive', '6', { lotCode: 'L26-1214', expiresOn: JAN });
		// Without a date it gets the known one.
		await t.book('receive', '1', { lotCode: 'l26-1207' });
		expect(await t.stock()).toEqual(['L26-1207 5.2', 'L26-1214 6']);
		// Accents make another code.
		await t.book('receive', '1', { lotCode: 'É1' });
		await t.book('receive', '1', { lotCode: 'E1' });
		expect(await prisma.lot.count()).toBe(4);
	});

	it('have one best-before date', async () => {
		const t = await setup();
		await t.book('receive', '1', { lotCode: 'L1' });
		// The first receipt that has a date sets it.
		await t.book('receive', '1', { lotCode: 'L1', expiresOn: JAN });
		expect(
			await t.refused('receive', '1', { lotCode: 'L1', expiresOn: FEB })
		).toMatchObject({
			code: 'VALIDATION',
			reason: 'LOT_DATE',
			expiresOn: JAN,
		});
		const { stockItems } = await t.book('receive', '1', { lotCode: 'L1' });
		const row = stockItems.find((r) => r.expiresOn === JAN)!;
		expect(row.quantity).toBe('2');
		// An opened pack keeps its earlier date and its lot.
		const opened = await t.book('open', '1', {
			stockItemId: row.id,
			expiresOn: '2026-12-31',
		});
		expect(opened.stockItems).toContainEqual(
			expect.objectContaining({
				quantity: '1',
				expiresOn: '2026-12-31',
				lotId: row.lotId,
			})
		);
		expect(opened.movement.parts).toMatchObject([
			{ lot: { code: 'L1' }, quantity: '1' },
		]);
	});

	it('a receipt without a code is accepted and marked', async () => {
		const t = await setup();
		const input = t.booking('receive', '3');
		for (let i = 0; i < 2; i++)
			expect(await ok(t.owner, BOOK, { input })).toMatchObject({
				lotMissing: true,
				movement: { lot: null },
				stockItems: [{ quantity: '3', lot: null, needsReview: true }],
			});
		const plain = await t.product('Salz', { tracking: 'none' });
		expect(
			await t.book('receive', '1', { productId: plain })
		).toMatchObject({
			lotMissing: false,
			stockItems: [{ needsReview: false }],
		});
	});

	it('are taken earliest date first in one movement, as the plan says', async () => {
		const t = await setup();
		await t.book('receive', '6', { lotCode: 'L2', expiresOn: FEB });
		await t.book('receive', '4.2', { lotCode: 'L1', expiresOn: JAN });
		const planned = (await t.plan('5')).data!.withdrawalPlan as Part[];
		expect(partsText(planned)).toEqual(['L1 4.2', 'L2 0.8']);
		expect(await prisma.movement.count()).toBe(2);
		const input = t.booking('consume', '5');
		// Sent again: each batch loses its share once.
		for (let i = 0; i < 2; i++) {
			const { movement } = await ok<Booked>(t.owner, BOOK, { input });
			expect(movement.lot?.code).toBe('L1');
			expect(movement.parts).toEqual(planned);
		}
		expect(await t.stock()).toEqual(['L2 5.2']);
		expect(
			(await ok<{ parts: Part[] }[]>(t.owner, HISTORY, t))[0]!.parts
		).toEqual(planned);
	});

	it('a named one is taken alone and moves with its lot', async () => {
		const t = await setup();
		await t.book('receive', '4', { lotCode: 'L1', expiresOn: JAN });
		await t.book('receive', '6', { lotCode: 'L2', expiresOn: FEB });
		const lotId = await t.lotId('L2');
		expect(
			partsText((await t.plan('2', lotId)).data!.withdrawalPlan as Part[])
		).toEqual(['L2 2']);
		await t.book('consume', '2', { lotId });
		const { movement } = await t.book('move', '1', {
			lotId,
			toLocationId: t.other,
		});
		expect(partsText(movement.parts)).toEqual(['L2 1']);
		expect(await t.stock()).toEqual(['L1 4', 'L2 3']);
		expect(await t.stock(t.other)).toEqual(['L2 1']);
		// More than there is stays with this lot.
		await t.book('consume', '5', { lotId });
		expect(await t.stock()).toEqual(['L1 4', 'L2 -2']);
		await t.book('adjust', '7', { lotId });
		await t.book('empty', undefined, { lotId: await t.lotId('L1') });
		expect(await t.stock()).toEqual(['L2 7']);
	});

	it('an unopened row is only filled up from opened packs of its lot', async () => {
		const t = await setup();
		const rows = new Map<string, string>();
		for (const lotCode of ['L1', 'L2']) {
			const { stockItems } = await t.book('receive', '4', { lotCode });
			const row = stockItems.find((r) => r.lot?.code === lotCode)!;
			rows.set(lotCode, row.id);
			await t.book('open', '2', { stockItemId: row.id });
		}
		await t.book('consume', '3', { stockItemId: rows.get('L1') });
		expect(await t.stock()).toEqual(['L1 1', 'L2 2', 'L2 2']);
	});

	it('whole rows move with their lot', async () => {
		const t = await setup();
		await t.book('receive', '4', { lotCode: 'L1' });
		const { stockItems } = await t.book('receive', '6', { lotCode: 'L2' });
		const moved = await ok(t.owner, MOVE, {
			input: {
				spaceId: t.spaceId,
				toLocationId: t.other,
				items: stockItems.map((r) => ({
					movementId: uuidv7(),
					stockItemId: r.id,
				})),
			},
		});
		expect(moved).toMatchObject({ skippedStockItemIds: [] });
		expect(await t.stock(t.other)).toEqual(['L1 4', 'L2 6']);
	});

	it('come in with a line of the shopping list too', async () => {
		const t = await setup('batch', ['batches', 'shopping']);
		const { id } = await prisma.shoppingItem.create({
			data: {
				id: randomUUID(),
				spaceId: t.spaceId,
				productId: t.salmon,
				quantity: 2,
				createdById: t.owner.userId,
				name: '',
			},
		});
		await ok(
			t.owner,
			`mutation ($input: CheckShoppingItemInput!) {
				checkShoppingItem(input: $input) { id } }`,
			{
				input: {
					id,
					receive: {
						movementId: uuidv7(),
						locationId: t.shelf,
						quantity: '2',
						lotCode: 'L1',
					},
				},
			}
		);
		expect(await t.stock()).toEqual(['L1 2']);
	});

	it('refuses lots of others and codes where there are none', async () => {
		const t = await setup();
		await t.book('receive', '1', { lotCode: 'L1' });
		const lotId = await t.lotId('L1');
		const tuna = await t.product('Thunfisch');
		await t.book('receive', '1', { productId: tuna, lotCode: 'T1' });
		const foreign = await t.lotId('T1', tuna);
		for (const type of ['receive', 'consume', 'adjust', 'empty'])
			expect(
				await t.refused(type, '1', { lotId: foreign })
			).toMatchObject({ code: 'VALIDATION' });
		// Another space of the same owner has no row of it.
		const car = await t.space('Bus');
		const box = await t.place(car, 'Kiste');
		expect(
			await t.refused('consume', '1', {
				spaceId: car,
				locationId: box,
				lotId,
			})
		).toMatchObject({ code: 'VALIDATION' });
		// Its code joins the same lot there.
		await t.book('receive', '1', {
			spaceId: car,
			locationId: box,
			lotCode: 'L1',
		});
		expect(await prisma.lot.count({ where: { code: 'L1' } })).toBe(1);
		for (const input of [
			{ lotCode: '  ' },
			{ lotCode: 'x'.repeat(65) },
			{ lotCode: 'L1', lotId },
			{ lotCodes: [] },
		])
			expect(await t.refused('receive', '1', input)).toMatchObject({
				code: 'VALIDATION',
			});
		expect(
			await t.refused('consume', '1', { lotCode: 'L1' })
		).toMatchObject({ code: 'VALIDATION' });
		const plain = await t.product('Salz', { tracking: 'none' });
		expect(
			await t.refused('receive', '1', { productId: plain, lotCode: 'X' })
		).toMatchObject({ reason: 'NOT_TRACKED' });
	});

	it('with the module off: no new ones, the known ones still work', async () => {
		const t = await setup();
		await t.book('receive', '5', { lotCode: 'L1', expiresOn: JAN });
		await prisma.space.updateMany({ data: { modules: [] } });
		expect(
			await t.refused('receive', '1', { lotCode: 'L2' })
		).toMatchObject({ reason: 'MODULE_OFF' });
		expect(await prisma.lot.count()).toBe(1);
		await t.book('receive', '1', { lotCode: 'L1' });
		const lotId = await t.lotId('L1');
		await t.book('consume', '2', { lotId });
		expect(
			partsText((await t.plan('1', lotId)).data!.withdrawalPlan as Part[])
		).toEqual(['L1 1']);
		expect(await ok<Item[]>(t.owner, STOCK, t)).toMatchObject([
			{ quantity: '4', lot: { code: 'L1' } },
		]);
	});
});

describe('serial numbers', () => {
	it('are booked in one by one, all or none', async () => {
		const t = await setup('serial');
		await prisma.productUnit.create({
			data: { productId: t.salmon, name: 'Paar', factor: 2 },
		});
		const { id: unitId } = await prisma.productUnit.findFirstOrThrow();
		const { movement } = await t.book('receive', '1', {
			unitId,
			lotCodes: ['A', 'B'],
		});
		expect(partsText(movement.parts)).toEqual(['A 1', 'B 1']);
		expect(
			await t.refused('receive', '2', { lotCodes: ['C', 'a'] })
		).toMatchObject({ reason: 'SERIAL_IN_STOCK', codes: ['A'] });
		for (const [quantity, input, reason] of [
			['2', { lotCodes: ['C', 'c'] }, 'SERIAL_IN_STOCK'],
			['3', { lotCodes: ['C', 'D'] }, 'SERIAL_COUNT'],
			['2', { lotCode: 'C' }, 'SERIAL_COUNT'],
			['1.5', {}, 'WHOLE_NUMBER'],
			['0.5', { unitId, unitFactor: '1' }, 'WHOLE_NUMBER'],
		] as const)
			expect(await t.refused('receive', quantity, input)).toMatchObject({
				reason,
			});
		expect(await t.stock()).toEqual(['A 1', 'B 1']);
		expect(await prisma.lot.count()).toBe(2);
	});

	it('come back after they went out, and are nowhere twice', async () => {
		const t = await setup('serial');
		const car = await t.space('Bus');
		const box = await t.place(car, 'Kiste');
		await t.book('receive', '1', { lotCode: 'A' });
		const inCar = { spaceId: car, locationId: box, lotCode: 'A' };
		expect(await t.refused('receive', '1', inCar)).toMatchObject({
			reason: 'SERIAL_IN_STOCK',
		});
		const lotId = await t.lotId('A');
		await t.book('consume', '1', { lotId });
		// The second phone that takes it out.
		expect(await t.refused('consume', '1', { lotId })).toMatchObject({
			reason: 'SERIAL_NOT_IN_STOCK',
			codes: ['A'],
		});
		expect(reasonOf(await t.plan('1', lotId))).toBe('SERIAL_NOT_IN_STOCK');
		await t.book('receive', '1', inCar);
		const { id: row } = await prisma.stockItem.findFirstOrThrow({
			where: { spaceId: t.spaceId },
		});
		expect(
			await t.refused('adjust', '1', { stockItemId: row })
		).toMatchObject({ reason: 'SERIAL_IN_STOCK' });
		expect(
			await t.refused('adjust', '2', { stockItemId: row })
		).toMatchObject({ reason: 'SERIAL_COUNT' });
		expect(await t.stock(box)).toEqual(['A 1']);
	});

	it('the same one received at the same time ends in one row', async () => {
		const t = await setup('serial');
		const car = await t.space('Bus');
		const box = await t.place(car, 'Kiste');
		const answers = await Promise.all(
			[
				{},
				{ spaceId: car, locationId: box },
				{ locationId: t.other },
			].map((where) =>
				gql(t.owner, BOOK, {
					input: t.booking('receive', '1', {
						lotCode: 'A',
						...where,
					}),
				})
			)
		);
		const reasons = answers.map(reasonOf);
		expect(reasons.filter((r) => r === undefined)).toHaveLength(1);
		expect(reasons.filter((r) => r === 'SERIAL_IN_STOCK')).toHaveLength(2);
		expect(
			await prisma.stockItem.count({ where: { quantity: { gt: 0 } } })
		).toBe(1);
	});

	it('what an older app takes too much never makes a device negative', async () => {
		const t = await setup('serial');
		const { stockItems } = await t.book('receive', '2', {
			lotCodes: ['A', 'B'],
		});
		const row = stockItems.find((r) => r.lot?.code === 'A')!;
		await t.book('consume', '2', { stockItemId: row.id });
		expect(await t.stock()).toEqual(['- -1', 'B 1']);
		await t.book('consume', '3');
		expect(await t.stock()).toEqual(['- -3']);
	});

	it('old stock in parts does not split a device', async () => {
		const t = await setup('serial');
		await prisma.stockItem.create({
			data: {
				spaceId: t.spaceId,
				productId: t.salmon,
				locationId: t.shelf,
				quantity: '0.5',
				expiresOn: new Date(JAN),
			},
		});
		await t.book('receive', '1', { lotCode: 'A', expiresOn: FEB });
		await t.book('consume', '1');
		expect(await t.stock()).toEqual(['- -0.5', 'A 1']);
	});
});

describe('tracking', () => {
	it('needs the module in a space the caller manages', async () => {
		const t = await setup('none', []);
		const create = (auth: Auth, tracking: string) =>
			gql(auth, CREATE, {
				spaceId: t.spaceId,
				input: { name: `P ${tracking}`, tracking },
			});
		expect(reasonOf(await create(t.owner, 'batch'))).toBe('MODULE_OFF');
		expect((await create(t.owner, 'none')).errors).toBeUndefined();
		const other = await t.space('Bus');
		await prisma.space.update({
			where: { id: other },
			data: { modules: ['batches'] },
		});
		expect((await create(t.owner, 'batch')).data).toMatchObject({
			createProduct: { tracking: 'batch' },
		});
		expect(reasonOf(await create(t.owner, 'serial'))).toBe('MODULE_OFF');
		// The guest manages only the space without the module.
		const manager = await t.guest('manager');
		expect(reasonOf(await create(manager, 'batch'))).toBe('MODULE_OFF');
		const update = (auth: Auth, revision: number, tracking?: string) =>
			gql(auth, UPDATE, {
				spaceId: t.spaceId,
				id: t.salmon,
				input: { tracking, name: 'Lachs', revision },
			});
		expect(reasonOf(await update(manager, 1, 'batch'))).toBe('MODULE_OFF');
		expect((await update(t.owner, 1, 'batch')).errors).toBeUndefined();
		// As it is, or left out by an older app, it stays without the module.
		expect((await update(manager, 2, 'batch')).errors).toBeUndefined();
		expect((await update(manager, 3)).data).toMatchObject({
			updateProduct: { tracking: 'batch' },
		});
		const member = await t.guest('member');
		expect(reasonOf(await update(member, 4, 'none'))).toBe('A-FORBIDDEN');
		expect(
			await prisma.auditEvent.findFirst({
				where: { targetId: t.salmon, action: 'update' },
			})
		).toMatchObject({
			before: { tracking: 'none' },
			after: { tracking: 'batch' },
		});
	});

	it('leaves the stock alone, and serial only without devices', async () => {
		const t = await setup('none');
		let revision = 1;
		const update = async (tracking: string) => {
			const res = await gql(t.owner, UPDATE, {
				spaceId: t.spaceId,
				id: t.salmon,
				input: { tracking, revision },
			});
			if (!res.errors) revision++;
			return reasonOf(res);
		};
		await t.book('receive', '5');
		expect(await update('serial')).toBeUndefined();
		await t.book('receive', '1', { lotCode: 'A' });
		expect(await t.stock()).toEqual(['- 5', 'A 1']);
		expect(await update('batch')).toBe('SERIALS_IN_STOCK');
		await t.book('consume', '1', { lotId: await t.lotId('A') });
		expect(await update('batch')).toBeUndefined();
		// The number belonged to a device.
		expect(await t.refused('receive', '3', { lotCode: 'A' })).toMatchObject(
			{ reason: 'NOT_TRACKED' }
		);
		expect(await t.stock()).toEqual(['- 5']);
	});
});

describe('stock counts', () => {
	it('of an older app by date count all batches together', async () => {
		const t = await setup();
		await t.book('receive', '4', { lotCode: 'L1', expiresOn: JAN });
		await t.book('receive', '6', { lotCode: 'L2', expiresOn: JAN });
		for (const [counted, after] of [
			['10', ['L1 4', 'L2 6']],
			['12', ['- 2', 'L1 4', 'L2 6']],
		] as const) {
			const id = await t.start();
			expect(
				await t.count(id, {
					rows: [
						{ expiresOn: JAN, openedOn: null, quantity: counted },
					],
				})
			).toMatchObject({ expected: '10', counted });
			await t.close(id);
			expect(await t.stock()).toEqual(after);
		}
		const id = await t.start();
		await t.count(id, { rows: [{ expiresOn: JAN, quantity: '3' }] });
		await t.close(id);
		const left = await t.stock();
		expect(left.reduce((sum, r) => sum + Number(r.split(' ')[1]), 0)).toBe(
			3
		);
		expect(left.some((r) => r.startsWith('-'))).toBe(false);
	});

	it('as a sum: the surplus gets no batch, what lacks goes by date', async () => {
		const t = await setup();
		await t.book('receive', '4', { lotCode: 'L1', expiresOn: JAN });
		await t.book('receive', '6', { lotCode: 'L2', expiresOn: FEB });
		let id = await t.start();
		await t.count(id, { quantity: '11' });
		await t.close(id);
		expect(await t.stock()).toEqual(['- 1', 'L1 4', 'L2 6']);
		// Never a promise too long.
		expect(
			await prisma.stockItem.findFirst({ where: { lotId: null } })
		).toMatchObject({ expiresOn: new Date(JAN) });
		id = await t.start();
		await t.count(id, { quantity: '5' });
		await t.close(id);
		expect(await t.stock()).toEqual(['L2 5']);
	});

	it('per batch, with the batch in the report', async () => {
		const t = await setup();
		await t.book('receive', '4', { lotCode: 'L1', expiresOn: JAN });
		await t.book('receive', '6', { lotCode: 'L2', expiresOn: JAN });
		await t.book('receive', '2', { expiresOn: JAN });
		const [L1, L2] = [await t.lotId('L1'), await t.lotId('L2')];
		const id = await t.start();
		const line = await t.count(id, {
			rows: [
				{ expiresOn: JAN, lotId: L1, quantity: '3' },
				{ expiresOn: JAN, lotId: L2, quantity: '8' },
				{ expiresOn: JAN, lotId: null, quantity: '0' },
			],
		});
		expect(
			line.rows.map((r) => `${r.lot?.code} ${r.correction}`).sort()
		).toEqual(['L1 -1', 'L2 2', 'undefined -2']);
		await t.close(id);
		expect(await t.stock()).toEqual(['L1 3', 'L2 8']);
		// Counted: nothing left to check.
		expect(
			await prisma.stockItem.count({ where: { needsReview: true } })
		).toBe(0);
		const pdf = await app.inject({
			url: `/api/v1/counts/${id}/protocol.pdf`,
			headers: { authorization: `Bearer ${t.owner.token}` },
		});
		const text = mupdf.Document.openDocument(
			pdf.rawPayload,
			'application/pdf'
		)
			.loadPage(0)
			.toStructuredText('')
			.asText();
		expect(text).toContain('Charge L2');
		// Rows with and without the field do not go together.
		const next = await t.start();
		for (const rows of [
			[
				{ expiresOn: JAN, lotId: L1, quantity: '3' },
				{ expiresOn: JAN, quantity: '3' },
			],
			[{ expiresOn: JAN, lotId: randomUUID(), quantity: '3' }],
		])
			expect(
				reasonOf(
					await gql(t.owner, COUNT, {
						input: t.countInput(next, { rows }),
					})
				)
			).toBe('VALIDATION');
	});

	it('a late receipt of a batch takes the place of the nameless surplus', async () => {
		const t = await setup();
		await t.book('receive', '4', { lotCode: 'L1', occurredAt: at(-59) });
		const id = await t.start();
		await t.count(id, { quantity: '9', countedAt: at(-30) });
		await t.close(id);
		expect(await t.stock()).toEqual(['- 5', 'L1 4']);
		await t.book('receive', '5', { lotCode: 'L2', occurredAt: at(-40) });
		expect(await t.stock()).toEqual(['L1 4', 'L2 5']);
	});

	it('a late booking of a batch that was counted is not counted twice', async () => {
		const t = await setup();
		await t.book('receive', '4', { lotCode: 'L1', occurredAt: at(-59) });
		await t.book('receive', '4', { lotCode: 'L2', occurredAt: at(-59) });
		const [L1, L2] = [await t.lotId('L1'), await t.lotId('L2')];
		const id = await t.start();
		await t.count(id, {
			rows: [{ lotId: L1, quantity: '3' }],
			countedAt: at(-30),
		});
		await t.close(id);
		for (const lotId of [L1, L2])
			await t.book('consume', '1', { lotId, occurredAt: at(-40) });
		expect(await t.stock()).toEqual(['L1 3', 'L2 3']);
	});

	it('a device found elsewhere is in stock once, whatever arrives late', async () => {
		const t = await setup('serial');
		await t.book('receive', '1', { lotCode: 'A', occurredAt: at(-59) });
		const lotId = await t.lotId('A');
		const found = (id: string, quantity: string, locationId: string) =>
			t.count(id, {
				locationId,
				rows: [{ lotId, quantity }],
				countedAt: at(-30),
			});
		const id = await t.start([t.other]);
		expect(await found(id, '1', t.other)).toMatchObject({
			correction: '0',
			skipped: 'SERIAL_ELSEWHERE',
		});
		await t.close(id);
		expect(await t.stock()).toEqual(['A 1']);
		// The move that explains it was made before.
		await t.book('move', '1', {
			lotId,
			toLocationId: t.other,
			occurredAt: at(-40),
		});
		expect([await t.stock(), await t.stock(t.other)]).toEqual([
			[],
			['A 1'],
		]);
		// Counted at both places: it moves.
		const both = await t.start([t.shelf, t.other]);
		await found(both, '1', t.shelf);
		await found(both, '0', t.other);
		await t.close(both);
		expect([await t.stock(), await t.stock(t.other)]).toEqual([
			['A 1'],
			[],
		]);
	});

	it('of devices are whole, and take the nameless ones first', async () => {
		const t = await setup('serial');
		await t.book('receive', '2');
		await t.book('receive', '2', { lotCodes: ['A', 'B'] });
		const id = await t.start();
		const refused = async (input: object) =>
			reasonOf(
				await gql(t.owner, COUNT, { input: t.countInput(id, input) })
			);
		expect(await refused({ quantity: '1.5' })).toBe('WHOLE_NUMBER');
		const lotId = await t.lotId('A');
		expect(await refused({ rows: [{ lotId, quantity: '2' }] })).toBe(
			'SERIAL_COUNT'
		);
		await t.count(id, { rows: [{ quantity: '3' }] });
		await t.close(id);
		expect(await t.stock()).toEqual(['- 1', 'A 1', 'B 1']);
		const next = await t.start();
		await t.count(next, { quantity: '1' });
		await t.close(next);
		const [left, ...more] = await t.stock();
		expect(more).toEqual([]);
		expect(['A 1', 'B 1']).toContain(left);
	});

	it('entries of before there were lots mean the row without one', async () => {
		const t = await setup();
		await t.book('receive', '4', { lotCode: 'L1' });
		await t.book('receive', '2');
		const id = await t.start();
		await t.count(id, { rows: [{ lotId: null, quantity: '3' }] });
		await prisma.countEntry.updateMany({
			data: {
				rows: [{ expiresOn: null, openedOn: null, quantity: '3' }],
			},
		});
		await t.close(id);
		expect(await t.stock()).toEqual(['- 3', 'L1 4']);
	});
});

describe('merging products', () => {
	const merge = async (tracking: string) => {
		const t = await setup(tracking);
		const drop = await t.product('Wildlachs');
		const ids = { spaceId: t.spaceId, keepId: t.salmon, dropId: drop };
		return { ...t, drop, ids };
	};

	it('joins batches of the same code, also for late bookings', async () => {
		const t = await merge('batch');
		await t.book('receive', '4', { lotCode: 'L1', expiresOn: JAN });
		const ofDrop = { productId: t.drop };
		const { stockItems } = await t.book('receive', '3', {
			...ofDrop,
			lotCode: 'l1',
			expiresOn: JAN,
			occurredAt: at(-59),
		});
		await t.book('receive', '2', { ...ofDrop, lotCode: 'L2' });
		const old = await t.lotId('l1', t.drop);
		const id = await t.start();
		await t.count(id, {
			...ofDrop,
			rows: [{ expiresOn: JAN, lotId: old, quantity: '3' }],
			countedAt: at(-30),
		});
		await t.close(id);
		await ok(t.owner, MERGE, t.ids);
		expect(await t.stock()).toEqual(['L1 7', 'L2 2']);
		// A phone that was offline names the old product, row and lot; the
		// count had seen this one already.
		await t.book('consume', '1', {
			...ofDrop,
			lotId: old,
			occurredAt: at(-40),
		});
		expect(await t.stock()).toEqual(['L1 7', 'L2 2']);
		await t.book('consume', '1', {
			...ofDrop,
			lotId: old,
			stockItemId: stockItems[0]!.id,
		});
		await t.book('receive', '1', { ...ofDrop, lotCode: 'L1' });
		expect(await t.stock()).toEqual(['L1 7', 'L2 2']);
	});

	it('refuses devices with the same number, and another tracking', async () => {
		const t = await merge('serial');
		await t.book('receive', '2', { lotCodes: ['A', 'B'] });
		await t.book('receive', '2', {
			productId: t.drop,
			lotCodes: ['b', 'C'],
		});
		for (const query of [PREVIEW, MERGE])
			expect(
				(await gql(t.owner, query, t.ids)).errors![0]!.extensions
			).toMatchObject({ reason: 'SERIALS_COLLIDE', codes: ['B'] });
		expect(await t.stock(t.shelf, t.drop)).toEqual(['C 1', 'b 1']);
		const other = await t.product('Salz', { tracking: 'none' });
		expect(
			reasonOf(await gql(t.owner, PREVIEW, { ...t.ids, dropId: other }))
		).toBe('TRACKING');
	});
});

describe('reading', () => {
	it('lookupCode finds a serial number after product codes', async () => {
		const t = await setup('serial');
		await t.book('receive', '2', { lotCodes: ['SN 1-044', '4711'] });
		type Found = {
			product: { id: string } | null;
			lot: Lot | null;
			stockItem: { location: { id: string } } | null;
		};
		const lookup = (code: string, auth: Auth = t.owner) =>
			ok<Found>(auth, LOOKUP, { spaceId: t.spaceId, code });
		expect(await lookup(' sn 1-044 ')).toMatchObject({
			product: { id: t.salmon },
			lot: { code: 'SN 1-044' },
			stockItem: { location: { id: t.shelf } },
			existsInCatalog: true,
		});
		const other = await t.product('Salz', {
			codes: {
				create: { code: '4711', ownerKey: `u:${t.owner.userId}` },
			},
		});
		expect(await lookup('4711')).toMatchObject({
			product: { id: other },
			lot: null,
		});
		await prisma.space.updateMany({ data: { modules: [] } });
		await t.book('consume', '1', { lotId: await t.lotId('SN 1-044') });
		expect(await lookup('SN 1-044')).toMatchObject({
			product: { id: t.salmon },
			stockItem: null,
		});
		// A member does not learn where in a foreign space it is.
		const member = await t.guest('member');
		const car = await t.space('Bus');
		await prisma.space.updateMany({ data: { modules: ['serials'] } });
		await t.book('receive', '1', {
			spaceId: car,
			locationId: await t.place(car, 'Kiste'),
			lotCode: 'SN 1-044',
		});
		expect(await lookup('SN 1-044', member)).toMatchObject({
			product: { id: t.salmon },
			stockItem: null,
		});
	});

	it('batch codes are not looked up', async () => {
		const t = await setup();
		await t.book('receive', '1', { lotCode: 'L1' });
		expect(
			await ok(t.owner, LOOKUP, { spaceId: t.spaceId, code: 'L1' })
		).toMatchObject({ product: null, lot: null, existsInCatalog: false });
	});

	it('changes sends the lots of the space with its rows', async () => {
		const t = await setup();
		await t.book('receive', '4', { lotCode: 'L1', expiresOn: JAN });
		type Changes = {
			cursor: string;
			lots: { id: string; code: string }[];
			stockItems: { id: string; lotId: string | null }[];
		};
		const all = await ok<Changes>(t.owner, CHANGES, t);
		const lotId = await t.lotId('L1');
		expect(all).toMatchObject({
			lots: [{ id: lotId, code: 'L1', productId: t.salmon }],
			stockItems: [{ lotId, quantity: '4' }],
		});
		// An old lot that comes to another space is new there.
		const car = await t.space('Bus');
		const before = await ok<Changes>(t.owner, CHANGES, { spaceId: car });
		expect(before.lots).toEqual([]);
		await prisma.lot.updateMany({ data: { updatedAt: new Date(at(-60)) } });
		await t.book('receive', '1', {
			spaceId: car,
			locationId: await t.place(car, 'Kiste'),
			lotCode: 'L1',
		});
		const since = await ok<Changes>(t.owner, CHANGES, {
			spaceId: car,
			since: before.cursor,
		});
		expect(since.lots.map((l) => l.id)).toEqual([lotId]);
	});

	it('exports get two columns at the end once there are lots', async () => {
		const t = await setup();
		const csv = async (kind: string) =>
			(
				await app.inject({
					url: `/api/v1/spaces/${t.spaceId}/export/${kind}.csv?locale=en`,
					headers: { authorization: `Bearer ${t.owner.token}` },
				})
			).body.split('\r\n');
		await t.book('receive', '1');
		expect((await csv('stock'))[0]).toMatch(/,Opened on$/);
		expect((await csv('movements'))[0]).toMatch(/,Entry quantity$/);
		await t.book('receive', '1', { lotCode: 'L1', expiresOn: JAN });
		await t.book('receive', '1', { lotCode: 'L2', expiresOn: FEB });
		await t.book('consume', '2');
		await prisma.space.updateMany({ data: { modules: [] } });
		const stock = await csv('stock');
		expect(stock[0]).toMatch(/,Opened on,Batch,Serial number$/);
		expect(stock.filter((r) => r.endsWith(',L1,'))).toHaveLength(1);
		const movements = await csv('movements');
		expect(movements[0]).toMatch(/,Batch,Serial number$/);
		expect(movements.some((r) => r.endsWith(',"L1, L2",'))).toBe(true);
		expect((await csv('products'))[0]).not.toContain('Batch');
	});

	it('an import sees batches as other stock and marks its receipts', async () => {
		const t = await setup();
		await t.book('receive', '4', { lotCode: 'L1' });
		await t.book('receive', '6', { lotCode: 'L2' });
		const row = {
			line: 1,
			name: 'Lachs',
			quantity: '2',
			location: 'Regal 1',
			mode: 'set',
		};
		expect(
			await ok(t.owner, IMPORT_PREVIEW, {
				spaceId: t.spaceId,
				rows: [row],
			})
		).toMatchObject({
			rows: [{ stockNow: '0', stockAfter: '2', otherStock: '10' }],
		});
		for (const mode of ['set', 'add'])
			await ok(t.owner, IMPORT, {
				input: {
					importId: randomUUID(),
					spaceId: t.spaceId,
					rows: [{ ...row, mode }],
				},
			});
		expect(await t.stock()).toEqual(['- 4', 'L1 4', 'L2 6']);
		expect(
			await prisma.stockItem.findFirst({ where: { lotId: null } })
		).toMatchObject({ needsReview: true });
	});

	it('chat clients see the batch of a row', async () => {
		const t = await setup();
		await t.book('receive', '4', { lotCode: 'L1' });
		await t.book('receive', '6');
		const user = await prisma.user.findUniqueOrThrow({
			where: { id: t.owner.userId },
		});
		const { items } = await toolsFor(user).get_stock({
			productId: t.salmon,
		});
		expect(items).toHaveLength(2);
		expect(items.map((i) => 'batch' in i && i.batch).sort()).toEqual(
			['L1', false].sort()
		);
	});

	it('is for viewers, booking for members, nothing for strangers', async () => {
		const t = await setup();
		await t.book('receive', '4', { lotCode: 'L1' });
		const lotId = await t.lotId('L1');
		const plan = {
			spaceId: t.spaceId,
			productId: t.salmon,
			locationId: t.shelf,
			quantity: '1',
		};
		const viewer = await t.guest('viewer');
		expect(await ok<Item[]>(viewer, STOCK, t)).toMatchObject([
			{ lot: { code: 'L1' } },
		]);
		expect(await ok<Part[]>(viewer, PLAN, plan)).toHaveLength(1);
		const book = (auth: Auth) =>
			gql(auth, BOOK, { input: t.booking('consume', '1', { lotId }) });
		expect(reasonOf(await book(viewer))).toBe('A-FORBIDDEN');
		for (const role of ['member', 'manager'] as const) {
			const guest = await t.guest(role);
			expect(await ok<Part[]>(guest, PLAN, plan)).toHaveLength(1);
			expect((await book(guest)).errors).toBeUndefined();
		}
		const stranger = await t.guest();
		for (const res of [
			await gql(stranger, STOCK, t),
			await gql(stranger, PLAN, plan),
			await gql(stranger, CHANGES, t),
			await gql(stranger, LOOKUP, { spaceId: t.spaceId, code: 'L1' }),
			await book(stranger),
		])
			expect(reasonOf(res)).toBe('NOT_FOUND');
	});
});

describe('for any order of bookings', () => {
	it.each(['batch', 'serial'])(
		'%s: every row is the sum of its movements, nothing gets lost',
		async (tracking) => {
			const t = await setup(tracking);
			// A small generator with a seed, so a failure can be repeated.
			let seed = tracking === 'batch' ? 5 : 9;
			// The low digits repeat soon, so it takes the high ones.
			const random = (n: number) => {
				seed = (seed * 1103515245 + 12345) % 2147483648;
				return (seed >> 16) % n;
			};
			const pick = <T>(all: T[]) => all[random(all.length)]!;
			const codes = ['A', 'B', 'C', 'D', 'E'];
			const places = [t.shelf, t.other];
			const held = new Map(places.map((p) => [p, 0]));
			const add = (place: string, n: number) =>
				held.set(place, held.get(place)! + n);
			let refusals = 0;
			for (let i = 0; i < 120; i++) {
				const here = pick(places);
				const there = places.find((p) => p !== here)!;
				const n = 1 + random(3);
				const lots = await prisma.lot.findMany({
					where: { stockItems: { some: { locationId: here } } },
					orderBy: { code: 'asc' },
				});
				const lot = random(2) && lots.length ? pick(lots) : null;
				const type = pick([
					'receive',
					'receive',
					'consume',
					'move',
					'open',
					'adjust',
					'count',
				]);
				if (type === 'count') {
					const id = await t.start([here]);
					const quantity = String(Math.max(held.get(here)! + 1, 0));
					await t.count(id, { locationId: here, quantity });
					await t.close(id);
					held.set(here, Number(quantity));
				} else {
					const rows = await prisma.stockItem.findMany({
						where: {
							locationId: here,
							quantity: { gt: 0 },
							openedOn: type === 'open' ? null : undefined,
						},
						include: { lot: true },
						orderBy: [
							{ lot: { code: 'asc' } },
							{ openedOn: 'asc' },
						],
					});
					const row = rows.length ? pick(rows) : null;
					if ((type === 'open' || type === 'adjust') && !row)
						continue;
					const device = row?.lot?.kind === 'serial';
					const quantity =
						type === 'open' ||
						(type === 'adjust' && device) ||
						(tracking === 'serial' && lot)
							? 1
							: n;
					const input = t.booking(type, String(quantity), {
						locationId: here,
						...(type === 'move' && { toLocationId: there }),
						...(type === 'receive'
							? random(4) && {
									lotCodes:
										tracking === 'serial'
											? codes.slice(0, quantity)
											: undefined,
									lotCode:
										tracking === 'batch'
											? pick(codes)
											: undefined,
								}
							: type === 'open' || type === 'adjust'
								? { stockItemId: row!.id }
								: { lotId: lot?.id }),
					});
					const res = await gql(t.owner, BOOK, { input });
					if (res.errors) {
						// Only devices refuse, and then nothing has changed.
						expect(tracking).toBe('serial');
						expect(reasonOf(res)).toMatch(
							/^SERIAL_(NOT_)?IN_STOCK$/
						);
						refusals++;
					} else {
						// Again: nothing twice.
						await ok(t.owner, BOOK, { input });
						if (type === 'receive') add(here, quantity);
						if (type === 'consume' || type === 'move')
							add(here, -quantity);
						if (type === 'move') add(there, quantity);
						if (type === 'adjust')
							add(here, quantity - row!.quantity.toNumber());
					}
				}
			}
			const sums = new Map<string, number>();
			const keyOf = (c: Omit<RowChange, 'delta'>) =>
				[c.locationId, c.expiresOn, c.openedOn, c.lotId ?? null].join();
			for (const m of await prisma.movement.findMany())
				for (const c of m.rowChanges as RowChange[])
					sums.set(
						keyOf(c),
						(sums.get(keyOf(c)) ?? 0) + Number(c.delta)
					);
			const rows = await prisma.stockItem.findMany({
				include: { lot: true },
			});
			const day = (d: Date | null) =>
				d?.toISOString().slice(0, 10) ?? null;
			const keys = rows.map((r) =>
				keyOf({
					...r,
					expiresOn: day(r.expiresOn),
					openedOn: day(r.openedOn),
				})
			);
			expect(new Set(keys).size).toBe(keys.length);
			expect(rows.map((r) => r.quantity.toNumber())).toEqual(
				keys.map((k) => sums.get(k) ?? 0)
			);
			for (const place of places)
				expect(
					rows
						.filter((r) => r.locationId === place)
						.reduce((sum, r) => sum + r.quantity.toNumber(), 0)
				).toBe(held.get(place));
			if (tracking === 'serial') {
				expect(refusals).toBeGreaterThan(0);
				for (const code of codes) {
					const own = rows
						.filter((r) => r.lot?.code === code)
						.map((r) => r.quantity.toNumber())
						.filter((q) => q !== 0);
					expect([[], [1]]).toContainEqual(own);
				}
			} else expect(refusals).toBe(0);
		},
		90_000
	);
});
