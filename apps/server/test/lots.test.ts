import { randomUUID } from 'node:crypto';
import * as mupdf from 'mupdf';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import prisma from '../src/database.js';
import type { RowChange, StoredRow } from '../src/services/CountState.js';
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
	withheld: boolean;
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
	product { id } device { product { id } ${LOT} status stockItem { spaceId location { id } } }
	existsInCatalog } }`;
const CHANGES = `query ($spaceId: ID!, $since: String) { changes(spaceId: $spaceId, since: $since) {
	cursor lots { id productId code kind expiresOn } stockItems { id lotId quantity } } }`;
const START = `mutation ($id: ID!, $spaceId: ID!, $locationIds: [ID!]!) {
	startCount(id: $id, spaceId: $spaceId, locationIds: $locationIds) { id } }`;
const LINE = `{ expected counted correction skipped withheld rows { ${LOT} expected counted correction } }`;
const COUNT = `mutation ($input: CountLineInput!) { countLine(input: $input) ${LINE} }`;
const SESSION = `query ($id: ID!) { countSession(id: $id) { revision differences lines ${LINE} } }`;
const step = (name: string) =>
	`mutation ($id: ID!, $revision: Int!) { ${name}Count(id: $id, revision: $revision) { id } }`;
const IMPORT = `mutation ($input: ImportRowsInput!) { importRows(input: $input) { outcome reason } }`;
const IMPORT_PREVIEW = `query ($spaceId: ID!, $rows: [ImportRowInput!]!) {
	importPreview(spaceId: $spaceId, rows: $rows) { rows { stockNow stockAfter otherStock reason } } }`;

/// Minutes from now (negative: ago).
const at = (minutes: number) =>
	new Date(Date.now() + minutes * 60_000).toISOString();

const JAN = '2099-01-01';
const FEB = '2099-02-01';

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

/// The first page of the report of a count.
async function protocolText(auth: Auth, id: string, locale: string) {
	const pdf = await app.inject({
		url: `/api/v1/counts/${id}/protocol.pdf?locale=${locale}`,
		headers: { authorization: `Bearer ${auth.token}` },
	});
	return mupdf.Document.openDocument(pdf.rawPayload, 'application/pdf')
		.loadPage(0)
		.toStructuredText('')
		.asText()
		.replace(/\s+/g, ' ');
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

	it('several codes are for serial numbers only', async () => {
		const t = await setup('batch', ['batches', 'serials', 'shopping']);
		const plain = await t.product('Salz', { tracking: 'none' });
		const lotCodes = ['A', 'B'];
		expect(await t.refused('receive', '5', { lotCodes })).toMatchObject({
			reason: 'NOT_TRACKED',
		});
		expect(
			await t.refused('receive', '2', { lotCodes, productId: plain })
		).toMatchObject({ reason: 'NOT_TRACKED' });
		// Also with codes it knows.
		await t.book('receive', '1', { lotCode: 'A' });
		expect(
			await t.refused('receive', '1', { lotCodes: ['A'] })
		).toMatchObject({ reason: 'NOT_TRACKED' });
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
		const res = await gql(
			t.owner,
			`mutation ($input: CheckShoppingItemInput!) {
				checkShoppingItem(input: $input) { id } }`,
			{
				input: {
					id,
					receive: {
						movementId: uuidv7(),
						locationId: t.shelf,
						quantity: '5',
						lotCodes,
					},
				},
			}
		);
		expect(reasonOf(res)).toBe('NOT_TRACKED');
		expect(await t.stock()).toEqual(['A 1']);
		expect(await prisma.lot.count()).toBe(1);
	});

	it('a count by hand of a batch in several rows needs the row', async () => {
		const t = await setup();
		await t.book('receive', '5', { lotCode: 'A' });
		const lotId = await t.lotId('A');
		// One row is the batch, also after the batch got a date elsewhere.
		await t.book('receive', '1', {
			lotCode: 'A',
			expiresOn: JAN,
			locationId: t.other,
		});
		await t.book('adjust', '6', { lotId });
		expect(await t.stock()).toEqual(['A 6']);
		expect(
			await t.refused('adjust', '6', { lotId, expiresOn: FEB })
		).toMatchObject({ reason: 'LOT_DATE' });
		const { stockItems } = await t.book('receive', '3', { lotCode: 'A' });
		expect(await t.stock()).toEqual(['A 3', 'A 6']);
		expect(await t.refused('adjust', '8', { lotId })).toMatchObject({
			reason: 'LOT_ROWS',
		});
		const dated = stockItems.find((r) => r.expiresOn)!;
		await t.book('adjust', '2', { lotId, stockItemId: dated.id });
		expect(await t.stock()).toEqual(['A 2', 'A 6']);
	});

	it('undated rows go by the date their batch got later', async () => {
		const t = await setup();
		const undated = await t.book('receive', '5', { lotCode: 'A' });
		await t.book('receive', '5', { lotCode: 'B', expiresOn: FEB });
		await t.book('receive', '1', {
			lotCode: 'A',
			expiresOn: JAN,
			locationId: t.other,
		});
		expect(
			partsText((await t.plan('6')).data!.withdrawalPlan as Part[])
		).toEqual(['A 5', 'B 1']);
		// Not kept longer than the batch once it is opened.
		await prisma.product.updateMany({ data: { openedLifeDays: 36500 } });
		const { stockItems } = await t.book('open', '1', {
			stockItemId: undated.stockItems[0]!.id,
		});
		expect(stockItems.find((r) => r.openedOn)).toMatchObject({
			expiresOn: JAN,
		});
		// A surplus nobody named gets no longer date than that.
		const id = await t.start();
		await t.count(id, { quantity: '12' });
		await t.close(id);
		expect(
			await prisma.stockItem.findFirst({ where: { lotId: null } })
		).toMatchObject({ expiresOn: new Date(JAN) });
		// Named by the date, too.
		await t.book('consume', '7', { expiresOn: JAN });
		expect(await t.stock()).toEqual(['B 5']);
	});

	it('undated rows of a batch show up when its date comes near', async () => {
		const t = await setup();
		const soon = at(2 * 24 * 60).slice(0, 10);
		await t.book('receive', '5', { lotCode: 'A' });
		await t.book('receive', '1', { lotCode: 'B', expiresOn: JAN });
		await prisma.lot.updateMany({
			where: { code: 'A' },
			data: { expiresOn: new Date(soon) },
		});
		await prisma.lot.updateMany({
			where: { code: 'B' },
			data: { expiresOn: new Date('2099-01-01') },
		});
		await prisma.stockItem.updateMany({
			where: { lot: { code: 'B' } },
			data: { expiresOn: new Date('2099-01-01') },
		});
		expect(
			await ok<Item[]>(
				t.owner,
				`query ($spaceId: ID!) {
					stock(spaceId: $spaceId, expiringWithinDays: 3, sort: EXPIRES_ON) ${ITEM} }`,
				t
			)
		).toMatchObject([{ quantity: '5', lot: { code: 'A' } }]);
		const user = await prisma.user.findUniqueOrThrow({
			where: { id: t.owner.userId },
		});
		expect(
			(await toolsFor(user).list_expiring({ withinDays: 3 })).items
		).toMatchObject([{ quantity: 5, expiresOn: soon }]);
	});

	it('untracked rows keep their mark until they are counted', async () => {
		const t = await setup('none');
		await t.book('consume', '2');
		await t.book('receive', '2');
		const { stockItems } = await t.book('receive', '3');
		expect(stockItems).toMatchObject([
			{ quantity: '3', needsReview: true },
		]);
	});

	it('stock without its batch stays marked wherever it goes', async () => {
		const t = await setup();
		const marks = async () =>
			(
				await prisma.stockItem.findMany({
					orderBy: { quantity: 'asc' },
				})
			).map((r) => [
				r.locationId === t.shelf ? 'shelf' : 'other',
				r.quantity.toNumber(),
				r.needsReview,
			]);
		const { stockItems } = await t.book('receive', '3');
		await t.book('move', '1', { toLocationId: t.other });
		expect(await marks()).toEqual([
			['other', 1, true],
			['shelf', 2, true],
		]);
		await ok(t.owner, MOVE, {
			input: {
				spaceId: t.spaceId,
				toLocationId: t.other,
				items: [
					{ movementId: uuidv7(), stockItemId: stockItems[0]!.id },
				],
			},
		});
		expect(await marks()).toEqual([
			['shelf', 0, false],
			['other', 3, true],
		]);
		await t.book('consume', '3', { locationId: t.other });
		expect(
			await prisma.stockItem.count({ where: { needsReview: true } })
		).toBe(0);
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

	/// The rows at the shelf with their mark for review: "L1 4 !".
	const marks = async (shelf: string) =>
		(
			await prisma.stockItem.findMany({
				where: { locationId: shelf },
				include: { lot: true },
			})
		)
			.map(
				(r) =>
					`${r.lot?.code ?? '-'} ${r.quantity.toString()}${r.needsReview ? ' !' : ''}`
			)
			.sort();
	// As the app and the web of 0.3.0 send them: a sum, or a date with all
	// batches of it.
	it.each([
		['a sum', (quantity: string) => ({ quantity })],
		[
			'a date',
			(quantity: string) => ({
				rows: [{ expiresOn: JAN, openedOn: null, quantity }],
			}),
		],
	])(
		'%s of an older app that changes batches marks them for review',
		async (_, amount) => {
			const t = await setup();
			for (const [lotCode, quantity] of [
				['L1', '4'],
				['L2', '6'],
			] as const)
				await t.book('receive', quantity, { lotCode, expiresOn: JAN });
			const counted = async (quantity: string) => {
				const id = await t.start();
				await t.count(id, {
					...amount(quantity),
					expectedSeen: '10',
				});
				await t.close(id);
				return marks(t.shelf);
			};
			// Right as it is.
			expect(await counted('10')).toEqual(['L1 4', 'L2 6']);
			// Surplus: nobody said which batch it is.
			expect(await counted('12')).toEqual(['- 2 !', 'L1 4 !', 'L2 6 !']);
			// The same again does not tell either.
			expect(await counted('12')).toEqual(['- 2 !', 'L1 4 !', 'L2 6 !']);
			// Shortage: which batch lacks is a guess.
			for (const row of await counted('5'))
				expect(row).toMatch(/ (0|[1-9]\d* !)$/);
			const { _sum } = await prisma.stockItem.aggregate({
				_sum: { quantity: true },
			});
			expect(_sum.quantity?.toNumber()).toBe(5);
			// Batch by batch it is known.
			const lots = await prisma.stockItem.findMany({
				where: { quantity: { gt: 0 } },
			});
			const id = await t.start();
			await t.count(id, {
				rows: lots.map(({ lotId, quantity }) => ({
					lotId,
					expiresOn: JAN,
					openedOn: null,
					quantity: quantity.toString(),
				})),
			});
			await t.close(id);
			expect((await marks(t.shelf)).join()).not.toContain('!');
			// Nothing is left to check where nothing lies.
			expect((await counted('0')).join()).not.toContain('!');
		}
	);

	it('as a sum marks devices, and nothing of untracked products', async () => {
		const t = await setup('serial');
		await t.book('receive', '3', { lotCodes: ['S1', 'S2', 'S3'] });
		const tuna = await t.product('Thunfisch', { tracking: 'none' });
		await t.book('receive', '3', { productId: tuna });
		const id = await t.start();
		await t.count(id, { quantity: '2' });
		await t.count(id, { productId: tuna, quantity: '2' });
		await t.close(id);
		expect(
			(await marks(t.shelf)).map((r) => r.replace(/S\d/, 'S')).sort()
		).toEqual(['- 2', 'S 0', 'S 1 !', 'S 1 !']);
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
				{ expiresOn: JAN, openedOn: null, lotId: L1, quantity: '3' },
				{ expiresOn: JAN, openedOn: null, lotId: L2, quantity: '8' },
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

	/// Rows as text: the date (none, own: that of an opened pack), a star for
	/// each day it was opened on (none: unopened), the amount.
	const DATES = { none: null, jan: JAN, feb: FEB, own: '2026-12-31' };
	const DAYS = [null, '2026-12-01', '2026-12-02'];
	const rowsIn = (text: string) =>
		text
			.split(', ')
			.filter(Boolean)
			.map((row) => {
				const [, date, stars, quantity] =
					/^([a-z]+)(\**) (-?\d+)$/.exec(row)!;
				return {
					expiresOn: DATES[date as keyof typeof DATES],
					openedOn: DAYS[stars!.length]!,
					quantity: quantity!,
				};
			});
	const sorted = (text: string) => text.split(', ').sort().join(', ');

	/// The batch A with this date, to count from any stock.
	async function batchAt(date: string | null) {
		const t = await setup();
		const { id: lotId } = await prisma.lot.create({
			data: {
				productId: t.salmon,
				kind: 'batch',
				code: 'A',
				expiresOn: date && new Date(date),
			},
		});
		const left = async () =>
			(
				await prisma.stockItem.findMany({
					where: { quantity: { not: 0 } },
				})
			)
				.map((r) => {
					const day = (d: Date | null) =>
						d?.toISOString().slice(0, 10) ?? null;
					const [name] = Object.entries(DATES).find(
						([, d]) => d === day(r.expiresOn)
					)!;
					const stars = '*'.repeat(DAYS.indexOf(day(r.openedOn)));
					return `${name}${stars} ${r.quantity.toString()}`;
				})
				.sort()
				.join(', ');
		/// The stock after the count was closed, or why it was refused.
		const after = async (stock: string, rows: object[]) => {
			await prisma.countSession.deleteMany();
			await prisma.movement.deleteMany();
			await prisma.stockItem.deleteMany();
			await prisma.stockItem.createMany({
				data: rowsIn(stock).map((r) => ({
					spaceId: t.spaceId,
					productId: t.salmon,
					locationId: t.shelf,
					lotId,
					expiresOn: r.expiresOn && new Date(r.expiresOn),
					openedOn: r.openedOn && new Date(r.openedOn),
					quantity: r.quantity,
				})),
			});
			const id = await t.start();
			const res = await gql(t.owner, COUNT, {
				input: t.countInput(id, {
					rows: rows.map((r) => ({ lotId, ...r })),
				}),
			});
			if (res.errors) return reasonOf(res)!;
			await t.close(id);
			return left();
		};
		return { ...t, lotId, left, after };
	}

	// 7 are counted. One line for each openedOn: left out, null, * and **. In it
	// expiresOn: left out, null, jan, feb, own.
	it.each<{
		name: string;
		date: string | null;
		table: Record<string, string>;
	}>([
		{
			name: 'of 2099-01-01',
			date: JAN,
			table: {
				'': `
					jan 7 | jan 7 | jan 7 | LOT_DATE | LOT_DATE
					jan 7 | jan 7 | jan 7 | LOT_DATE | LOT_DATE
					jan* 7 | jan* 7 | jan* 7 | LOT_DATE | own* 7
					jan** 7 | jan** 7 | jan** 7 | LOT_DATE | own** 7`,
				'none 0': `
					jan 7 | jan 7 | jan 7 | LOT_DATE | LOT_DATE
					jan 7 | jan 7 | jan 7 | LOT_DATE | LOT_DATE
					jan* 7 | jan* 7 | jan* 7 | LOT_DATE | own* 7
					jan** 7 | jan** 7 | jan** 7 | LOT_DATE | own** 7`,
				'none 5': `
					LOT_ROWS | LOT_ROWS | LOT_ROWS | LOT_ROWS | LOT_ROWS
					LOT_ROWS | none 7 | LOT_ROWS | LOT_ROWS | LOT_ROWS
					LOT_ROWS | none 5, jan* 7 | none 5, jan* 7 | LOT_DATE | none 5, own* 7
					LOT_ROWS | none 5, jan** 7 | none 5, jan** 7 | LOT_DATE | none 5, own** 7`,
				'jan 3': `
					LOT_ROWS | LOT_ROWS | LOT_ROWS | LOT_ROWS | LOT_ROWS
					LOT_ROWS | LOT_ROWS | jan 7 | LOT_ROWS | LOT_ROWS
					LOT_ROWS | jan 3, jan* 7 | jan 3, jan* 7 | LOT_DATE | jan 3, own* 7
					LOT_ROWS | jan 3, jan** 7 | jan 3, jan** 7 | LOT_DATE | jan 3, own** 7`,
				'none 5, jan 3': `
					LOT_ROWS | LOT_ROWS | LOT_ROWS | LOT_ROWS | LOT_ROWS
					LOT_ROWS | none 7, jan 3 | none 5, jan 7 | LOT_ROWS | LOT_ROWS
					LOT_ROWS | none 5, jan 3, jan* 7 | none 5, jan 3, jan* 7 | LOT_DATE | none 5, jan 3, own* 7
					LOT_ROWS | none 5, jan 3, jan** 7 | none 5, jan 3, jan** 7 | LOT_DATE | none 5, jan 3, own** 7`,
				'none 0, jan 3': `
					LOT_ROWS | LOT_ROWS | LOT_ROWS | LOT_ROWS | LOT_ROWS
					LOT_ROWS | LOT_ROWS | jan 7 | LOT_ROWS | LOT_ROWS
					LOT_ROWS | jan 3, jan* 7 | jan 3, jan* 7 | LOT_DATE | jan 3, own* 7
					LOT_ROWS | jan 3, jan** 7 | jan 3, jan** 7 | LOT_DATE | jan 3, own** 7`,
				'none 5, jan 0': `
					LOT_ROWS | LOT_ROWS | LOT_ROWS | LOT_ROWS | LOT_ROWS
					LOT_ROWS | none 7 | LOT_ROWS | LOT_ROWS | LOT_ROWS
					LOT_ROWS | none 5, jan* 7 | none 5, jan* 7 | LOT_DATE | none 5, own* 7
					LOT_ROWS | none 5, jan** 7 | none 5, jan** 7 | LOT_DATE | none 5, own** 7`,
				'own* 2': `
					LOT_ROWS | LOT_ROWS | LOT_ROWS | LOT_ROWS | LOT_ROWS
					LOT_ROWS | LOT_ROWS | own* 2, jan 7 | LOT_ROWS | LOT_ROWS
					LOT_ROWS | LOT_ROWS | LOT_ROWS | LOT_ROWS | own* 7
					LOT_ROWS | own* 2, jan** 7 | own* 2, jan** 7 | LOT_DATE | own* 2, own** 7`,
				'none* 2': `
					LOT_ROWS | LOT_ROWS | LOT_ROWS | LOT_ROWS | LOT_ROWS
					LOT_ROWS | LOT_ROWS | none* 2, jan 7 | LOT_ROWS | LOT_ROWS
					LOT_ROWS | none* 7 | LOT_ROWS | LOT_ROWS | LOT_ROWS
					LOT_ROWS | none* 2, jan** 7 | none* 2, jan** 7 | LOT_DATE | none* 2, own** 7`,
				'jan 3, jan* 2': `
					LOT_ROWS | LOT_ROWS | LOT_ROWS | LOT_ROWS | LOT_ROWS
					LOT_ROWS | LOT_ROWS | jan 7, jan* 2 | LOT_ROWS | LOT_ROWS
					LOT_ROWS | LOT_ROWS | jan 3, jan* 7 | LOT_ROWS | LOT_ROWS
					LOT_ROWS | jan 3, jan* 2, jan** 7 | jan 3, jan* 2, jan** 7 | LOT_DATE | jan 3, jan* 2, own** 7`,
				'jan 3, own* 0': `
					LOT_ROWS | LOT_ROWS | LOT_ROWS | LOT_ROWS | LOT_ROWS
					LOT_ROWS | LOT_ROWS | jan 7 | LOT_ROWS | LOT_ROWS
					LOT_ROWS | jan 3, jan* 7 | jan 3, jan* 7 | LOT_DATE | jan 3, own* 7
					LOT_ROWS | jan 3, jan** 7 | jan 3, jan** 7 | LOT_DATE | jan 3, own** 7`,
				'own* 2, own** 1': `
					LOT_ROWS | LOT_ROWS | LOT_ROWS | LOT_ROWS | LOT_ROWS
					LOT_ROWS | LOT_ROWS | own* 2, own** 1, jan 7 | LOT_ROWS | LOT_ROWS
					LOT_ROWS | LOT_ROWS | LOT_ROWS | LOT_ROWS | own* 7, own** 1
					LOT_ROWS | LOT_ROWS | LOT_ROWS | LOT_ROWS | own* 2, own** 7`,
			},
		},
		{
			name: 'without a date',
			date: null,
			table: {
				'': `
					none 7 | none 7 | LOT_DATE | LOT_DATE | LOT_DATE
					none 7 | none 7 | LOT_DATE | LOT_DATE | LOT_DATE
					none* 7 | none* 7 | jan* 7 | feb* 7 | own* 7
					none** 7 | none** 7 | jan** 7 | feb** 7 | own** 7`,
				'none 5': `
					LOT_ROWS | LOT_ROWS | LOT_ROWS | LOT_ROWS | LOT_ROWS
					LOT_ROWS | none 7 | LOT_ROWS | LOT_ROWS | LOT_ROWS
					LOT_ROWS | none 5, none* 7 | none 5, jan* 7 | none 5, feb* 7 | none 5, own* 7
					LOT_ROWS | none 5, none** 7 | none 5, jan** 7 | none 5, feb** 7 | none 5, own** 7`,
				'own* 2': `
					LOT_ROWS | LOT_ROWS | LOT_ROWS | LOT_ROWS | LOT_ROWS
					LOT_ROWS | own* 2, none 7 | LOT_ROWS | LOT_ROWS | LOT_ROWS
					LOT_ROWS | LOT_ROWS | LOT_ROWS | LOT_ROWS | own* 7
					LOT_ROWS | own* 2, none** 7 | own* 2, jan** 7 | own* 2, feb** 7 | own* 2, own** 7`,
			},
		},
	])(
		'a count of a batch $name changes the row it names, or none',
		async ({ date, table }) => {
			const t = await batchAt(date);
			for (const [stock, lines] of Object.entries(table)) {
				const cells = lines
					.trim()
					.split('\n')
					.map((line) => line.trim().split(' | ').map(sorted));
				const found: string[][] = [];
				for (const openedOn of [undefined, ...DAYS]) {
					const line: string[] = [];
					for (const expiresOn of [
						undefined,
						...Object.values(DATES),
					])
						line.push(
							await t.after(stock, [
								{ expiresOn, openedOn, quantity: '7' },
							])
						);
					found.push(line);
				}
				expect(found, `in stock: ${stock}`).toEqual(cells);
			}
		},
		180_000
	);

	it('several rows of a batch in one count leave what was counted', async () => {
		const t = await batchAt(JAN);
		// In stock, counted, in stock after it.
		for (const [stock, counted, left] of [
			['none 5, jan 0', 'jan 0, none 5', 'none 5'],
			['none 5, jan 0', 'jan 0', 'none 5'],
			['none 0, jan 3', 'none 0', 'jan 3'],
			['none 0, jan 3', 'none 0, jan 2', 'jan 2'],
			['none 5, jan 3', 'jan 0, none 8', 'none 8'],
			['none 5, jan 3', 'none 0, jan 0', ''],
			['jan 3', 'jan 2, jan* 1', 'jan 2, jan* 1'],
			[
				'jan 3, own* 2',
				'jan 2, own* 1, own** 1',
				'jan 2, own* 1, own** 1',
			],
			['own* 2', 'own* 0, jan 4', 'jan 4'],
			['own* 0, jan 3', 'own* 0, jan 3', 'jan 3'],
			['', 'jan 4, own* 1', 'jan 4, own* 1'],
		] as const)
			expect(
				await t.after(stock, rowsIn(counted)),
				`${stock} counted as ${counted}`
			).toBe(sorted(left));
		// Two entries that end at the same row.
		expect(
			await t.after('', [
				{ quantity: '4' },
				{ expiresOn: JAN, openedOn: null, quantity: '4' },
			])
		).toBe('VALIDATION');
		// The refusal names the date the batch has.
		const id = await t.start([t.other]);
		expect(
			(
				await gql(t.owner, COUNT, {
					input: t.countInput(id, {
						locationId: t.other,
						rows: [
							{ lotId: t.lotId, expiresOn: FEB, quantity: '4' },
						],
					}),
				})
			).errors![0]!.extensions
		).toMatchObject({ reason: 'LOT_DATE', expiresOn: JAN });
	});

	/// 5 of A without a date and 3 with one, as somebody books them.
	async function twoRows() {
		const t = await setup();
		await t.book('receive', '5', { lotCode: 'A', occurredAt: at(-59) });
		await t.book('receive', '3', {
			lotCode: 'A',
			expiresOn: JAN,
			occurredAt: at(-59),
		});
		const lotId = await t.lotId('A');
		const row = (expiresOn: string | null, quantity: string) => ({
			lotId,
			expiresOn,
			openedOn: null,
			quantity,
		});
		const useUp = async (expiresOn: string | null) => {
			const { id } = await prisma.stockItem.findFirstOrThrow({
				where: { expiresOn: expiresOn && new Date(expiresOn) },
			});
			await t.book('empty', undefined, { stockItemId: id });
		};
		return { ...t, lotId, row, useUp };
	}

	it.each([
		[JAN, 'A 5'],
		[null, 'A 3'],
	])(
		'a row used up and counted as 0 leaves the other (%s)',
		async (date, left) => {
			const t = await twoRows();
			await t.useUp(date);
			const id = await t.start();
			await t.count(id, { rows: [t.row(date, '0')] });
			await t.close(id);
			expect(await t.stock()).toEqual([left]);
		}
	);

	/// All unopened goods of the batch together, as somebody sees them.
	const pile = (quantity: string) => ({ unopenedOfLot: true, quantity });

	it('the unopened goods of a batch are counted as one amount', async () => {
		const t = await batchAt(JAN);
		// In stock, counted, in stock after it.
		for (const [stock, quantity, left] of [
			['none 5, jan 3', '8', 'none 5, jan 3'],
			['none 5, jan 3', '10', 'none 5, jan 5'],
			['none 5, jan 3', '6', 'none 3, jan 3'],
			['none 5, jan 3', '2', 'jan 2'],
			['none 5, jan 3', '0', ''],
			['none -2, jan 5', '3', 'jan 3'],
			['none 5', '7', 'none 7'],
			['none 5, jan 0', '7', 'none 7'],
			['none 0, jan 3', '7', 'jan 7'],
			['', '7', 'jan 7'],
			['', '0', ''],
			['none 0', '7', 'jan 7'],
			['none 0, jan 0', '7', 'jan 7'],
			// Opened packs are another matter.
			['jan* 2', '7', 'jan* 2, jan 7'],
			['none 5, own* 2', '4', 'none 4, own* 2'],
		] as const)
			expect(
				await t.after(stock, [pile(quantity)]),
				`${stock} counted as ${quantity}`
			).toBe(sorted(left));
		expect(
			await t.after('none 5, jan 3, own* 2', [
				pile('7'),
				...rowsIn('own* 1, jan** 1'),
			])
		).toBe(sorted('none 4, jan 3, own* 1, jan** 1'));
		// Not together with one of its rows, a date, or without a batch.
		for (const rows of [
			[pile('4'), ...rowsIn('none 4')],
			[pile('4'), ...rowsIn('jan 4')],
			[pile('4'), { quantity: '4' }],
			[pile('4'), pile('4')],
			[{ ...pile('4'), expiresOn: JAN }],
			[{ ...pile('4'), openedOn: '2026-12-01' }],
			[{ ...pile('4'), lotId: null }],
		])
			expect(await t.after('none 5, jan 3', rows)).toBe('VALIDATION');
	});

	it('a batch without a date that is found gets a row without one', async () => {
		const t = await batchAt(null);
		expect(await t.after('', [pile('7')])).toBe('none 7');
	});

	it('devices are not counted as an amount', async () => {
		const t = await setup('serial');
		await t.book('receive', '1', { lotCodes: ['S1'] });
		const id = await t.start();
		const input = t.countInput(id, {
			rows: [{ lotId: await t.lotId('S1'), ...pile('1') }],
		});
		expect(reasonOf(await gql(t.owner, COUNT, { input }))).toBe(
			'SERIAL_COUNT'
		);
	});

	const toCheck = () =>
		prisma.stockItem.count({ where: { needsReview: true } });
	/// Without the marks a count as a sum leaves on batches.
	const unmark = () =>
		prisma.stockItem.updateMany({ data: { needsReview: false } });

	/// `twoRows` with a count of all 8 that is not closed yet.
	async function countedPile() {
		const t = await twoRows();
		const id = await t.start();
		const count = (quantity: string, more: object = {}) =>
			t.count(id, {
				rows: [{ lotId: t.lotId, ...pile(quantity) }],
				...more,
			});
		await count('8', { countedAt: at(-30) });
		const left = async () =>
			(await prisma.stockItem.findMany()).reduce(
				(sum, r) => sum + r.quantity.toNumber(),
				0
			);
		return { ...t, id, count, left, close: () => t.close(id) };
	}

	it.each([null, JAN])(
		'a pile is counted again after one of its rows was used up (%s)',
		async (date) => {
			const t = await countedPile();
			await t.useUp(date);
			await t.count('6');
			await t.close();
			expect(await t.left()).toBe(6);
		}
	);

	it('a pile that was used up and is found again', async () => {
		const t = await countedPile();
		await t.useUp(JAN);
		await t.useUp(null);
		await t.count('4');
		await t.close();
		expect(await t.stock()).toEqual(['A 4']);
	});

	it('a pile counted again after one row was used up and came in again', async () => {
		const t = await countedPile();
		await t.useUp(JAN);
		await t.count('5', { countedAt: at(0) });
		await t.book('receive', '3', { lotCode: 'A', expiresOn: JAN });
		await t.count('8');
		await t.close();
		expect(await t.stock()).toEqual(['A 3', 'A 5']);
	});

	// 5 without a date and 3 with one; set by hand after the count, before closing.
	it.each<[string, Record<string, string>, number, boolean]>([
		['10', { none: '7' }, 10, true],
		['10', { jan: '5' }, 10, true],
		['6', { none: '3' }, 6, true],
		['6', { jan: '1' }, 6, true],
		// A part of the difference, both rows, more than the difference.
		['10', { none: '6' }, 10, true],
		['10', { none: '6', jan: '4' }, 10, true],
		['6', { none: '4', jan: '2' }, 6, true],
		['10', { none: '9' }, 12, true],
		// Both were set, so nothing is left to correct.
		['12', { none: '6', jan: '4' }, 10, true],
		// The total would not be what was counted: nothing is booked.
		['10', { jan: '1' }, 6, true],
		['6', { none: '6' }, 9, true],
		['8', { none: '7' }, 10, true],
		['1', { none: '6' }, 9, true],
	])(
		'a pile of 8 counted as %s, then %o by hand',
		async (quantity, byHand, left, skipped) => {
			const t = await countedPile();
			await t.count(quantity);
			for (const [date, value] of Object.entries(byHand)) {
				const { id } = await prisma.stockItem.findFirstOrThrow({
					where: { expiresOn: date === 'jan' ? new Date(JAN) : null },
				});
				await t.book('adjust', value, { stockItemId: id });
			}
			await t.close();
			expect(await t.left()).toBe(left);
			const { lines } = await ok<{ lines: Line[] }>(t.owner, SESSION, {
				id: t.id,
			});
			expect(lines).toMatchObject([
				{
					counted: quantity,
					skipped: skipped ? 'COUNTED_LATER' : null,
				},
			]);
		}
	);

	// 5 of a batch and 3 without one, same date; set by hand before closing.
	it.each<[string, Record<string, string>, string[], boolean]>([
		['10', { L1: '7' }, ['- 3', 'L1 7'], true],
		['10', { '-': '5' }, ['- 5', 'L1 5'], true],
		['6', { L1: '3' }, ['- 3', 'L1 3'], true],
		['6', { '-': '1' }, ['- 1', 'L1 5'], true],
		// A part of the difference, and both rows.
		['10', { L1: '6' }, ['- 4', 'L1 6'], true],
		['12', { L1: '6', '-': '4' }, ['- 4', 'L1 6'], true],
		// The total would not be what was counted: nothing is booked.
		['10', { L1: '4' }, ['- 3', 'L1 4'], true],
		['6', { '-': '4' }, ['- 4', 'L1 5'], true],
		['10', { '-': '2' }, ['- 2', 'L1 5'], true],
		['8', { L1: '4' }, ['- 3', 'L1 4'], true],
	])(
		'8 counted as %s by an app without batches, then %o by hand',
		async (quantity, byHand, left, skipped) => {
			const t = await setup();
			for (const [n, lotCode] of [['5', 'L1'], ['3']] as const)
				await t.book('receive', n, { lotCode, expiresOn: JAN });
			const id = await t.start();
			await t.count(id, { rows: [{ expiresOn: JAN, quantity }] });
			for (const [code, value] of Object.entries(byHand)) {
				const row = await prisma.stockItem.findFirstOrThrow({
					where: { lot: code === '-' ? null : { code } },
				});
				await t.book('adjust', value, { stockItemId: row.id });
			}
			await t.close(id);
			expect(await t.stock()).toEqual(left);
			const { lines } = await ok<{ lines: Line[] }>(t.owner, SESSION, {
				id,
			});
			expect(lines).toMatchObject([
				{
					counted: quantity,
					skipped: skipped ? 'COUNTED_LATER' : null,
				},
			]);
		}
	);

	// 4 and 2 booked, 2 and 4 on the shelf: only one row was put right.
	it.each(['pile', 'dates'])(
		'one of two mixed up rows set by hand is reported (%s)',
		async (how) => {
			const t = await setup();
			await t.book('receive', '4', { lotCode: 'A' });
			await t.book('receive', '2', {
				lotCode: how === 'pile' ? 'A' : undefined,
				expiresOn: how === 'pile' ? JAN : null,
			});
			const id = await t.start();
			await t.count(id, {
				rows: [
					how === 'pile'
						? {
								lotId: await t.lotId('A'),
								unopenedOfLot: true,
								quantity: '6',
							}
						: { expiresOn: null, quantity: '6' },
				],
			});
			const row = await prisma.stockItem.findFirstOrThrow({
				where: { quantity: 2 },
			});
			await t.book('adjust', '4', { stockItemId: row.id });
			await t.close(id);
			const { lines } = await ok<{ lines: Line[] }>(t.owner, SESSION, {
				id,
			});
			expect(lines).toMatchObject([
				{ counted: '6', correction: '0', skipped: 'COUNTED_LATER' },
			]);
			const { _sum } = await prisma.stockItem.aggregate({
				_sum: { quantity: true },
			});
			expect(_sum.quantity?.toNumber()).toBe(8);
		}
	);

	// 5 and 3 booked. The second row is set by hand against the difference, so
	// closing books nothing, and then a phone sends what it did before.
	type Withheld = {
		counted: string;
		byHand: string;
		late: ['receive' | 'consume', string, 'first' | 'second', number];
		left: number;
		/// Left when the count was closed first, if that is another amount.
		afterClosing?: number;
		/// The row is to be checked then.
		unsure?: true;
	};
	const withheld: Record<string, Withheld> = {
		'a withdrawal': {
			counted: '6',
			byHand: '4',
			late: ['consume', '2', 'first', -40],
			left: 7,
		},
		'a receipt': {
			counted: '10',
			byHand: '2',
			late: ['receive', '2', 'first', -40],
			left: 9,
		},
		// Set to what it was: a surplus by dates has no other row to go to.
		'a receipt, the other row only confirmed,': {
			counted: '10',
			byHand: '3',
			late: ['receive', '2', 'first', -40],
			left: 10,
		},
		'a withdrawal after the count': {
			counted: '6',
			byHand: '4',
			late: ['consume', '2', 'first', -20],
			left: 7,
		},
		// Before closing it is booked like any that comes after a count by hand.
		'a withdrawal from the row that was set': {
			counted: '6',
			byHand: '4',
			late: ['consume', '1', 'second', -40],
			left: 8,
			afterClosing: 9,
		},
		'a receipt that explains more than the count found': {
			counted: '9',
			byHand: '1',
			late: ['receive', '4', 'first', -40],
			left: 9,
			afterClosing: 10,
			unsure: true,
		},
	};
	it.each(
		Object.keys(withheld).flatMap((what) =>
			['pile', 'dates'].flatMap((how) =>
				[true, false].map((first) => [what, how, first] as const)
			)
		)
	)(
		'%s arrives late and the count had booked nothing (%s, closed first: %s)',
		async (what, how, first) => {
			const { counted, byHand, late, left, afterClosing, unsure } =
				withheld[what]!;
			const t = await setup();
			const inPile = how === 'pile';
			const rows = {
				first: { lotCode: 'A', expiresOn: inPile ? JAN : null },
				second: inPile ? { lotCode: 'A' } : {},
			};
			const booked = { occurredAt: at(-59) };
			// The one without a date first: later ones get that of the batch.
			await t.book('receive', '3', { ...rows.second, ...booked });
			await t.book('receive', '5', { ...rows.first, ...booked });
			const idOf = async (quantity: number) =>
				(
					await prisma.stockItem.findFirstOrThrow({
						where: { quantity },
					})
				).id;
			const ids = { first: await idOf(5), second: await idOf(3) };
			const id = await t.start();
			await t.count(id, {
				rows: [
					inPile
						? { lotId: await t.lotId('A'), ...pile(counted) }
						: { expiresOn: null, quantity: counted },
				],
				countedAt: at(-30),
			});
			await t.book('adjust', byHand, { stockItemId: ids.second });
			if (first) await t.close(id);
			const [type, quantity, row, minutes] = late;
			await t.book(type, quantity, {
				...(type === 'receive' ? rows[row] : { stockItemId: ids[row] }),
				occurredAt: at(minutes),
			});
			if (!first) await t.close(id);
			const { _sum } = await prisma.stockItem.aggregate({
				_sum: { quantity: true },
			});
			expect(_sum.quantity?.toNumber()).toBe(
				first ? (afterClosing ?? left) : left
			);
			// Closed last, the count by dates books a difference: both rows.
			const guessed = how === 'dates' && unsure ? 2 : 0;
			expect(await toCheck()).toBe(first ? Number(!!unsure) : guessed);
		}
	);

	// The rows tie by date, so their random ids decide which one it takes.
	it.each([
		['without a date', 7, 0],
		['with a date', 9, 2],
	])(
		'a late withdrawal of the batch that takes the row %s is right or marked',
		async (first, left, marked) => {
			const t = await countedPile();
			await t.count('6', { countedAt: at(-20) });
			const dated = { expiresOn: new Date(JAN) };
			const { id } = await prisma.stockItem.findFirstOrThrow({
				where: dated,
			});
			await t.book('adjust', '4', { stockItemId: id });
			await t.close();
			for (const [where, firstOne] of [
				[dated, first === 'with a date'],
				[{ expiresOn: null }, first === 'without a date'],
			] as const)
				await prisma.stockItem.updateMany({
					where,
					data: {
						id: `${firstOne ? '0' : 'f'}0000000-0000-4000-8000-000000000000`,
					},
				});
			await t.book('consume', '2', {
				lotId: t.lotId,
				occurredAt: at(-40),
			});
			expect(await t.left()).toBe(left);
			expect(await toCheck()).toBe(marked);
		}
	);

	it('a late count by hand of a row it names marks nothing', async () => {
		const t = await setup();
		for (const [n, lotCode] of [['5'], ['3', 'A']] as const)
			await t.book('receive', n, { lotCode, expiresOn: JAN });
		const id = await t.start();
		await t.count(id, {
			rows: [{ expiresOn: JAN, quantity: '6' }],
			countedAt: at(-20),
		});
		const row = await prisma.stockItem.findFirstOrThrow({
			where: { lotId: null },
		});
		await t.book('adjust', '4', { stockItemId: row.id });
		await t.close(id);
		await prisma.stockItem.updateMany({ data: { needsReview: false } });
		await t.book('adjust', '2', { expiresOn: JAN, occurredAt: at(-40) });
		expect(await toCheck()).toBe(0);
	});

	it('a line that is only reported counts as a difference in the report too', async () => {
		const t = await countedPile();
		await t.count('8', { countedAt: at(-20) });
		const { id: stockItemId } = await prisma.stockItem.findFirstOrThrow({
			where: { expiresOn: null },
		});
		await t.book('adjust', '7', { stockItemId });
		await t.close();
		const { id, differences } =
			await prisma.countSession.findFirstOrThrow();
		expect(differences).toBe(0);
		const text = await protocolText(t.owner, id, 'de');
		expect(text).toContain('Differenzen: 1, nicht gebucht: 1');
	});

	it.each([false, true])(
		'a late withdrawal sent twice, the count closed by an earlier version: %s',
		async (old) => {
			const t = await countedPile();
			await t.count('6', { countedAt: at(-20) });
			const { id } = await prisma.stockItem.findFirstOrThrow({
				where: { expiresOn: new Date(JAN) },
			});
			await t.book('adjust', '4', { stockItemId: id });
			await t.close();
			const line = await prisma.countLine.findFirstOrThrow();
			const rows = line.rows as { withheld?: true }[];
			expect(rows.map((r) => r.withheld)).toEqual([true, true]);
			// It stored the rows without this.
			if (old) {
				for (const r of rows) delete r.withheld;
				await prisma.countLine.updateMany({ data: { rows } });
			}
			const none = await prisma.stockItem.findFirstOrThrow({
				where: { expiresOn: null },
			});
			const input = t.booking('consume', '2', {
				stockItemId: none.id,
				occurredAt: at(-40),
			});
			for (let i = 0; i < 2; i++) await ok(t.owner, BOOK, { input });
			expect(await t.left()).toBe(old ? 9 : 7);
		}
	);

	// A came back before the count, but its return arrives after closing. The
	// count did not know it, and somebody set B to 0 by hand after it.
	it.each<[string, object, string | null, string[], number]>([
		// A, B and C lay there: found one more than expected.
		[
			'by dates',
			{ rows: [{ expiresOn: null, quantity: '3' }] },
			'COUNTED_LATER',
			['A 1', 'C 1'],
			0,
		],
		// The surplus was booked: C stays to be checked.
		['a sum', { quantity: '3' }, null, ['A 1', 'C 1'], 1],
		// A and C, B was gone: the count found nothing wrong.
		['a sum', { quantity: '2' }, null, ['A 1', 'C 1'], 1],
		// Only A: B and C were gone, and only B was set.
		['a sum', { quantity: '1' }, 'COUNTED_LATER', ['A 1', 'C 1'], 1],
		[
			'by dates',
			{ rows: [{ expiresOn: null, quantity: '1' }] },
			'COUNTED_LATER',
			['A 1', 'C 1'],
			1,
		],
	])(
		'a late return is never nowhere without a mark (%s, %j)',
		async (_, counted, skipped, stock, marked) => {
			const t = await setup('serial');
			await prisma.space.updateMany({
				data: { modules: ['inventory', 'serials', 'assignments'] },
			});
			await t.book('receive', '3', {
				lotCodes: ['A', 'B', 'C'],
				occurredAt: at(-59),
			});
			const { spaceId, shelf: locationId } = t;
			const assignmentId = uuidv7();
			await ok(
				t.owner,
				'mutation ($input: IssueDeviceInput!) { issueDevice(input: $input) { id } }',
				{
					input: {
						id: assignmentId,
						spaceId,
						lotId: await t.lotId('A'),
						personName: 'Sophie Lange',
						occurredAt: at(-50),
					},
				}
			);
			const id = await t.start();
			await t.count(id, { ...counted, countedAt: at(-30) });
			const b = await prisma.stockItem.findFirstOrThrow({
				where: { lot: { code: 'B' } },
			});
			await t.book('empty', undefined, { stockItemId: b.id });
			await t.close(id);
			const { lines } = await ok<{ lines: Line[] }>(t.owner, SESSION, {
				id,
			});
			expect(lines).toMatchObject([{ skipped }]);
			const input = {
				movementId: uuidv7(),
				spaceId,
				assignmentId,
				locationId,
				occurredAt: at(-40),
			};
			for (let i = 0; i < 2; i++)
				await ok(
					t.owner,
					'mutation ($input: ReturnDeviceInput!) { returnDevice(input: $input) { returnedAt } }',
					{ input }
				);
			expect(await t.stock()).toEqual(stock);
			expect(await toCheck()).toBe(marked);
		}
	);

	it('late bookings that explain a row set by hand mark the other one', async () => {
		// On the shelf: 2 of the 3 undated and 8 dated, 3 of these came
		// in offline.
		const t = await setup();
		const booked = { occurredAt: at(-59), lotCode: 'A' };
		await t.book('receive', '3', booked);
		await t.book('receive', '5', { ...booked, expiresOn: JAN });
		const id = await t.start();
		await t.count(id, {
			rows: [{ lotId: await t.lotId('A'), ...pile('10') }],
			countedAt: at(-30),
		});
		const { id: stockItemId } = await prisma.stockItem.findFirstOrThrow({
			where: { expiresOn: new Date(JAN) },
		});
		await t.book('adjust', '8', { stockItemId });
		await t.close(id);
		const late = { lotCode: 'A', expiresOn: JAN, occurredAt: at(-40) };
		await t.book('receive', '2', late);
		await t.book('receive', '1', late);
		// In time the count would have found one of the undated missing.
		expect(await t.stock()).toEqual(['A 3', 'A 8']);
		expect(
			await prisma.stockItem.findMany({
				where: { needsReview: true },
				select: { expiresOn: true },
			})
		).toEqual([{ expiresOn: null }]);
	});

	it('a withdrawal an earlier count had booked is still taken back', async () => {
		const t = await twoRows();
		const rows = [{ lotId: t.lotId, ...pile('6') }];
		const earlier = await t.start();
		await t.count(earlier, { rows, countedAt: at(-30) });
		await t.close(earlier);
		const idOf = async (expiresOn: Date | null) =>
			(await prisma.stockItem.findFirstOrThrow({ where: { expiresOn } }))
				.id;
		const id = await t.start();
		await t.count(id, { rows });
		await t.book('adjust', '4', { stockItemId: await idOf(new Date(JAN)) });
		await t.close(id);
		expect(await t.stock()).toEqual(['A 3', 'A 4']);
		await t.book('consume', '2', {
			stockItemId: await idOf(null),
			occurredAt: at(-40),
		});
		expect(await t.stock()).toEqual(['A 3', 'A 4']);
	});

	it('rows of an untracked product set by hand later say nothing new', async () => {
		const t = await setup();
		const productId = await t.product('Salz', { tracking: 'none' });
		await t.book('receive', '4', { productId });
		const id = await t.start();
		await t.count(id, {
			productId,
			rows: [{ expiresOn: null, quantity: '4' }],
		});
		const row = await prisma.stockItem.findFirstOrThrow();
		await t.book('adjust', '6', { productId, stockItemId: row.id });
		const { lines } = await ok<{ lines: Line[] }>(t.owner, SESSION, { id });
		expect(lines).toMatchObject([{ correction: '0', skipped: null }]);
	});

	it('a pile set by hand and then short of goods is not booked in part', async () => {
		const t = await countedPile();
		// 5 undated, 3 dated: counted 4, one row set as the shelf shows.
		await t.count('4');
		const jan = await prisma.stockItem.findFirstOrThrow({
			where: { expiresOn: new Date(JAN) },
		});
		await t.book('adjust', '2', { stockItemId: jan.id });
		const none = await prisma.stockItem.findFirstOrThrow({
			where: { expiresOn: null },
		});
		await t.book('consume', '4', { stockItemId: none.id });
		await t.close();
		// 1 is left of the undated ones, 3 would have to go.
		expect(await t.left()).toBe(3);
		const { lines } = await ok<{ lines: Line[] }>(t.owner, SESSION, {
			id: t.id,
		});
		expect(lines).toMatchObject([
			{ correction: '0', skipped: 'COUNTED_LATER' },
		]);
	});

	it('bookings made after the count of a pile still count', async () => {
		const t = await countedPile();
		await t.book('consume', '4', { lotId: t.lotId });
		await t.book('receive', '1', { lotCode: 'A', expiresOn: JAN });
		await t.close();
		expect(await t.left()).toBe(5);
	});

	it.each([true, false])(
		'late bookings of a counted pile change nothing (closed first: %s)',
		async (first) => {
			for (const [type, quantity, input] of [
				['receive', '2', { lotCode: 'A' }],
				['receive', '2', { lotCode: 'A', expiresOn: JAN }],
				['consume', '6', {}],
			] as const) {
				await resetDb();
				const t = await countedPile();
				if (first) await t.close();
				await t.book(type, quantity, {
					...(type === 'consume' && { lotId: t.lotId }),
					...input,
					occurredAt: at(-40),
				});
				if (!first) await t.close();
				expect(await t.left(), type).toBe(8);
				expect(await toCheck()).toBe(0);
			}
		}
	);

	it.each([true, false])(
		'a late receipt into a row the pile did not have yet (closed first: %s)',
		async (first) => {
			const t = await setup();
			await t.book('receive', '5', { lotCode: 'A', occurredAt: at(-59) });
			const id = await t.start();
			await t.count(id, {
				rows: [{ lotId: await t.lotId('A'), ...pile('8') }],
				countedAt: at(-30),
			});
			if (first) await t.close(id);
			await t.book('receive', '3', {
				lotCode: 'A',
				expiresOn: JAN,
				occurredAt: at(-40),
			});
			if (!first) await t.close(id);
			const amounts = (await t.stock()).map((r) => Number(r.slice(2)));
			expect(amounts.reduce((a, b) => a + b, 0)).toBe(8);
			expect(await toCheck()).toBe(0);
		}
	);

	it('a pile stays counted when its product is merged', async () => {
		const t = await setup();
		const drop = await t.product('Wildlachs');
		const ofDrop = { productId: drop, lotCode: 'l1' };
		await t.book('receive', '4', { lotCode: 'L1', expiresOn: JAN });
		await t.book('receive', '3', { ...ofDrop, occurredAt: at(-59) });
		const old = await t.lotId('l1', drop);
		const id = await t.start();
		await t.count(id, {
			productId: drop,
			rows: [{ lotId: old, ...pile('2') }],
			countedAt: at(-30),
		});
		await t.close(id);
		await ok(t.owner, MERGE, {
			spaceId: t.spaceId,
			keepId: t.salmon,
			dropId: drop,
		});
		expect(await t.stock()).toEqual(['L1 2', 'L1 4']);
		await t.book('receive', '1', { ...ofDrop, occurredAt: at(-40) });
		await t.book('consume', '1', {
			productId: drop,
			lotId: old,
			occurredAt: at(-40),
		});
		expect(await t.stock()).toEqual(['L1 2', 'L1 4']);
	});

	it('what was only reported stays to be checked, and the report says so', async () => {
		const t = await twoRows();
		await t.book('receive', '2', { lotCode: 'B', occurredAt: at(-59) });
		const { id: B } = await prisma.lot.findFirstOrThrow({
			where: { code: 'B' },
		});
		const id = await t.start();
		await t.count(id, {
			rows: [
				{ lotId: t.lotId, ...pile('6') },
				{ lotId: B, ...pile('1') },
			],
			countedAt: at(-30),
		});
		const { id: stockItemId } = await prisma.stockItem.findFirstOrThrow({
			where: { expiresOn: new Date(JAN) },
		});
		await t.book('adjust', '4', { stockItemId });
		await prisma.stockItem.updateMany({ data: { needsReview: true } });
		const session = () =>
			ok<{ differences: number; lines: Line[] }>(t.owner, SESSION, {
				id,
			});
		const reported = {
			differences: 1,
			lines: [{ withheld: true, correction: '-1' }],
		};
		expect(await session()).toMatchObject(reported);
		await t.close(id);
		expect(await session()).toMatchObject(reported);
		expect(await t.stock()).toEqual(['A 4', 'A 5', 'B 1']);
		const marked = await prisma.stockItem.findMany({
			where: { needsReview: true },
			include: { lot: true },
		});
		expect(marked.map((r) => r.lot!.code)).toEqual(['A', 'A']);
		for (const [locale, texts] of [
			['de', ['nicht gebucht: 1', 'nicht alles gebucht', 'neu zählen']],
			['en', ['not booked: 1', 'not all of it booked', 'count again']],
		] as const) {
			const text = await protocolText(t.owner, id, locale);
			for (const part of texts) expect(text).toContain(part);
		}
	});

	it('a batch below zero comes up to 0 although the rest was set by hand', async () => {
		const t = await setup();
		await t.book('receive', '1', { expiresOn: JAN });
		await t.book('receive', '3', { lotCode: 'A', expiresOn: JAN });
		await t.book('receive', '1', { lotCode: 'B', expiresOn: JAN });
		await prisma.stockItem.updateMany({
			where: { lot: { code: 'B' } },
			data: { quantity: -3 },
		});
		const id = await t.start();
		await t.count(id, { rows: [{ expiresOn: JAN, quantity: '11' }] });
		const { id: stockItemId } = await prisma.stockItem.findFirstOrThrow({
			where: { lotId: null },
		});
		await t.book('adjust', '5', { stockItemId });
		await t.close(id);
		expect(await t.stock()).toEqual(['- 5', 'A 3']);
	});

	it('what a count only reported is still known after a merge', async () => {
		const t = await setup();
		const drop = await t.product('Wildlachs');
		const ofDrop = { productId: drop, lotCode: 'L1' };
		await t.book('receive', '1', { lotCode: 'L1' });
		await t.book('receive', '5', { ...ofDrop, occurredAt: at(-59) });
		await t.book('receive', '3', {
			...ofDrop,
			expiresOn: JAN,
			occurredAt: at(-59),
		});
		const old = await t.lotId('L1', drop);
		const rowOf = async (quantity: number) =>
			(
				await prisma.stockItem.findFirstOrThrow({
					where: { productId: drop, quantity },
				})
			).id;
		const [undated, dated] = [await rowOf(5), await rowOf(3)];
		const id = await t.start();
		await t.count(id, {
			productId: drop,
			rows: [{ lotId: old, ...pile('6') }],
			countedAt: at(-30),
		});
		await t.book('adjust', '4', { productId: drop, stockItemId: dated });
		await t.close(id);
		await ok(t.owner, MERGE, {
			spaceId: t.spaceId,
			keepId: t.salmon,
			dropId: drop,
		});
		await t.book('consume', '2', {
			productId: drop,
			stockItemId: undated,
			occurredAt: at(-40),
		});
		const { _sum } = await prisma.stockItem.aggregate({
			_sum: { quantity: true },
		});
		expect(_sum.quantity?.toNumber()).toBe(8);
	});

	it('a retry of a pile counts once, and is no count of a row', async () => {
		const t = await countedPile();
		const input = t.countInput(t.id, {
			rows: [{ lotId: t.lotId, ...pile('7') }],
		});
		await ok(t.owner, COUNT, { input });
		await ok(t.owner, COUNT, { input });
		expect(await prisma.countEntry.count()).toBe(2);
		expect(
			reasonOf(
				await gql(t.owner, COUNT, {
					input: { ...input, rows: [t.row(null, '7')] },
				})
			)
		).toBe('VALIDATION');
	});

	it('a row used up between two counts can be counted again', async () => {
		const t = await twoRows();
		const id = await t.start();
		await t.count(id, {
			rows: [t.row(JAN, '3'), t.row(null, '5')],
			countedAt: at(-30),
		});
		await t.useUp(JAN);
		await t.count(id, { rows: [t.row(JAN, '0'), t.row(null, '5')] });
		await t.close(id);
		expect(await t.stock()).toEqual(['A 5']);
	});

	it('the date on the pack does not say which row it is', async () => {
		const t = await twoRows();
		const id = await t.start();
		for (const dates of [{ expiresOn: JAN }, {}])
			expect(
				reasonOf(
					await gql(t.owner, COUNT, {
						input: t.countInput(id, {
							rows: [{ lotId: t.lotId, ...dates, quantity: '8' }],
						}),
					})
				)
			).toBe('LOT_ROWS');
		await t.count(id, { rows: [t.row(JAN, '3'), t.row(null, '5')] });
		await t.close(id);
		expect(await t.stock()).toEqual(['A 3', 'A 5']);
	});

	it('a row that was used up after the count still lies there', async () => {
		const t = await twoRows();
		await t.useUp(null);
		await t.useUp(JAN);
		const id = await t.start();
		const res = await gql(t.owner, COUNT, {
			input: t.countInput(id, {
				rows: [{ lotId: t.lotId, quantity: '8' }],
				countedAt: at(-30),
			}),
		});
		expect(reasonOf(res)).toBe('LOT_ROWS');
	});

	/// A phone books something, then the place is counted, then the phone syncs.
	/// `before`: date, amount and place of what was there before both.
	describe.each([
		['closed before', true],
		['open', false],
	])('a late booking and a row the count made (count %s)', (_, first) => {
		const DAY = '2026-12-29';
		async function run(
			rows: object[],
			late: (t: Awaited<ReturnType<typeof setup>>) => Promise<unknown>,
			before: [string | null, string, 'shelf' | 'other'][]
		) {
			const t = await setup();
			for (const [expiresOn, quantity, place] of before)
				await t.book('receive', quantity, {
					lotCode: 'A',
					expiresOn: expiresOn ?? undefined,
					locationId: t[place],
					occurredAt: at(-59),
				});
			const lotId = await t.lotId('A');
			const id = await t.start();
			const marks = async () =>
				(
					await prisma.stockItem.findMany({
						where: { locationId: t.shelf, quantity: { not: 0 } },
					})
				)
					.map(
						(r) =>
							`${r.quantity.toString()}${r.needsReview ? ' !' : ''}`
					)
					.sort();
			await t.count(id, {
				rows: rows.map((r) => ({ lotId, ...r })),
				countedAt: at(-30),
			});
			if (first) await t.close(id);
			await late(t);
			const open = await marks();
			if (!first) await t.close(id);
			return { ...t, open, marks };
		}
		const row = (expiresOn: string | null) =>
			prisma.stockItem.findFirstOrThrow({
				where: {
					expiresOn: expiresOn && new Date(expiresOn),
					openedOn: null,
				},
			});
		const dated = (t: Awaited<ReturnType<typeof setup>>) =>
			t.book('receive', '5', {
				lotCode: 'A',
				expiresOn: JAN,
				occurredAt: at(-40),
			});
		const opened = async (t: Awaited<ReturnType<typeof setup>>) =>
			t.book('open', '1', {
				stockItemId: (await row(JAN)).id,
				openedOn: DAY,
				expiresOn: '2026-12-31',
				occurredAt: at(-40),
			});

		it('a receipt that brings the date', async () => {
			const t = await run([{ quantity: '4' }], dated, [
				[null, '1', 'other'],
			]);
			expect(t.open).toEqual(first ? ['4 !', '5 !'] : ['5 !']);
			expect(await t.marks()).toEqual(['4 !', '5 !']);
			// Counted by hand: clear as usual.
			await t.book('adjust', '4', { stockItemId: (await row(JAN)).id });
			expect(await t.marks()).toEqual(['4', '4 !']);
		});

		it('a move of the undated row', async () => {
			const t = await run(
				[{ quantity: '4' }],
				async (t) =>
					t.book('move', '5', {
						stockItemId: (await row(null)).id,
						locationId: t.other,
						toLocationId: t.shelf,
						occurredAt: at(-40),
					}),
				[
					[null, '5', 'other'],
					[JAN, '1', 'other'],
				]
			);
			expect(t.open).toEqual(first ? ['4 !', '5 !'] : ['5 !']);
			expect(await t.marks()).toEqual(['4 !', '5 !']);
		});

		it('a pack opened with a date of its own', async () => {
			const t = await run(
				[
					{ expiresOn: JAN, openedOn: null, quantity: '4' },
					{ expiresOn: null, openedOn: DAY, quantity: '1' },
				],
				opened,
				[[JAN, '5', 'shelf']]
			);
			expect(t.open).toEqual(
				first ? ['1 !', '1 !', '4 !'] : ['1 !', '4 !']
			);
			expect(await t.marks()).toEqual(['1 !', '1 !', '4 !']);
		});

		it.each([
			['batch', '5'],
			['serial', '1'],
		])(
			'a new %s that was counted without a number',
			async (tracking, n) => {
				const t = await setup(tracking);
				// The count does not touch it: never marked.
				await t.book('receive', '2', { occurredAt: at(-59) });
				await prisma.stockItem.updateMany({
					data: { needsReview: false },
				});
				const id = await t.start();
				await t.count(id, {
					rows: [{ expiresOn: JAN, lotId: null, quantity: n }],
					countedAt: at(-30),
				});
				if (first) await t.close(id);
				await t.book('receive', n, {
					lotCode: 'A',
					expiresOn: JAN,
					occurredAt: at(-40),
				});
				const marks = async () =>
					(
						await prisma.stockItem.findMany({
							where: {
								quantity: { not: 0 },
								needsReview: true,
							},
							include: { lot: true },
						})
					)
						.map((r) => r.lot?.code ?? '-')
						.sort();
				expect(await marks()).toEqual(first ? ['-', 'A'] : ['A']);
				if (!first) await t.close(id);
				expect(await t.stock()).toEqual(
					['- 2', `- ${n}`, `A ${n}`].sort()
				);
				expect(await marks()).toEqual(['-', 'A']);
			}
		);

		it('a new batch beside goods without a number that were as expected', async () => {
			const t = await setup();
			await t.book('receive', '3', {
				expiresOn: JAN,
				occurredAt: at(-59),
			});
			await prisma.stockItem.updateMany({ data: { needsReview: false } });
			const id = await t.start();
			await t.count(id, {
				rows: [{ expiresOn: JAN, lotId: null, quantity: '3' }],
				countedAt: at(-30),
			});
			if (first) await t.close(id);
			await t.book('receive', '5', {
				lotCode: 'A',
				expiresOn: JAN,
				occurredAt: at(-40),
			});
			if (!first) await t.close(id);
			expect(await t.stock()).toEqual(['- 3', 'A 5']);
			expect(
				await prisma.stockItem.count({ where: { needsReview: true } })
			).toBe(0);
		});

		it('is not marked where nothing is there twice', async () => {
			// Opened, and only the unopened counted: 4 and 1 are right.
			const t = await run(
				[{ expiresOn: JAN, openedOn: null, quantity: '4' }],
				opened,
				[[JAN, '5', 'shelf']]
			);
			expect(await t.marks()).toEqual(['1', '4']);
			// Another batch, or the row that was counted.
			await prisma.stockItem.deleteMany();
			await prisma.movement.deleteMany();
			await prisma.countSession.deleteMany();
			await t.book('receive', '1', {
				lotCode: 'A',
				locationId: t.other,
				occurredAt: at(-59),
			});
			const id = await t.start();
			await t.count(id, {
				rows: [{ lotId: await t.lotId('A'), quantity: '4' }],
				countedAt: at(-30),
			});
			if (first) await t.close(id);
			for (const lotCode of ['A', 'B'])
				await t.book('receive', '5', {
					lotCode,
					occurredAt: at(-40),
				});
			if (!first) await t.close(id);
			expect(await t.stock()).toEqual(['A 4', 'B 5']);
			expect(await t.marks()).toEqual(['4', '5']);
		});
	});

	it('goods that are gone, or counted since, are not there twice', async () => {
		const t = await setup();
		for (const expiresOn of [undefined, JAN])
			await t.book('receive', '1', {
				lotCode: 'A',
				expiresOn,
				occurredAt: at(-59),
			});
		const lotId = await t.lotId('A');
		const count = async (
			expiresOn: string | null,
			quantity: string,
			minutes: number
		) => {
			const id = await t.start();
			await t.count(id, {
				rows: [{ lotId, expiresOn, openedOn: null, quantity }],
				countedAt: at(minutes),
			});
			await t.close(id);
		};
		const late = (minutes: number) =>
			t.book('receive', '2', {
				lotCode: 'A',
				expiresOn: JAN,
				occurredAt: at(minutes),
			});
		const marked = () =>
			prisma.stockItem.count({ where: { needsReview: true } });
		await count(null, '3', -30);
		await count(JAN, '1', -20);
		// The second count saw them.
		await late(-40);
		expect(await t.stock()).toEqual(['A 1', 'A 3']);
		expect(await marked()).toBe(0);
		// The row the count added to is used up.
		await count(null, '5', -10);
		const row = await prisma.stockItem.findFirstOrThrow({
			where: { expiresOn: null },
		});
		await t.book('empty', undefined, { stockItemId: row.id });
		await late(-15);
		expect(await t.stock()).toEqual(['A 3']);
		expect(await marked()).toBe(0);
	});

	it('a row that was counted too is not marked by a late booking', async () => {
		const t = await setup();
		for (const expiresOn of [undefined, JAN])
			await t.book('receive', '1', {
				lotCode: 'A',
				expiresOn,
				occurredAt: at(-59),
			});
		const lotId = await t.lotId('A');
		const id = await t.start();
		await t.count(id, {
			rows: [
				{ lotId, expiresOn: null, openedOn: null, quantity: '3' },
				{ lotId, expiresOn: JAN, openedOn: null, quantity: '4' },
			],
			countedAt: at(-30),
		});
		await t.book('receive', '3', {
			lotCode: 'A',
			expiresOn: JAN,
			occurredAt: at(-40),
		});
		const marked = () =>
			prisma.stockItem.count({ where: { needsReview: true } });
		expect(await marked()).toBe(0);
		await t.close(id);
		expect(await t.stock()).toEqual(['A 3', 'A 4']);
		expect(await marked()).toBe(0);
	});

	it('counting both rows again before closing leaves no mark', async () => {
		const t = await setup();
		await t.book('receive', '1', {
			lotCode: 'A',
			locationId: t.other,
			occurredAt: at(-59),
		});
		const lotId = await t.lotId('A');
		const id = await t.start();
		await t.count(id, {
			rows: [{ lotId, quantity: '5' }],
			countedAt: at(-30),
		});
		await t.book('receive', '5', {
			lotCode: 'A',
			expiresOn: JAN,
			occurredAt: at(-40),
		});
		await t.count(id, {
			rows: [{ lotId, expiresOn: JAN, openedOn: null, quantity: '5' }],
		});
		await t.close(id);
		expect(await t.stock()).toEqual(['A 5']);
		expect(
			await prisma.stockItem.count({ where: { needsReview: true } })
		).toBe(0);
	});

	it('an empty row is not where goods are found', async () => {
		const t = await setup();
		await t.book('receive', '5', { lotCode: 'A', occurredAt: at(-59) });
		await t.book('empty', undefined, { occurredAt: at(-58) });
		await t.book('receive', '5', {
			lotCode: 'A',
			expiresOn: JAN,
			occurredAt: at(-57),
		});
		const id = await t.start();
		const input = t.countInput(id, {
			rows: [
				{
					lotId: await t.lotId('A'),
					expiresOn: null,
					openedOn: null,
					quantity: '5',
				},
			],
		});
		expect(reasonOf(await gql(t.owner, COUNT, { input }))).toBe('LOT_ROWS');
	});

	it('a late count by hand of one row keeps the mark of another', async () => {
		const t = await setup();
		await t.book('receive', '5', { expiresOn: JAN, occurredAt: at(-59) });
		await t.book('receive', '5', {
			lotCode: 'L1',
			expiresOn: FEB,
			occurredAt: at(-59),
		});
		const id = await t.start();
		await t.count(id, { quantity: '7', countedAt: at(-30) });
		await t.close(id);
		await prisma.stockItem.updateMany({
			where: { lotId: null },
			data: { needsReview: true },
		});
		await t.book('adjust', '2', {
			lotId: await t.lotId('L1'),
			occurredAt: at(-40),
		});
		expect(await t.stock()).toEqual(['- 5', 'L1 2']);
		expect(
			(
				await prisma.stockItem.findMany({
					where: { needsReview: true },
				})
			).map((r) => r.lotId)
		).toEqual([null]);
		// The row that was counted itself loses it.
		const loose = await prisma.stockItem.findFirstOrThrow({
			where: { lotId: null },
		});
		await t.book('adjust', '4', {
			stockItemId: loose.id,
			occurredAt: at(-39),
		});
		expect(
			await prisma.stockItem.count({ where: { needsReview: true } })
		).toBe(0);
	});

	it.each([true, false])(
		'a late booking leaves review marks alone (%s)',
		async (marked) => {
			const t = await setup();
			await t.book('receive', '5', {
				expiresOn: JAN,
				occurredAt: at(-59),
			});
			await t.book('receive', '5', {
				lotCode: 'L1',
				expiresOn: FEB,
				occurredAt: at(-59),
			});
			const id = await t.start();
			await t.count(id, { quantity: '7', countedAt: at(-30) });
			await t.close(id);
			await unmark();
			const marks = async () =>
				(
					await prisma.stockItem.findMany({
						where: { needsReview: true },
					})
				).map((r) => r.quantity.toString());
			const mark = (quantity: string) => (marked ? [quantity] : []);
			await t.book('receive', '1', { expiresOn: JAN });
			if (!marked)
				await prisma.stockItem.updateMany({
					data: { needsReview: false },
				});
			await t.book('consume', '3', {
				lotId: await t.lotId('L1'),
				occurredAt: at(-40),
			});
			expect(await t.stock()).toEqual(['- 6', 'L1 2']);
			expect(await marks()).toEqual(mark('6'));
			// Here the booking itself makes the row negative for a moment.
			await t.book('consume', '7', {
				expiresOn: JAN,
				occurredAt: at(-40),
			});
			expect(await t.stock()).toEqual(['- 6', 'L1 2']);
			expect(await marks()).toEqual(mark('6'));
		}
	);

	it('a named device that was withdrawn before stays out', async () => {
		const t = await setup('serial');
		await t.book('receive', '1', { occurredAt: at(-59) });
		await t.book('receive', '1', { lotCode: 'S1', occurredAt: at(-59) });
		const lotId = await t.lotId('S1');
		const id = await t.start();
		await t.count(id, { quantity: '1', countedAt: at(-30) });
		await t.close(id);
		expect(await t.stock()).toEqual(['S1 1']);
		await t.book('consume', '1', { lotId, occurredAt: at(-40) });
		expect(await t.stock()).toEqual(['- 1']);
		await t.book('receive', '1', { lotCode: 'S1' });
		expect(await t.stock()).toEqual(['- 1', 'S1 1']);
	});

	it('another device the count took comes back for it, but not twice', async () => {
		const t = await setup('serial');
		await t.book('receive', '2', {
			lotCodes: ['S1', 'S2'],
			occurredAt: at(-59),
		});
		const id = await t.start();
		await t.count(id, { quantity: '1', countedAt: at(-30) });
		await t.close(id);
		const [left] = await t.stock();
		const [out, taken] = left === 'S1 1' ? ['S1', 'S2'] : ['S2', 'S1'];
		await t.book('receive', '1', { lotCode: taken, locationId: t.other });
		await t.book('consume', '1', {
			lotId: await t.lotId(out),
			occurredAt: at(-40),
		});
		expect(await t.stock()).toEqual(['- 1']);
		expect(await t.stock(t.other)).toEqual([`${taken} 1`]);
	});

	it.each([
		['a sum', { quantity: '7' }],
		['an older app', { rows: [{ expiresOn: JAN, quantity: '7' }] }],
	])('a batch withdrawn before stays out (%s)', async (_, counted) => {
		const t = await setup();
		for (const lotCode of ['L1', 'L2'])
			await t.book('receive', '5', {
				lotCode,
				expiresOn: JAN,
				occurredAt: at(-59),
			});
		const id = await t.start();
		await t.count(id, { ...counted, countedAt: at(-30) });
		await t.close(id);
		const short = (await t.stock()).find((r) => r.endsWith(' 2'))!;
		const full = short === 'L1 2' ? 'L2' : 'L1';
		await t.book('consume', '3', {
			lotId: await t.lotId(full),
			occurredAt: at(-40),
		});
		expect(await t.stock()).toEqual(
			[`${full} 2`, short.replace(' 2', ' 5')].sort()
		);
	});

	describe.each([
		['batch', '5', '7', '3', '2'],
		['serial', '1', '1', '1', '0'],
	])(
		'%s: what was corrected after a count',
		(tracking, all, sum, gone, left) => {
			const FULL = `- ${all}`;
			const LEFT = left === '0' ? [] : [`L1 ${left}`];
			/// Without a lot and L1, `all` of each; some of L1 is withdrawn on a phone
			/// that is offline, then the place is counted as a sum.
			async function counted() {
				const t = await setup(tracking);
				await t.book('receive', all, {
					expiresOn: JAN,
					occurredAt: at(-59),
				});
				await t.book('receive', all, {
					lotCode: 'L1',
					expiresOn: FEB,
					occurredAt: at(-59),
				});
				const lotId = await t.lotId('L1');
				const id = await t.start();
				await t.count(id, { quantity: sum, countedAt: at(-30) });
				await t.close(id);
				await unmark();
				const rows = await prisma.stockItem.findMany();
				const rowOf = (lot: string | null) =>
					rows.find((r) => r.lotId === lot)!.id;
				const set = (lot: string | null, quantity: string) =>
					t.book('adjust', quantity, { stockItemId: rowOf(lot) });
				const recount = async (counts: object[]) => {
					const next = await t.start();
					await t.count(next, { rows: counts });
					await t.close(next);
				};
				const sync = () =>
					t.book('consume', gone, { lotId, occurredAt: at(-40) });
				const marked = async () =>
					(
						await prisma.stockItem.findMany({
							where: { needsReview: true },
						})
					).map((r) => r.lotId);
				return { ...t, lotId, set, recount, sync, marked };
			}
			const loose = { expiresOn: JAN, lotId: null, quantity: all };

			it('by hand, one row', async () => {
				const t = await counted();
				await t.set(null, all);
				await t.sync();
				expect(await t.stock()).toEqual([FULL, ...LEFT]);
				expect(await t.marked()).toEqual(LEFT.map(() => t.lotId));
			});

			it('by hand, both rows', async () => {
				const t = await counted();
				await t.set(null, all);
				await t.set(t.lotId, left);
				await t.sync();
				expect(await t.stock()).toEqual([FULL, ...LEFT]);
				expect(await t.marked()).toEqual([]);
			});

			it('by a later count, one row', async () => {
				const t = await counted();
				await t.recount([loose]);
				await t.sync();
				expect(await t.stock()).toEqual([FULL, ...LEFT]);
				expect(await t.marked()).toEqual(LEFT.map(() => t.lotId));
			});

			it('by a later count, both rows', async () => {
				const t = await counted();
				await t.recount([
					loose,
					{
						expiresOn: FEB,
						openedOn: null,
						lotId: t.lotId,
						quantity: left,
					},
				]);
				await t.sync();
				expect(await t.stock()).toEqual([FULL, ...LEFT]);
				expect(await t.marked()).toEqual([]);
			});
		}
	);

	it('a batch corrected before the count was closed stays', async () => {
		const t = await setup();
		await t.book('receive', '5', { lotCode: 'L1', occurredAt: at(-59) });
		const lotId = await t.lotId('L1');
		const id = await t.start();
		await t.count(id, { quantity: '2', countedAt: at(-30) });
		await t.book('adjust', '2', { lotId });
		await t.close(id);
		await t.book('consume', '3', { lotId, occurredAt: at(-40) });
		expect(await t.stock()).toEqual(['L1 2']);
	});

	it.each(['by hand', 'by a later count'])(
		'a late receipt leaves what was corrected %s',
		async (how) => {
			const t = await setup();
			await t.book('receive', '4', {
				lotCode: 'L1',
				occurredAt: at(-59),
			});
			await t.book('receive', '1', {
				lotCode: 'L2',
				occurredAt: at(-59),
				locationId: t.other,
			});
			const set = async (lotId: string | null, quantity: string) => {
				if (how === 'by hand') {
					const row = await prisma.stockItem.findFirst({
						where: { lotId, locationId: t.shelf },
					});
					await t.book('adjust', quantity, {
						...(row ? { stockItemId: row.id } : { lotId }),
					});
				} else {
					const next = await t.start();
					await t.count(next, {
						rows: [
							{
								expiresOn: null,
								openedOn: null,
								lotId,
								quantity,
							},
						],
					});
					await t.close(next);
				}
			};
			const late = () =>
				t.book('receive', '5', { lotCode: 'L2', occurredAt: at(-40) });
			const id = await t.start();
			await t.count(id, { quantity: '9', countedAt: at(-30) });
			await t.close(id);
			await unmark();
			expect(await t.stock()).toEqual(['- 5', 'L1 4']);
			// Somebody saw 6 without a number: they stay, L2 is to be checked.
			await set(null, '6');
			await late();
			expect(await t.stock()).toEqual(['- 6', 'L1 4', 'L2 5']);
			expect(
				(
					await prisma.stockItem.findMany({
						where: { needsReview: true },
					})
				).map((r) => r.quantity.toString())
			).toEqual(['5']);
			// L2 itself was corrected: nothing changes.
			await set(await t.lotId('L2'), '7');
			await late();
			expect(await t.stock()).toEqual(['- 6', 'L1 4', 'L2 7']);
		}
	);

	it('a batch the count had taken itself is not taken twice', async () => {
		const t = await setup();
		await t.book('receive', '5', {
			lotCode: 'L1',
			expiresOn: JAN,
			occurredAt: at(-59),
		});
		await t.book('receive', '2', { occurredAt: at(-59) });
		const id = await t.start();
		await t.count(id, { quantity: '1', countedAt: at(-30) });
		await t.close(id);
		await t.book('consume', '3', {
			lotId: await t.lotId('L1'),
			occurredAt: at(-40),
		});
		expect(await t.stock()).toEqual(['- 1']);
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
			rows: [
				{ expiresOn: null, openedOn: null, lotId: L1, quantity: '3' },
			],
			countedAt: at(-30),
		});
		await t.close(id);
		for (const lotId of [L1, L2])
			await t.book('consume', '1', { lotId, occurredAt: at(-40) });
		expect(await t.stock()).toEqual(['L1 3', 'L2 3']);
	});

	it('counted again with every row it lists: what came since and what was only found', async () => {
		const t = await setup('serial');
		await t.book('receive', '1', { lotCode: 'A' });
		await t.book('receive', '1', { lotCode: 'Z', locationId: t.other });
		const id = await t.start();
		const counted = async (codes: Record<string, string>) =>
			t.count(id, {
				rows: await Promise.all(
					Object.entries(codes).map(async ([code, quantity]) => ({
						lotId: await t.lotId(code),
						expiresOn: null,
						openedOn: null,
						quantity,
					}))
				),
			});
		await counted({ A: '1', Z: '1' });
		await t.book('receive', '1', { lotCode: 'B' });
		await counted({ A: '1', Z: '0', B: '0' });
		await t.close(id);
		expect(await t.stock()).toEqual(['A 1']);
		expect(await t.stock(t.other)).toEqual(['Z 1']);
	});

	it('a device found elsewhere is in stock once, whatever arrives late', async () => {
		const t = await setup('serial');
		await t.book('receive', '1', { lotCode: 'A', occurredAt: at(-59) });
		const lotId = await t.lotId('A');
		const found = (id: string, quantity: string, locationId: string) =>
			t.count(id, {
				locationId,
				rows: [{ expiresOn: null, openedOn: null, lotId, quantity }],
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
			rows: [
				{ expiresOn: JAN, openedOn: null, lotId: old, quantity: '3' },
			],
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
		const lookup = (code: string, auth: Auth = t.owner) =>
			ok(auth, LOOKUP, { spaceId: t.spaceId, code });
		expect(await lookup(' sn 1-044 ')).toMatchObject({
			product: { id: t.salmon },
			device: {
				lot: { code: 'SN 1-044' },
				status: 'available',
				stockItem: { location: { id: t.shelf } },
			},
			existsInCatalog: true,
		});
		const other = await t.product('Salz', {
			codes: {
				create: { code: '4711', ownerKey: `u:${t.owner.userId}` },
			},
		});
		// Both meanings of the code.
		expect(await lookup('4711')).toMatchObject({
			product: { id: other },
			device: { product: { id: t.salmon }, lot: { code: '4711' } },
		});
		await prisma.space.updateMany({ data: { modules: [] } });
		await t.book('consume', '1', { lotId: await t.lotId('SN 1-044') });
		const gone = {
			product: { id: t.salmon },
			device: { status: 'gone', stockItem: null },
		};
		expect(await lookup('SN 1-044')).toMatchObject(gone);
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
			...gone,
			device: { status: 'elsewhere', stockItem: null },
		});
	});

	it('batch codes are not looked up', async () => {
		const t = await setup();
		await t.book('receive', '1', { lotCode: 'L1' });
		expect(
			await ok(t.owner, LOOKUP, { spaceId: t.spaceId, code: 'L1' })
		).toMatchObject({
			product: null,
			device: null,
			existsInCatalog: false,
		});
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

	it('undated rows print the date of their batch', async () => {
		const t = await setup();
		await t.book('receive', '5', { lotCode: 'A' });
		await t.book('receive', '1', {
			lotCode: 'A',
			expiresOn: JAN,
			locationId: t.other,
		});
		const auth = { authorization: `Bearer ${t.owner.token}` };
		const csv = await app.inject({
			url: `/api/v1/spaces/${t.spaceId}/export/stock.csv?locale=en`,
			headers: auth,
		});
		expect(csv.body.match(/2099-01-01/g)).toHaveLength(2);
		const id = await t.start();
		await t.count(id, {
			rows: [
				{
					lotId: await t.lotId('A'),
					expiresOn: null,
					openedOn: null,
					quantity: '4',
				},
			],
		});
		await t.close(id);
		const pdf = await app.inject({
			url: `/api/v1/counts/${id}/protocol.pdf`,
			headers: auth,
		});
		const text = mupdf.Document.openDocument(
			pdf.rawPayload,
			'application/pdf'
		)
			.loadPage(0)
			.toStructuredText('')
			.asText();
		expect(text).toContain('01.01.2099');
		expect(text).not.toContain('ohne MHD');
	});

	it.each([true, false])(
		'a batch booked with and without its date is one entry in the report (%s)',
		async (pile) => {
			const t = await setup();
			await t.book('receive', '3', { lotCode: 'A' });
			await t.book('receive', '5', { lotCode: 'A', expiresOn: JAN });
			const lotId = await t.lotId('A');
			const id = await t.start();
			await t.count(id, {
				rows: pile
					? [{ lotId, unopenedOfLot: true, quantity: '7' }]
					: [
							{
								lotId,
								expiresOn: null,
								openedOn: null,
								quantity: '3',
							},
							{
								lotId,
								expiresOn: JAN,
								openedOn: null,
								quantity: '4',
							},
						],
			});
			await t.close(id);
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
			expect(text.match(/Charge A/g)).toHaveLength(1);
			expect(text).toMatch(
				/Charge A, MHD 01\.01\.2099\s+8\s+7\s+\u22121/
			);
		}
	);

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
		await t.book('receive', '2', { lotCode: 'L2', expiresOn: FEB });
		await t.book('consume', '2');
		await prisma.space.updateMany({ data: { modules: [] } });
		const stock = await csv('stock');
		expect(stock[0]).toMatch(/,Opened on,Batch,Serial number$/);
		expect(stock.filter((r) => r.endsWith(',L2,'))).toHaveLength(1);
		// Used up.
		expect(stock.filter((r) => r.endsWith(',L1,'))).toHaveLength(0);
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
		// Set to 2, but which of the batches?
		expect(
			await ok(t.owner, IMPORT_PREVIEW, {
				spaceId: t.spaceId,
				rows: [row],
			})
		).toMatchObject({ rows: [{ reason: 'LOT_NEEDED' }] });
		expect(
			await ok(t.owner, IMPORT_PREVIEW, {
				spaceId: t.spaceId,
				rows: [{ ...row, mode: 'add' }],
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
		expect(await t.stock()).toEqual(['- 2', 'L1 4', 'L2 6']);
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

describe('tracing', () => {
	type Trace = {
		lot: Lot;
		product: { id: string };
		spaces: { name: string }[];
		elsewhere: boolean;
		received: string;
		corrected: string;
		used: string;
		inStock: string;
		steps: {
			quantity: string;
			movement: { type: string; note: string | null };
		}[];
		places: { location: { name: string }; quantity: string }[];
		uses: { note: string | null; quantity: string }[];
	};
	const TRACE = `query ($spaceId: ID!, $lotId: ID!) { lotTrace(spaceId: $spaceId, lotId: $lotId) {
		${LOT} product { id } spaces { name } elsewhere received corrected used inStock
		steps { quantity movement { type note user { name } } }
		places { location { name path { name } } quantity } uses { note quantity } } }`;
	const LOTS = `query ($spaceId: ID!, $productId: ID!, $search: String) {
		lots(spaceId: $spaceId, productId: $productId, search: $search) { code } }`;
	type T = Awaited<ReturnType<typeof setup>>;
	const traceOf = async (t: T, code: string, auth: Auth = t.owner) =>
		ok<Trace>(auth, TRACE, {
			spaceId: t.spaceId,
			lotId: await t.lotId(code),
		});
	const figures = (r: Trace) =>
		[r.received, r.corrected, r.used, r.inStock].join(' ');
	const stepsOf = (r: Trace) =>
		r.steps.map((s) => `${s.movement.type} ${s.quantity}`);
	const file = async (
		t: T,
		auth: Auth,
		type: string,
		lotId: string,
		locale = 'de'
	) =>
		app.inject({
			url: `/api/v1/spaces/${t.spaceId}/lots/${lotId}/trace.${type}?locale=${locale}`,
			headers: { authorization: `Bearer ${auth.token}` },
		});
	const pdfText = (raw: Buffer) => {
		const doc = mupdf.Document.openDocument(raw, 'application/pdf');
		return Array.from({ length: doc.countPages() }, (_, i) =>
			doc.loadPage(i).toStructuredText('').asText()
		).join('\n');
	};

	/// 10 of L1 with everything that can happen to them, beside 5 of L2.
	async function busy() {
		const t = await setup();
		await t.book('receive', '10', {
			lotCode: 'L1',
			expiresOn: JAN,
			occurredAt: at(-90),
		});
		await t.book('receive', '5', {
			lotCode: 'L2',
			expiresOn: FEB,
			occurredAt: at(-89),
		});
		await t.book('move', '2', {
			lotId: await t.lotId('L1'),
			toLocationId: t.other,
			occurredAt: at(-80),
		});
		return t;
	}

	it('tells what came in, went out and is there, also of later parts of a booking', async () => {
		const t = await busy();
		const book = (type: string, quantity?: string, input: object = {}) =>
			t.book(type, quantity, input);
		await book('consume', '2', { note: 'Buffet', occurredAt: at(-70) });
		// Takes the last 6 of L1 and 2 of L2.
		await book('consume', '8', { note: 'Feier', occurredAt: at(-60) });
		await book('consume', '1', { occurredAt: at(-50) });
		// Books the difference: 1 is missing.
		const { stockItems } = await book('adjust', '1', {
			lotId: await t.lotId('L2'),
			occurredAt: at(-40),
		});
		await book('open', '1', {
			stockItemId: stockItems.find((r) => r.quantity === '1')!.id,
			occurredAt: at(-30),
		});
		const l1 = await traceOf(t, 'L1');
		expect(figures(l1)).toBe('10 0 8 2');
		expect(stepsOf(l1)).toEqual([
			'receive 10',
			'move 2',
			'consume -2',
			'consume -6',
		]);
		expect(l1.places).toMatchObject([
			{ location: { name: 'Regal 2' }, quantity: '2' },
		]);
		expect(l1.uses).toEqual([
			{ note: 'Feier', quantity: '6' },
			{ note: 'Buffet', quantity: '2' },
		]);
		expect(l1).toMatchObject({
			product: { id: t.salmon },
			spaces: [{ name: 'Lager' }],
			elsewhere: false,
		});
		// The first lot of the second withdrawal is L1.
		const l2 = await traceOf(t, 'L2');
		expect(figures(l2)).toBe('5 -1 3 1');
		expect(stepsOf(l2)).toEqual([
			'receive 5',
			'consume -2',
			'consume -1',
			'adjust -1',
			'open 1',
		]);
		expect(l2.uses).toEqual([
			{ note: 'Feier', quantity: '2' },
			{ note: null, quantity: '1' },
		]);
	});

	it('counts and emptying add up too', async () => {
		const t = await busy();
		const lotId = await t.lotId('L1');
		const id = await t.start();
		await t.count(id, {
			rows: [{ lotId, expiresOn: JAN, openedOn: null, quantity: '9' }],
		});
		await t.close(id);
		expect(figures(await traceOf(t, 'L1'))).toBe('10 1 0 11');
		await t.book('empty', undefined, { lotId, note: 'Verdorben' });
		const trace = await traceOf(t, 'L1');
		expect(figures(trace)).toBe('10 1 9 2');
		expect(trace.uses).toEqual([{ note: 'Verdorben', quantity: '9' }]);
		// Below zero, then emptied: nothing was used by that.
		await t.book('consume', '3', { lotId, locationId: t.other });
		await t.book('empty', undefined, { lotId, locationId: t.other });
		expect(figures(await traceOf(t, 'L1'))).toBe('10 2 12 0');
		const pdf = await file(t, t.owner, 'pdf', lotId);
		expect(pdfText(pdf.rawPayload)).toMatch(/Geleert\s+\+1 Stück/);
	});

	it('reads the figures from one state', async () => {
		const t = await busy();
		const real = prisma.$transaction.bind(prisma) as (
			work: (tx: object) => Promise<unknown>,
			options: object
		) => Promise<unknown>;
		let booked = false;
		// Somebody books between the bookings and the stock.
		const spy = vi.spyOn(prisma, '$transaction').mockImplementationOnce(((
			work: (tx: object) => Promise<unknown>,
			options: object
		) =>
			real(
				(tx) =>
					work(
						new Proxy(tx as typeof prisma, {
							get: (target, key) =>
								key === 'stockItem'
									? {
											findMany: async (args: object) => {
												await t.book('receive', '7', {
													lotCode: 'L1',
													expiresOn: JAN,
												});
												booked = true;
												return target.stockItem.findMany(
													args
												);
											},
										}
									: (Reflect.get(target, key) as unknown),
						})
					),
				options
			)) as never);
		const trace = await traceOf(t, 'L1');
		spy.mockRestore();
		expect(booked).toBe(true);
		expect(figures(trace)).toBe('10 0 0 10');
		expect(figures(await traceOf(t, 'L1'))).toBe('17 0 0 17');
	});

	it('shows the whole history of batches a merge joined, also by the old id', async () => {
		const t = await busy();
		const drop = await t.product('Wildlachs');
		await t.book('receive', '3', { productId: drop, lotCode: 'l1' });
		await t.book('consume', '1', { productId: drop, note: 'Probe' });
		const old = await t.lotId('l1', drop);
		await ok(t.owner, MERGE, {
			spaceId: t.spaceId,
			keepId: t.salmon,
			dropId: drop,
		});
		const trace = await ok<Trace>(t.owner, TRACE, {
			spaceId: t.spaceId,
			lotId: old,
		});
		expect(trace.lot.id).toBe(await t.lotId('L1'));
		expect(figures(trace)).toBe('13 0 1 12');
		expect(trace.steps).toHaveLength(4);
	});

	it('covers the spaces the person may read and says that there are others', async () => {
		const t = await busy();
		const van = await t.space('Transporter');
		const box = await t.place(van, 'Kiste');
		await t.book('receive', '4', {
			spaceId: van,
			locationId: box,
			lotCode: 'L1',
			note: 'geheim',
		});
		const all = await traceOf(t, 'L1');
		expect(figures(all)).toBe('14 0 0 14');
		expect(all.spaces).toEqual([
			{ name: 'Lager' },
			{ name: 'Transporter' },
		]);
		expect(all.elsewhere).toBe(false);

		const lotId = await t.lotId('L1');
		for (const role of ['viewer', 'member', 'manager'] as const) {
			const guest = await t.guest(role);
			const part = await traceOf(t, 'L1', guest);
			expect(figures(part), role).toBe('10 0 0 10');
			expect(part.spaces).toEqual([{ name: 'Lager' }]);
			expect(part.elsewhere).toBe(true);
			const csv = await file(t, guest, 'csv', lotId);
			expect(csv.statusCode).toBe(200);
			expect(csv.body.trim().split('\r\n').at(-1)).toMatch(
				/^Es gibt weitere Bereiche/
			);
			const pdf = await file(t, guest, 'pdf', lotId);
			expect(pdf.statusCode).toBe(200);
			const text = pdfText(pdf.rawPayload);
			expect(text).toContain('weitere Bereiche');
			for (const content of [csv.body, text]) {
				expect(content).not.toContain('Transporter');
				expect(content).not.toContain('geheim');
			}
		}
		const viewer = await signUpAndSignIn(app, { email: 'v2@example.com' });
		await prisma.spaceGrant.create({
			data: { spaceId: van, userId: viewer.userId, role: 'viewer' },
		});
		// Through a space they cannot read, and a batch that is only there.
		const ids = { spaceId: t.spaceId, lotId };
		const only = { spaceId: van, lotId: await t.lotId('L2') };
		const stranger = await t.guest();
		for (const [auth, args] of [
			[stranger, ids],
			[viewer, ids],
			[viewer, only],
			[t.owner, { ...ids, lotId: randomUUID() }],
		] as const) {
			expect(reasonOf(await gql(auth, TRACE, args))).toBe('NOT_FOUND');
			for (const type of ['csv', 'pdf'])
				expect(
					(
						await file(
							{ ...t, spaceId: args.spaceId },
							auth,
							type,
							args.lotId
						)
					).statusCode
				).toBe(404);
		}
		expect(
			reasonOf(await gql({ token: 'none', userId: '' }, TRACE, ids))
		).toBe('A-AUTH');
	});

	it('lists the known batches of a product to viewers, those of their spaces', async () => {
		const t = await busy();
		const van = await t.space('Transporter');
		await t.book('receive', '4', {
			spaceId: van,
			locationId: await t.place(van, 'Kiste'),
			lotCode: 'V9',
		});
		const args = { spaceId: t.spaceId, productId: t.salmon };
		const codes = async (auth: Auth, more: object = {}) =>
			(await ok<Lot[]>(auth, LOTS, { ...args, ...more }))
				.map((l) => l.code)
				.sort();
		expect(await codes(t.owner)).toEqual(['L1', 'L2', 'V9']);
		expect(await codes(t.owner, { search: 'l2' })).toEqual(['L2']);
		for (const role of ['viewer', 'member', 'manager'] as const)
			expect(await codes(await t.guest(role))).toEqual(['L1', 'L2']);
		expect(reasonOf(await gql(await t.guest(), LOTS, args))).toBe(
			'NOT_FOUND'
		);
	});

	it('goes on with the module off', async () => {
		const t = await busy();
		await prisma.space.updateMany({ data: { modules: [] } });
		expect(figures(await traceOf(t, 'L1'))).toBe('10 0 0 10');
		const lotId = await t.lotId('L1');
		for (const type of ['csv', 'pdf'])
			expect((await file(t, t.owner, type, lotId)).statusCode).toBe(200);
		expect(
			await ok<Lot[]>(t.owner, LOTS, {
				spaceId: t.spaceId,
				productId: t.salmon,
			})
		).toHaveLength(2);
	});

	it('exports the way as CSV, without formulas, and all of it as PDF', async () => {
		const t = await busy();
		await t.book('consume', '1.5', { note: '=1+1' });
		const long = `${'Lieferung fuer das Sommerfest '.repeat(32)}ENDE`;
		await t.book('receive', '1', { lotCode: 'L1', note: long });
		await t.book('adjust', '8', { lotId: await t.lotId('L1') });
		const lotId = await t.lotId('L1');
		const csv = await file(t, t.owner, 'csv', lotId);
		expect(csv.headers['content-type']).toContain('text/csv');
		expect(csv.headers['content-disposition']).toMatch(
			/filename="Lachs-L1-trace-\d{4}-\d\d-\d\d\.csv"/
		);
		// The byte order mark; trim takes it off too.
		expect(csv.body[0]).toBe('\ufeff');
		const lines = csv.body.trim().split('\r\n');
		expect(lines[0]).toBe(
			'Zeit;Typ;Artikel;Charge;Mindestens haltbar bis;Menge;Einheit;Bereich;Von;Nach;Person;Notiz'
		);
		expect(lines).toHaveLength(6);
		expect(lines[2]).toContain(
			';Umlagerung;Lachs;L1;01.01.2099;2;Stück;Lager;Regal 1;Regal 2;'
		);
		expect(lines[3]).toMatch(/;Verbrauch;.*;-1,5;.*;'=1\+1$/);
		const en = await file(t, t.owner, 'csv', lotId, 'en');
		expect(en.body).toContain(',Consumption,Lachs,L1,2099-01-01,-1.5,');

		const pdf = await file(t, t.owner, 'pdf', lotId);
		expect(pdf.headers['content-type']).toBe('application/pdf');
		expect(pdf.headers['content-disposition']).toContain('.pdf"');
		const text = pdfText(pdf.rawPayload);
		for (const part of [
			'Rückverfolgung',
			'Charge',
			'10 Stück',
			'+0,5 Stück',
			'Regal 1 → Regal 2',
			'Wohin sie ging',
			'=1+1',
			// The whole note, however long.
			'ENDE',
			'Seite 1 von',
		])
			expect(text).toContain(part);
	});

	it('the stock can be searched by batch and limited to batches', async () => {
		const t = await busy();
		await t.book('receive', '1', {
			productId: await t.product('Salz', { tracking: 'none' }),
		});
		const list = (args: string) =>
			ok<Item[]>(
				t.owner,
				`query ($spaceId: ID!) { stock(spaceId: $spaceId, ${args}) ${ITEM} }`,
				{ spaceId: t.spaceId }
			);
		const codes = (rows: Item[]) => rows.map((r) => r.lot?.code).sort();
		expect(codes(await list('search: "l2"'))).toEqual(['L2']);
		expect(codes(await list('search: "lachs"'))).toEqual([
			'L1',
			'L1',
			'L2',
		]);
		expect(codes(await list('search: "L", expiringWithinDays: 0'))).toEqual(
			[]
		);
		expect(await list('lotKind: batch')).toHaveLength(3);
		expect(await list('lotKind: serial')).toHaveLength(0);
		expect(await list(`productId: "${t.salmon}"`)).toHaveLength(3);
	});
});

describe('devices', () => {
	type Device = {
		lot: Lot;
		product: { id: string };
		status: string;
		stockItem: { spaceId: string; location: { id: string } } | null;
	};
	type List = {
		devices: Device[];
		hasMore: boolean;
		spaces: { name: string }[];
		total: string;
		available: string;
		elsewhere: boolean;
		unnamed: { quantity: string }[];
	};
	const DEVICE = `{ ${LOT} product { id } status stockItem { spaceId location { id } } }`;
	const DEVICES = `query ($spaceId: ID!, $productId: ID, $search: String, $codes: [String!], $take: Int) {
		devices(spaceId: $spaceId, productId: $productId, search: $search, codes: $codes, take: $take) {
			devices ${DEVICE} hasMore spaces { name } total available elsewhere unnamed { quantity } } }`;
	const ONE = `query ($spaceId: ID!, $lotId: ID!) { device(spaceId: $spaceId, lotId: $lotId) ${DEVICE} }`;
	const RENAME = `mutation ($spaceId: ID!, $lotId: ID!, $code: String!) {
		renameDevice(spaceId: $spaceId, lotId: $lotId, code: $code) ${DEVICE} }`;
	type T = Awaited<ReturnType<typeof setup>>;
	const list = (t: T, auth: Auth, args: object = { productId: t.salmon }) =>
		ok<List>(auth, DEVICES, { spaceId: t.spaceId, take: 50, ...args });
	const names = (l: List) =>
		l.devices.map((d) => `${d.lot.code} ${d.status}`);
	const ids = async (t: T, ...codes: string[]) =>
		Promise.all(codes.map((c) => t.lotId(c)));
	/// Three devices here and 3 pieces without a number.
	async function mixed() {
		const t = await setup('serial');
		await t.book('receive', '3', { lotCodes: ['A', 'B', 'C'] });
		await t.book('receive', '3');
		const { id: row } = await prisma.stockItem.findFirstOrThrow({
			where: { lotId: null },
		});
		return { ...t, row };
	}

	it('go out and move together, all or none', async () => {
		const t = await mixed();
		const [a, b, c] = await ids(t, 'A', 'B', 'C');
		const input = t.booking('consume', '2', { lotIds: [a, c] });
		for (let i = 0; i < 2; i++) {
			const { movement } = await ok<Booked>(t.owner, BOOK, { input });
			expect(partsText(movement.parts)).toEqual(['A 1', 'C 1']);
		}
		expect(await t.stock()).toEqual(['- 3', 'B 1']);
		expect(
			await t.refused('move', '2', {
				lotIds: [b, a],
				toLocationId: t.other,
			})
		).toMatchObject({ reason: 'SERIAL_NOT_IN_STOCK', codes: ['A'] });
		expect(await t.stock()).toEqual(['- 3', 'B 1']);
		await t.book('move', '1', { lotIds: [b], toLocationId: t.other });
		expect(await t.stock(t.other)).toEqual(['B 1']);
	});

	it('refuses lists that are not what is booked', async () => {
		const t = await mixed();
		const [a, b] = await ids(t, 'A', 'B');
		const cheese = await t.product('Kaese', { tracking: 'batch' });
		await t.book('receive', '1', { productId: cheese, lotCode: 'L1' });
		const batch = await t.lotId('L1', cheese);
		for (const [type, quantity, input, reason] of [
			['consume', '1', { lotIds: [a, b] }, 'SERIAL_COUNT'],
			['consume', '2', { lotIds: [a, a] }, 'VALIDATION'],
			['consume', '1', { lotIds: [] }, 'VALIDATION'],
			['consume', '1', { lotIds: [a], lotId: a }, 'VALIDATION'],
			['consume', '1', { lotIds: [a], stockItemId: t.row }, 'VALIDATION'],
			['receive', '1', { lotIds: [a] }, 'VALIDATION'],
			['adjust', '1', { lotIds: [a] }, 'VALIDATION'],
			[
				'consume',
				'1',
				{ productId: cheese, lotIds: [batch] },
				'VALIDATION',
			],
		] as const) {
			const e = await t.refused(type, quantity, input);
			expect(e.reason ?? e.code, JSON.stringify(input)).toBe(reason);
		}
		expect(await t.stock()).toEqual(['- 3', 'A 1', 'B 1', 'C 1']);
	});

	it('get their numbers later, in one step and once', async () => {
		const t = await mixed();
		await prisma.stockItem.update({
			where: { id: t.row },
			data: { expiresOn: new Date(JAN) },
		});
		const input = t.booking('identify', '2', {
			stockItemId: t.row,
			lotCodes: ['D', ' E '],
		});
		for (let i = 0; i < 2; i++) {
			const { movement } = await ok<Booked>(t.owner, BOOK, { input });
			expect(movement.quantity).toBe('0');
			expect(partsText(movement.parts).sort()).toEqual([
				'- -2',
				'D 1',
				'E 1',
			]);
		}
		expect(await t.stock()).toEqual([
			'- 1',
			'A 1',
			'B 1',
			'C 1',
			'D 1',
			'E 1',
		]);
		const history = await ok<{ type: string }[]>(t.owner, HISTORY, t);
		expect(history.map((m) => m.type).sort()).toEqual([
			'adjust',
			'receive',
			'receive',
		]);
		// The device takes over the date of the goods.
		expect(
			await prisma.lot.findFirst({ where: { code: 'D' } })
		).toMatchObject({ expiresOn: new Date(JAN) });
	});

	it('take over the date of their batch, also from a row without it', async () => {
		const t = await setup();
		await t.book('receive', '2', { lotCode: 'L' });
		await t.book('receive', '1', { lotCode: 'L', expiresOn: JAN });
		await prisma.product.update({
			where: { id: t.salmon },
			data: { tracking: 'serial' },
		});
		const { id: stockItemId } = await prisma.stockItem.findFirstOrThrow({
			where: { expiresOn: null },
		});
		await t.book('identify', '1', { stockItemId, lotCodes: ['D'] });
		expect(
			await prisma.lot.findFirst({ where: { code: 'D' } })
		).toMatchObject({ expiresOn: new Date(JAN) });
	});

	it('refuses numbers for more than is there, twice or of no product with some', async () => {
		const t = await mixed();
		const stockItemId = t.row;
		const four = ['D', 'E', 'F', 'G'];
		const device = await prisma.stockItem.findFirstOrThrow({
			where: { lot: { code: 'A' } },
		});
		for (const [quantity, input, reason] of [
			['4', { stockItemId, lotCodes: four }, 'NOT_ENOUGH'],
			['2', { stockItemId, lotCodes: ['D', 'A'] }, 'SERIAL_IN_STOCK'],
			['2', { stockItemId, lotCodes: ['D', 'd'] }, 'SERIAL_IN_STOCK'],
			['2', { stockItemId, lotCodes: ['D'] }, 'SERIAL_COUNT'],
			['1', { stockItemId }, 'VALIDATION'],
			['1', { lotCodes: ['D'] }, 'VALIDATION'],
			['1', { stockItemId: device.id, lotCodes: ['D'] }, 'VALIDATION'],
		] as const) {
			const e = await t.refused('identify', quantity, input);
			expect(e.reason ?? e.code, JSON.stringify(input)).toBe(reason);
		}
		const plain = await t.product('Salz', { tracking: 'none' });
		const { stockItems } = await t.book('receive', '1', {
			productId: plain,
		});
		expect(
			await t.refused('identify', '1', {
				productId: plain,
				stockItemId: stockItems[0]!.id,
				lotCodes: ['D'],
			})
		).toMatchObject({ reason: 'NOT_TRACKED' });
		expect(await t.stock()).toEqual(['- 3', 'A 1', 'B 1', 'C 1']);
		expect(await prisma.lot.count()).toBe(3);
	});

	it.each([false, true])(
		'given a number during a count they are not counted twice (sent late: %s)',
		async (late) => {
			const t = await mixed();
			const id = await t.start();
			const lots = await ids(t, 'A', 'B', 'C');
			await t.count(id, {
				rows: [
					{ lotId: null, quantity: '3' },
					...lots.map((lotId) => ({
						lotId,
						expiresOn: null,
						openedOn: null,
						quantity: '1',
					})),
				],
			});
			await t.book('identify', '2', {
				stockItemId: t.row,
				lotCodes: ['D', 'E'],
				...(late && { occurredAt: at(-30), sentAt: at(0) }),
			});
			await t.close(id);
			expect(await t.stock()).toEqual([
				'- 1',
				'A 1',
				'B 1',
				'C 1',
				'D 1',
				'E 1',
			]);
		}
	);

	it('are listed with figures and what has no number', async () => {
		const t = await mixed();
		await t.book('receive', '2', { lotCodes: ['A10', 'A9'] });
		await t.book('consume', '1', { lotId: await t.lotId('A') });
		const all = await list(t, t.owner);
		expect(names(all)).toEqual([
			'A9 available',
			'A10 available',
			'B available',
			'C available',
			'A gone',
		]);
		expect(all).toMatchObject({
			hasMore: false,
			total: '7',
			available: '7',
			elsewhere: false,
			unnamed: [{ quantity: '3' }],
		});
		const some = await list(t, t.owner, {
			productId: t.salmon,
			search: 'a',
			take: 2,
		});
		expect(names(some)).toEqual(['A9 available', 'A10 available']);
		expect(some).toMatchObject({ hasMore: true, total: '7' });
		// Of the whole catalog only by number.
		expect(names(await list(t, t.owner, { search: 'a1' }))).toEqual([
			'A10 available',
		]);
		expect(await list(t, t.owner, {})).toMatchObject({
			devices: [],
			total: '0',
		});
	});

	it('of spaces the person may not see are only somewhere', async () => {
		const t = await mixed();
		const van = await t.space('Transporter');
		const box = await t.place(van, 'Kiste');
		const inVan = { spaceId: van, locationId: box };
		await t.book('receive', '2', {
			...inVan,
			lotCodes: ['V1', 'V2'],
			expiresOn: JAN,
		});
		expect(
			(await list(t, t.owner, { codes: ['V1'] })).devices[0]!.lot
		).toMatchObject({ expiresOn: expect.stringContaining(JAN) as string });
		await t.book('receive', '5', inVan);
		const [a] = await ids(t, 'A');
		await t.book('consume', '1', { lotIds: [a] });
		await t.book('receive', '1', { ...inVan, lotCode: 'A' });
		expect(await list(t, t.owner)).toMatchObject({
			total: '13',
			available: '13',
			elsewhere: false,
			spaces: [{ name: 'Lager' }, { name: 'Transporter' }],
		});
		const v1 = await t.lotId('V1');
		for (const role of ['viewer', 'member', 'manager'] as const) {
			const guest = await t.guest(role);
			const part = await list(t, guest);
			expect(names(part), role).toEqual([
				'A elsewhere',
				'B available',
				'C available',
			]);
			expect(part).toMatchObject({
				total: '6',
				available: '5',
				elsewhere: true,
				spaces: [{ name: 'Lager' }],
				unnamed: [{ quantity: '3' }],
			});
			expect(names(await list(t, guest, { search: 'v' }))).toEqual([]);
			// Who knows a number learns that it is taken.
			const known = await list(t, guest, { codes: ['v1', 'B', 'X'] });
			expect(names(known)).toEqual(['B available', 'V1 elsewhere']);
			// Not its date.
			expect(known.devices[1]!.lot).toMatchObject({ expiresOn: null });
			expect(JSON.stringify([part, known])).not.toContain(box);
			expect(
				await ok(guest, ONE, { spaceId: t.spaceId, lotId: a })
			).toMatchObject({ status: 'elsewhere', stockItem: null });
			expect(
				reasonOf(
					await gql(guest, ONE, { spaceId: t.spaceId, lotId: v1 })
				)
			).toBe('NOT_FOUND');
		}
	});

	it('are read by viewers, booked by members, renamed by managers', async () => {
		const t = await mixed();
		const [a, b, c] = await ids(t, 'A', 'B', 'C');
		const { spaceId } = t;
		const reads = (auth: Auth) =>
			Promise.all([
				gql(auth, DEVICES, { spaceId, productId: t.salmon, take: 5 }),
				gql(auth, DEVICES, { spaceId, codes: ['A'], take: 5 }),
				gql(auth, ONE, { spaceId, lotId: a }),
				// Looking up a code is for members, as before.
				gql(auth, LOOKUP, { spaceId, code: 'A' }),
			]);
		const rename = (auth: Auth, code: string) =>
			gql(auth, RENAME, { spaceId, lotId: b, code });
		const books = async (auth: Auth, lotId: string, code: string) => [
			await gql(auth, BOOK, {
				input: t.booking('identify', '1', {
					stockItemId: t.row,
					lotCodes: [code],
				}),
			}),
			await gql(auth, BOOK, {
				input: t.booking('move', '1', {
					lotIds: [lotId],
					toLocationId: t.other,
				}),
			}),
		];
		const all = async (role: 'viewer' | 'member' | 'manager') => {
			const auth = await t.guest(role);
			return {
				reads: (await reads(auth)).map(reasonOf),
				books: (
					await books(auth, role === 'member' ? a! : c!, `N-${role}`)
				).map(reasonOf),
				rename: reasonOf(await rename(auth, `B-${role}`)),
			};
		};
		const fine = Array<undefined>(4).fill(undefined);
		const no = 'A-FORBIDDEN';
		expect(await all('viewer')).toEqual({
			reads: [undefined, undefined, undefined, no],
			books: [no, no],
			rename: no,
		});
		expect(await all('member')).toEqual({
			reads: fine,
			books: [undefined, undefined],
			rename: no,
		});
		expect(await all('manager')).toEqual({
			reads: fine,
			books: [undefined, undefined],
			rename: undefined,
		});
		const stranger = await t.guest();
		for (const res of [
			...(await reads(stranger)),
			...(await books(stranger, b!, 'X')),
			await rename(stranger, 'X'),
		])
			expect(reasonOf(res)).toBe('NOT_FOUND');
		const nobody = { token: 'none', userId: '' };
		for (const res of [...(await reads(nobody)), await rename(nobody, 'X')])
			expect(reasonOf(res)).toBe('A-AUTH');
	});

	it('with the module off: no new numbers, the known ones still work', async () => {
		const t = await mixed();
		const [a, b] = await ids(t, 'A', 'B');
		await t.book('consume', '1', { lotIds: [a] });
		await prisma.space.updateMany({ data: { modules: ['inventory'] } });
		const stockItemId = t.row;
		expect(
			await t.refused('identify', '1', { stockItemId, lotCodes: ['D'] })
		).toMatchObject({ reason: 'MODULE_OFF' });
		// A known one may lie there without its number.
		await t.book('identify', '1', { stockItemId, lotCodes: ['A'] });
		await t.book('move', '1', { lotIds: [b], toLocationId: t.other });
		expect(names(await list(t, t.owner))).toEqual([
			'A available',
			'B available',
			'C available',
		]);
		expect(
			await ok(t.owner, ONE, { spaceId: t.spaceId, lotId: b })
		).toMatchObject({ stockItem: { location: { id: t.other } } });
		expect(
			await ok(t.owner, RENAME, {
				spaceId: t.spaceId,
				lotId: b,
				code: 'B2',
			})
		).toMatchObject({ lot: { code: 'B2' } });
	});

	it('a wrongly typed number is corrected, once per product', async () => {
		const t = await mixed();
		const [a] = await ids(t, 'A');
		const rename = (code: string, lotId = a!) =>
			gql(t.owner, RENAME, { spaceId: t.spaceId, lotId, code });
		expect(reasonOf(await rename('b'))).toBe('SERIAL_TAKEN');
		expect(reasonOf(await rename(' '))).toBe('VALIDATION');
		expect(reasonOf(await rename('x'.repeat(65)))).toBe('VALIDATION');
		// Only the case of a letter, then nothing, then another number.
		for (const code of ['a', 'a', ' A-1 '])
			expect((await rename(code)).errors).toBeUndefined();
		expect(await t.stock()).toEqual(['- 3', 'A-1 1', 'B 1', 'C 1']);
		const events = await prisma.auditEvent.findMany({
			where: { targetId: t.salmon },
			orderBy: { id: 'asc' },
		});
		expect(events.map(({ before, after }) => ({ before, after }))).toEqual([
			{ before: { serial: 'A' }, after: { serial: 'a' } },
			{ before: { serial: 'a' }, after: { serial: 'A-1' } },
		]);
		const cheese = await t.product('Kaese', { tracking: 'batch' });
		await t.book('receive', '1', { productId: cheese, lotCode: 'L1' });
		expect(reasonOf(await rename('L2', await t.lotId('L1', cheese)))).toBe(
			'NOT_FOUND'
		);
	});
});

describe('a count by hand that arrives late', () => {
	type T = Awaited<ReturnType<typeof setup>>;
	const rowOf = (t: T, locationId = t.shelf) =>
		prisma.stockItem.findFirstOrThrow({
			where: { locationId },
			// The one of the batch first.
			orderBy: { lotId: 'desc' },
		});
	/// Every row is what its movements add up to.
	const sumsMatch = async () => {
		const sums = new Map<string, number>();
		for (const { rowChanges } of await prisma.movement.findMany())
			for (const c of rowChanges as RowChange[]) {
				const key = `${c.locationId} ${c.expiresOn} ${c.lotId ?? null}`;
				sums.set(key, (sums.get(key) ?? 0) + Number(c.delta));
			}
		for (const r of await prisma.stockItem.findMany()) {
			const day = r.expiresOn?.toISOString().slice(0, 10) ?? null;
			expect(sums.get(`${r.locationId} ${day} ${r.lotId}`) ?? 0).toBe(
				r.quantity.toNumber()
			);
		}
	};
	const quantity = async (t: T, locationId = t.shelf) =>
		(await prisma.stockItem.findMany({ where: { locationId } })).reduce(
			(n, r) => n + r.quantity.toNumber(),
			0
		);
	const marked = () =>
		prisma.stockItem.count({ where: { needsReview: true } });

	const receive = (n: string) => (t: T, goods: object) =>
		t.book('receive', n, { ...goods, occurredAt: at(-30) });
	const consume = (n: string) => async (t: T) =>
		t.book('consume', n, {
			stockItemId: (await rowOf(t)).id,
			occurredAt: at(-29),
		});
	const move = (n: string) => async (t: T) =>
		t.book('move', n, {
			stockItemId: (await rowOf(t)).id,
			toLocationId: t.other,
			occurredAt: at(-29),
		});
	const setTo = (n: string) => async (t: T) =>
		t.book('adjust', n, {
			stockItemId: (await rowOf(t)).id,
			occurredAt: at(-20),
		});
	const counted = (n: string, sum: boolean) => async (t: T) => {
		const id = await t.start();
		const { lotId } = await rowOf(t);
		await t.count(id, {
			countedAt: at(-20),
			...(sum
				? { quantity: n }
				: {
						rows: [
							{
								lotId,
								expiresOn: null,
								openedOn: null,
								quantity: n,
							},
						],
					}),
		});
		await t.close(id);
	};
	type Step = (t: T, goods: object) => Promise<unknown>;

	/// 3 are there; then what was booked since, what is left after a late
	/// "empty" and after a late "2 are there", and how many rows are marked.
	describe.each(['none', 'batch'])('%s', (tracking) => {
		it.each<[string, Step[], [number, number], [number, number]]>([
			['nothing since', [], [0, 0], [2, 0]],
			['received', [receive('5')], [5, 0], [7, 0]],
			['taken', [consume('1')], [0, 1], [1, 0]],
			['moved', [move('1')], [0, 1], [1, 0]],
			['in and out', [receive('5'), consume('4')], [1, 0], [3, 0]],
			['set by hand', [receive('5'), setTo('7')], [7, 0], [7, 0]],
			['set to what was there', [setTo('3')], [3, 0], [3, 0]],
			['counted', [receive('5'), counted('5', false)], [5, 0], [5, 0]],
			['counted as gone', [counted('0', false)], [0, 0], [0, 0]],
			[
				'counted as a sum',
				[receive('5'), counted('6', true)],
				[6, 0],
				[6, 0],
			],
			['gone as a sum', [counted('0', true)], [0, 0], [0, 0]],
		])('%s', async (_, steps, empty, two) => {
			for (const [type, said, [left, marks]] of [
				['empty', undefined, empty],
				['adjust', '2', two],
			] as const) {
				await resetDb();
				const t = await setup(tracking);
				const goods = tracking === 'batch' ? { lotCode: 'L1' } : {};
				await t.book('receive', '3', {
					...goods,
					occurredAt: at(-59),
				});
				const input = t.booking(type, said, {
					stockItemId: (await rowOf(t)).id,
					occurredAt: at(-40),
				});
				for (const step of steps) await step(t, goods);
				const before = await quantity(t);
				const there = await quantity(t, t.other);
				// Sent twice, it counts once.
				for (let i = 0; i < 2; i++) {
					const { movement } = await ok<Booked>(t.owner, BOOK, {
						input,
					});
					expect([type, await quantity(t)]).toEqual([type, left]);
					expect([type, await marked()]).toEqual([type, marks]);
					const own = await prisma.movement.findUniqueOrThrow({
						where: { id: movement.id },
					});
					const back = await prisma.movement.findMany({
						where: {
							countSessionId: { not: null },
							occurredAt: own.occurredAt,
						},
					});
					expect(
						back.reduce(
							(n, m) => n + m.quantity!.toNumber(),
							own.quantity!.toNumber()
						)
					).toBe(left - before);
				}
				expect(await quantity(t, t.other)).toBe(there);
				await sumsMatch();
			}
		});

		it.each([
			['5', false],
			['5', true],
			['1', false],
			['1', true],
		])(
			'made after a count of %s that is closed later (as a sum: %s)',
			async (n, sum) => {
				for (const [type, said, left] of [
					['empty', undefined, 0],
					['adjust', '2', 2],
				] as const) {
					await resetDb();
					const t = await setup(tracking);
					await t.book('receive', '3', {
						...(tracking === 'batch' && { lotCode: 'L1' }),
						occurredAt: at(-59),
					});
					// Made at -20, closed now.
					await counted(n, sum)(t);
					await t.book(type, said, {
						stockItemId: (await rowOf(t)).id,
						occurredAt: at(-10),
					});
					// A sum names no batch: what was too much lies beside it.
					const beside = tracking === 'batch' && sum && n === '5';
					expect([type, await quantity(t)]).toEqual([
						type,
						left + (beside ? 2 : 0),
					]);
					expect(await marked()).toBe(beside ? 1 : 0);
					await sumsMatch();
				}
			}
		);

		it('without a row leaves one alone that came later', async () => {
			const t = await setup(tracking);
			const lot = (lotCode: string) =>
				tracking === 'batch' ? { lotCode } : {};
			await t.book('receive', '3', {
				...lot('L1'),
				expiresOn: FEB,
				occurredAt: at(-59),
			});
			await t.book('receive', '5', { expiresOn: JAN });
			const was = await prisma.stockItem.findFirstOrThrow({
				where: { expiresOn: new Date(JAN) },
			});
			const { movement } = await t.book('empty', undefined, {
				occurredAt: at(-40),
			});
			expect(movement.quantity).toBe('-3');
			expect(movement.lot?.code ?? null).toBe(
				tracking === 'batch' ? 'L1' : null
			);
			expect(await t.stock()).toEqual(['- 5']);
			// Also its mark, where nobody named the batch.
			expect(
				await prisma.stockItem.findUniqueOrThrow({
					where: { id: was.id },
				})
			).toMatchObject({ needsReview: was.needsReview });
			expect(was.needsReview).toBe(tracking === 'batch');
			await sumsMatch();
		});

		// The time a slow request takes is added to the time of its booking, so
		// of two quick ones the first may seem to be the later one.
		it.each<[string, [string, string], [string, string?], number]>([
			['received and corrected', ['receive', '5'], ['adjust', '8'], 8],
			['corrected twice', ['adjust', '5'], ['adjust', '7'], 7],
			['used and empty', ['consume', '1'], ['empty'], 0],
		])(
			'two quick ones of one person, the first slow: %s',
			async (_, [type, n], [then, said], right) => {
				// The same person at most 20 seconds after, or anybody else, or
				// longer after.
				for (const [seconds, other] of [
					[1, false],
					[20, false],
					[1, true],
					[21, false],
				] as const) {
					await resetDb();
					const t = await setup(tracking);
					const goods = tracking === 'batch' ? { lotCode: 'L1' } : {};
					await t.book('receive', '3', {
						...goods,
						occurredAt: at(-59),
					});
					const stockItemId = (await rowOf(t)).id;
					const occurredAt = at(-40);
					const first = t.booking(type, n, {
						...(type === 'receive' ? goods : { stockItemId }),
						occurredAt: new Date(
							Date.parse(occurredAt) + seconds * 1000
						).toISOString(),
					});
					const who = other ? await t.guest('member') : t.owner;
					await ok(who, BOOK, { input: first });
					await t.book(then, said, { stockItemId, occurredAt });
					const own = !other && seconds <= 20;
					const later = { receive: 13, adjust: 5, consume: 0 }[type];
					expect([seconds, other, await quantity(t)]).toEqual([
						seconds,
						other,
						own ? right : later,
					]);
					expect(await marked()).toBe(
						!own && type === 'consume' ? 1 : 0
					);
					await sumsMatch();
				}
			}
		);

		it.each([true, false])(
			'two of them, the later one wins (in order: %s)',
			async (inOrder) => {
				const t = await setup(tracking);
				const goods = tracking === 'batch' ? { lotCode: 'L1' } : {};
				await t.book('receive', '3', {
					...goods,
					occurredAt: at(-59),
				});
				const stockItemId = (await rowOf(t)).id;
				await t.book('receive', '5', goods);
				const two = [
					['empty', undefined, -40],
					['adjust', '4', -30],
				] as const;
				for (const [type, said, minutes] of inOrder
					? two
					: two.toReversed())
					await t.book(type, said, {
						stockItemId,
						occurredAt: at(minutes),
					});
				expect(await quantity(t)).toBe(9);
				expect(await marked()).toBe(0);
				await sumsMatch();
			}
		);
	});

	it('a device stays where the later booking says', async () => {
		for (const [type, said] of [
			['empty', undefined],
			['adjust', '0'],
			['adjust', '1'],
		] as const)
			for (const [steps, here, there] of [
				[[], said === '1' ? ['A 1'] : [], []],
				[['consume'], [], []],
				[['move'], [], ['A 1']],
				[['consume', 'receive'], ['A 1'], []],
			] as [string[], string[], string[]][]) {
				await resetDb();
				const t = await setup('serial');
				await t.book('receive', '1', {
					lotCode: 'A',
					occurredAt: at(-59),
				});
				const stockItemId = (await rowOf(t)).id;
				const lotId = await t.lotId('A');
				for (const step of steps)
					await t.book(step, '1', {
						...(step === 'receive' ? { lotCode: 'A' } : { lotId }),
						...(step === 'move' && { toLocationId: t.other }),
					});
				await t.book(type, said, {
					stockItemId,
					occurredAt: at(-40),
				});
				expect([type, said, steps, await t.stock()]).toEqual([
					type,
					said,
					steps,
					here,
				]);
				expect(await t.stock(t.other)).toEqual(there);
				expect(await marked()).toBe(0);
				await sumsMatch();
			}
	});

	it('"empty" leaves a device alone that came later', async () => {
		const t = await setup('serial');
		await t.book('receive', '1', { lotCode: 'A', occurredAt: at(-59) });
		await t.book('receive', '1', { lotCode: 'B' });
		await t.book('empty', undefined, { occurredAt: at(-40) });
		expect(await t.stock()).toEqual(['B 1']);
		await sumsMatch();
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
			const day = (d: Date | null) =>
				d?.toISOString().slice(0, 10) ?? null;
			let refusals = 0;
			let lateBookings = 0;
			let corrected = 0;
			let doubled = 0;
			let latePiles = 0;
			let setPiles = 0;
			for (let i = 0; i < 200; i++) {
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
					'countRows',
					'countLate',
					...(tracking === 'batch' ? ['found', 'countPiles'] : []),
				]);
				if (type === 'found') {
					// A batch turns up where it does not lie; what brought it
					// there arrives late, maybe into another row.
					const codeHere = { locationId: here, quantity: { not: 0 } };
					const away = await prisma.lot.findMany({
						where: { stockItems: { none: codeHere } },
						orderBy: { code: 'asc' },
					});
					if (!away.length) continue;
					const { id: lotId, code } = pick(away);
					const before = at(0);
					const id = await t.start([here]);
					await t.count(id, {
						locationId: here,
						rows: [{ lotId, quantity: String(n) }],
					});
					const closeFirst = random(2);
					if (closeFirst) await t.close(id);
					const undated = await prisma.stockItem.findFirst({
						where: {
							lotId,
							locationId: there,
							expiresOn: null,
							openedOn: null,
							quantity: { gt: 0 },
						},
					});
					await (undated
						? t.book('move', '1', {
								stockItemId: undated.id,
								locationId: there,
								toLocationId: here,
								occurredAt: before,
							})
						: t.book('receive', '1', {
								lotCode: code,
								expiresOn: JAN,
								locationId: here,
								occurredAt: before,
							}));
					if (!closeFirst) await t.close(id);
					const all = await prisma.stockItem.findMany({
						where: { quantity: { not: 0 } },
					});
					const sum = (rows: typeof all) =>
						rows.reduce((a, r) => a + r.quantity.toNumber(), 0);
					const its = all.filter(
						(r) => r.lotId === lotId && r.locationId === here
					);
					if (sum(its) > n) {
						expect(its.every((r) => r.needsReview)).toBe(true);
						doubled++;
					}
					for (const place of places)
						held.set(
							place,
							sum(all.filter((r) => r.locationId === place))
						);
					continue;
				}
				if (type.startsWith('count')) {
					// A batch booked before it had a date and after.
					if (type === 'countPiles')
						for (const expiresOn of [undefined, JAN]) {
							const quantity = 1 + random(3);
							await t.book('receive', String(quantity), {
								locationId: here,
								lotCode: `P${i}`,
								expiresOn,
							});
							add(here, quantity);
						}
					// Just before this count, or before some earlier ones too.
					const old = random(2) === 1;
					const justBefore = at(0);
					const before = old ? at(-1) : justBefore;
					const id = await t.start([here]);
					const rows =
						type === 'countRows' || type === 'countPiles'
							? await prisma.stockItem.findMany({
									where: {
										locationId: here,
										quantity: { not: 0 },
									},
									include: { lot: true },
									orderBy: [
										{ lot: { code: 'asc' } },
										{ openedOn: 'asc' },
										{ expiresOn: 'asc' },
									],
								})
							: [];
					const counted = rows.map((r) => ({
						lotId: r.lotId,
						expiresOn: day(r.expiresOn),
						openedOn: day(r.openedOn),
						quantity: String(
							random(
								r.lot?.kind === 'serial'
									? 2
									: Math.max(r.quantity.toNumber(), 0) + 2
							)
						),
					}));
					// The unopened rows of a batch as one amount.
					const piles = new Map<string, number>();
					if (type === 'countPiles')
						for (const r of counted)
							if (r.lotId && !r.openedOn)
								piles.set(
									r.lotId,
									Number(r.quantity) +
										(piles.get(r.lotId) ?? 0)
								);
					const named = [
						...counted.filter(
							(r) => r.openedOn || !piles.has(r.lotId ?? '')
						),
						...[...piles].map(([lotId, sum]) => ({
							lotId,
							unopenedOfLot: true,
							quantity: String(sum),
						})),
					];
					const quantity = String(
						Math.max(held.get(here)! + 1 - random(4), 0)
					);
					await t.count(id, {
						locationId: here,
						...(rows.length ? { rows: named } : { quantity }),
					});
					// Somebody sets a row of a pile by hand before the closing.
					let byHand = 0;
					const inPiles = rows.filter(
						(r) => piles.has(r.lotId ?? '') && !r.openedOn
					);
					const mixed = inPiles.filter((r) =>
						inPiles.some((o) => o !== r && o.lotId === r.lotId)
					);
					const row = mixed.length ? pick(mixed) : inPiles[0];
					if (row && random(4)) {
						const was = row.quantity.toNumber();
						const sum = piles.get(row.lotId!)!;
						const others = rows
							.filter(
								(r) =>
									r.lotId === row.lotId &&
									!r.openedOn &&
									r !== row
							)
							.map((r) => r.quantity.toNumber());
						const rest = others.reduce((a, n) => a + n, 0);
						const difference = sum - rest - was;
						// Often just what the count had found.
						const value = Math.max(
							random(3) ? was + difference : random(6),
							0
						);
						await t.book('adjust', String(value), {
							locationId: here,
							stockItemId: row.id,
						});
						const set = value - was;
						// What was set by hand is no part of it any more.
						const open =
							set * difference > 0
								? Math.sign(difference) *
									Math.max(
										Math.abs(difference) - Math.abs(set),
										0
									)
								: difference;
						const after = !others.length
							? 0
							: open < 0
								? Math.max(rest + open, Math.min(rest, 0))
								: rest + open;
						// Not what was counted: nothing is booked.
						byHand = value + after === sum ? 0 : value + rest - sum;
						if (others.length) setPiles++;
					}
					await t.close(id);
					held.set(
						here,
						rows.length
							? counted.reduce(
									(a, r) => a + Number(r.quantity),
									byHand
								)
							: Number(quantity)
					);
					// Now: the next count would hide a wrong amount.
					if (type === 'countPiles') {
						const { _sum } = await prisma.stockItem.aggregate({
							where: { locationId: here },
							_sum: { quantity: true },
						});
						expect(_sum.quantity?.toNumber()).toBe(held.get(here));
					}
					if (piles.size) {
						// Made before the count, arrives after it. Of a pile that
						// was counted and booked, so nothing changes; where closing
						// only reported the difference it counts, but not in the
						// row somebody set by hand.
						const { rows: closed } =
							await prisma.countLine.findFirstOrThrow({
								where: { sessionId: id },
							});
						const open = (closed as StoredRow[]).find(
							(r) => r.withheld
						);
						const lotId = open?.lotId ?? pick([...piles.keys()]);
						const { code } = await prisma.lot.findUniqueOrThrow({
							where: { id: lotId },
						});
						const late = random(2) ? 'receive' : 'consume';
						const { movement } = await t.book(late, '1', {
							locationId: here,
							// An earlier count may have booked that pile.
							occurredAt: open ? justBefore : before,
							...(late === 'receive'
								? { lotCode: code }
								: { lotId }),
						});
						const { rowChanges } =
							await prisma.movement.findUniqueOrThrow({
								where: { id: movement.id },
							});
						for (const c of rowChanges as RowChange[])
							if (
								open &&
								!c.openedOn &&
								c.expiresOn !== day(row!.expiresOn)
							)
								add(here, Number(c.delta));
						latePiles++;
					}
					if (type !== 'countLate') continue;
					// Made before the count, arrives after it: what is there
					// was counted, only the lots get known.
					const lotCode = pick(codes);
					const inStock = await prisma.lot.findMany({
						where: {
							stockItems: {
								some: { locationId: here, quantity: { gt: 0 } },
							},
						},
						orderBy: { code: 'asc' },
					});
					const gone = inStock.length ? pick(inStock) : null;
					// Sometimes somebody corrects a row by hand in between.
					const at0 = await prisma.stockItem.findMany({
						where: { locationId: here, quantity: { gt: 0 } },
						include: { lot: true },
						orderBy: [
							{ lot: { code: 'asc' } },
							{ openedOn: 'asc' },
							{ expiresOn: 'asc' },
						],
					});
					const fixed = random(2) && at0.length ? pick(at0) : null;
					const value = String(
						random(fixed?.lot?.kind === 'serial' ? 2 : 5)
					);
					if (fixed)
						await t.book('adjust', value, {
							locationId: here,
							stockItemId: fixed.id,
						});
					const late = random(2) ? 'receive' : 'consume';
					const input = t.booking(late, '1', {
						locationId: here,
						occurredAt: before,
						...(late === 'receive'
							? { lotCode }
							: { lotId: gone?.id }),
					});
					const res = await gql(t.owner, BOOK, { input });
					if (res.errors) {
						expect(reasonOf(res)).toMatch(
							/^SERIAL_(NOT_)?IN_STOCK$/
						);
					} else {
						await ok(t.owner, BOOK, { input });
						lateBookings++;
						if (
							// By an earlier count or by hand it may be there since.
							!old &&
							late === 'consume' &&
							gone?.kind === 'serial' &&
							gone.id !== fixed?.lotId
						)
							expect(await t.stock(here)).not.toContain(
								`${gone.code} 1`
							);
					}
					if (fixed) {
						const all = await prisma.stockItem.findMany({
							where: { locationId: here },
						});
						expect(
							all
								.find((r) => r.id === fixed.id)!
								.quantity.toString()
						).toBe(value);
						corrected++;
						held.set(
							here,
							all.reduce((a, r) => a + r.quantity.toNumber(), 0)
						);
					}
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
							{ expiresOn: 'asc' },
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
			expect(lateBookings).toBeGreaterThan(0);
			expect(corrected).toBeGreaterThan(0);
			if (tracking === 'batch') {
				expect(doubled).toBeGreaterThan(0);
				expect(latePiles).toBeGreaterThan(0);
				expect(setPiles).toBeGreaterThan(0);
			}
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
			// The figures of tracing add up for every lot.
			for (const { id: lotId } of await prisma.lot.findMany()) {
				const trace = await ok<Record<string, string>>(
					t.owner,
					`query ($spaceId: ID!, $lotId: ID!) { lotTrace(spaceId: $spaceId, lotId: $lotId) {
						received corrected used inStock } }`,
					{ spaceId: t.spaceId, lotId }
				);
				const [received, corrected, used, inStock] =
					Object.values(trace).map(Number);
				expect(received! + corrected! - used!).toBe(inStock);
				expect(inStock).toBe(
					rows
						.filter((r) => r.lotId === lotId)
						.reduce((sum, r) => sum + r.quantity.toNumber(), 0)
				);
			}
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
