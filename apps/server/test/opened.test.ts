import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import prisma from '../src/database.js';
import { env } from '../src/lib/env.js';
import { runDigest } from '../src/services/ReminderService.js';
import { dayIn } from '../src/services/StockService.js';
import { buildServer } from '../src/server.js';
import { resetDb } from './helpers/db.js';
import { signUpAndSignIn } from './helpers/session.js';
import { uuidv7 } from './helpers/uuid.js';

// The mails are caught, not sent.
const mails = vi.hoisted(() => [] as string[]);
vi.mock('../src/lib/mailer.js', () => ({
	sendMail: (_to: string, _subject: string, html: string) => {
		mails.push(html);
		return Promise.resolve();
	},
}));

const app = buildServer();
beforeEach(resetDb);
const smtpHost = env.SMTP_HOST;
afterEach(() => {
	env.SMTP_HOST = smtpHost;
	vi.useRealTimers();
});

type Auth = { token: string; userId: string };
type Item = {
	id: string;
	quantity: string;
	expiresOn: string | null;
	openedOn: string | null;
	location: { id: string };
};
type Booked = {
	movement: {
		id: string;
		type: string;
		quantity: string;
		expiresOn: string | null;
		unitName: string | null;
		fromLocation: { id: string } | null;
		toLocation: { id: string } | null;
	};
	stockItems: Item[];
};
type Res = {
	data?: Record<string, unknown> | null;
	errors?: {
		message: string;
		extensions: { code: string; reason?: string };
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
const errorOf = (res: Res) => res.errors?.[0]?.extensions;

const ITEM = 'id quantity expiresOn openedOn location { id }';
const BOOK = `mutation ($input: BookingInput!) {
	book(input: $input) {
		movement { id type quantity expiresOn unitName fromLocation { id } toLocation { id } }
		stockItems { ${ITEM} }
	}
}`;
const STOCK = `query ($spaceId: ID!) { stock(spaceId: $spaceId, sort: EXPIRES_ON) { ${ITEM} } }`;
const CHANGES = `query ($spaceId: ID!, $since: String) {
	changes(spaceId: $spaceId, since: $since) {
		cursor movements { type } stockItems { ${ITEM} } products { openedLifeDays }
	}
}`;
const UPDATE = `mutation ($spaceId: ID!, $id: ID!, $input: UpdateProductInput!) {
	updateProduct(spaceId: $spaceId, id: $id, input: $input) { openedLifeDays revision }
}`;

/// Today in the space's time zone, plus `days`.
const day = (days: number) =>
	dayIn('Europe/Berlin', new Date(), days).toISOString().slice(0, 10);

/// A fridge with 4 yoghurts that keep 10 more days, 3 once opened.
async function setup(openedLifeDays: number | null = 3) {
	const owner = await signUpAndSignIn(app, { email: 'owner@example.com' });
	const { id: spaceId } = await prisma.space.create({
		data: {
			ownerUserId: owner.userId,
			name: 'Home',
			mode: 'household',
			modules: ['expiry', 'shopping', 'minStock'],
			timezone: 'Europe/Berlin',
		},
	});
	const place = async (name: string) =>
		(
			await prisma.location.create({
				data: { spaceId, name, type: 'fridge' },
			})
		).id;
	const fridge = await place('Fridge');
	const cellar = await place('Cellar');
	const { id: productId } = await prisma.product.create({
		data: {
			ownerUserId: owner.userId,
			name: 'Yoghurt',
			searchText: 'yoghurt',
			baseUnit: 'cup',
			openedLifeDays,
		},
	});
	const input = (fields: object) => ({
		movementId: uuidv7(),
		spaceId,
		productId,
		locationId: fridge,
		...fields,
	});
	const book = (fields: object) =>
		ok<Booked>(owner, BOOK, { input: input(fields) });
	const receive = async (quantity: string, expiresOn: string | null) =>
		(await book({ type: 'receive', quantity, expiresOn })).stockItems.find(
			(i) => i.expiresOn === expiresOn && !i.openedOn
		)!.id;
	const row = await receive('4', day(10));
	const open = (fields: object = {}) =>
		book({ type: 'open', stockItemId: row, quantity: '1', ...fields });
	const refused = async (fields: object) =>
		errorOf(
			await gql(owner, BOOK, {
				input: input({
					type: 'open',
					stockItemId: row,
					quantity: '1',
					...fields,
				}),
			})
		);
	/// The rows with stock as [quantity, best-before, opened].
	const rows = async () =>
		(await ok<Item[]>(owner, STOCK, { spaceId })).map((i) => [
			i.quantity,
			i.expiresOn,
			i.openedOn,
		]);
	return {
		owner,
		spaceId,
		fridge,
		cellar,
		productId,
		row,
		input,
		book,
		receive,
		open,
		refused,
		rows,
	};
}

describe('opened packs', () => {
	it('splits the row, and opening again on the same day adds to it', async () => {
		const { open, rows, fridge, row } = await setup();
		const { movement, stockItems } = await open();
		expect(movement).toMatchObject({
			type: 'open',
			quantity: '1',
			expiresOn: day(3),
			fromLocation: { id: fridge },
			toLocation: null,
		});
		expect(stockItems).toHaveLength(2);
		await open({ openedOn: day(0) });
		expect(await rows()).toEqual([
			['2', day(3), day(0)],
			['2', day(10), null],
		]);
		// Another day is another row, also with the same date.
		await open({ openedOn: day(-1), expiresOn: day(3) });
		expect(await rows()).toEqual([
			['1', day(3), day(-1)],
			['2', day(3), day(0)],
			['1', day(10), null],
		]);
		expect(
			await prisma.stockItem.findUnique({ where: { id: row } })
		).toMatchObject({ needsReview: false });
	});

	it('the new date is the earlier one, an entered one wins but never extends', async () => {
		const { open, receive } = await setup();
		for (const [days, old, fields, expected] of [
			[3, day(10), {}, day(3)],
			[3, day(10), { openedOn: day(-2) }, day(1)],
			[3, day(1), {}, day(1)],
			[0, day(10), {}, day(0)],
			[3, null, {}, day(3)],
			[null, day(10), {}, day(10)],
			[null, null, {}, null],
			[3, day(10), { expiresOn: day(5) }, day(5)],
			[3, day(10), { expiresOn: day(20) }, day(10)],
			[3, day(10), { expiresOn: null }, day(10)],
			[3, null, { expiresOn: null }, null],
			[null, null, { expiresOn: day(5) }, day(5)],
		] as const) {
			await prisma.stockItem.deleteMany();
			await prisma.product.updateMany({ data: { openedLifeDays: days } });
			const stockItemId = await receive('1', old);
			const { movement, stockItems } = await open({
				stockItemId,
				...fields,
			});
			const label = JSON.stringify([days, old, fields]);
			expect(movement.expiresOn, label).toBe(expected);
			expect(
				stockItems.find((i) => i.openedOn),
				label
			).toMatchObject({ quantity: '1', expiresOn: expected });
		}
	});

	it('refuses too much, a second opening, the future and missing fields', async () => {
		const { open, refused, rows, input, owner, cellar } = await setup();
		expect(await refused({ quantity: '4.001' })).toMatchObject({
			code: 'VALIDATION',
			reason: 'NOT_ENOUGH',
		});
		const opened = (await open()).stockItems.find((i) => i.openedOn)!;
		const before = await rows();
		for (const fields of [
			{ stockItemId: opened.id },
			{ stockItemId: undefined },
			{ stockItemId: uuidv7() },
			{ openedOn: day(1) },
			{ quantity: '0' },
			{ quantity: undefined },
			{ toLocationId: cellar },
			{ locationId: cellar },
			// Only open takes a day.
			{ type: 'consume', openedOn: day(0) },
		]) {
			expect(await refused(fields), JSON.stringify(fields)).toMatchObject(
				{ code: 'VALIDATION' }
			);
		}
		expect(
			errorOf(
				await gql(owner, BOOK, {
					input: input({
						type: 'receive',
						quantity: '1',
						openedOn: day(0),
					}),
				})
			)?.code
		).toBe('VALIDATION');
		expect(await rows()).toEqual(before);
	});

	it('a retry books once, another payload is refused', async () => {
		const { open, refused, rows } = await setup();
		const movementId = uuidv7();
		const first = await open({ movementId });
		expect((await open({ movementId })).movement).toEqual(first.movement);
		expect(await rows()).toHaveLength(2);
		for (const fields of [{ expiresOn: null }, { openedOn: day(-1) }]) {
			expect((await refused({ movementId, ...fields }))?.code).toBe(
				'VALIDATION'
			);
		}
		expect((await rows())[0]).toEqual(['1', day(3), day(0)]);
	});

	it('parallel openings never take more than the row holds', async () => {
		const { owner, input, row, rows } = await setup();
		const all = await Promise.all(
			Array.from({ length: 6 }, () =>
				gql(owner, BOOK, {
					input: input({
						type: 'open',
						stockItemId: row,
						quantity: '1',
					}),
				})
			)
		);
		expect(
			all.map((r) => errorOf(r)?.reason).filter((r) => r === 'NOT_ENOUGH')
		).toHaveLength(2);
		// One opened row, and the unopened one is used up.
		expect(await rows()).toEqual([['4', day(3), day(0)]]);
	});

	it('a unit is converted', async () => {
		const { open, rows, productId } = await setup();
		const unit = await prisma.productUnit.create({
			data: { productId, name: 'Pack', factor: '2' },
		});
		const { movement } = await open({
			unitId: unit.id,
			unitFactor: '2',
		});
		expect(movement).toMatchObject({ quantity: '2', unitName: 'Pack' });
		expect(await rows()).toEqual([
			['2', day(3), day(0)],
			['2', day(10), null],
		]);
	});

	it('a unit is rounded half up to 3 decimals, on both rows', async () => {
		const { open, rows, productId } = await setup();
		const unit = await prisma.productUnit.create({
			data: { productId, name: 'Spoon', factor: '0.333' },
		});
		// 1.5 * 0.333 = 0.4995
		const { movement } = await open({
			quantity: '1.5',
			unitId: unit.id,
			unitFactor: '0.333',
		});
		expect(movement.quantity).toBe('0.5');
		expect(await rows()).toEqual([
			['0.5', day(3), day(0)],
			['3.5', day(10), null],
		]);
	});

	it("today is the one of the space's time zone", async () => {
		// 00:30 on the 11th in Berlin.
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date('2027-01-10T23:30:00Z'));
		const { open, refused, rows } = await setup();
		await open();
		await open({ openedOn: '2027-01-11' });
		expect(await rows()).toEqual([
			['2', '2027-01-14', '2027-01-11'],
			['2', '2027-01-21', null],
		]);
		expect((await refused({ openedOn: '2027-01-12' }))?.code).toBe(
			'VALIDATION'
		);
	});

	it('receiving the same date does not join the opened row', async () => {
		const { open, receive, rows } = await setup();
		await open();
		await receive('5', day(3));
		expect(await rows()).toEqual([
			['1', day(3), day(0)],
			['5', day(3), null],
			['3', day(10), null],
		]);
	});

	it('consume takes opened amounts first, also after an earlier date', async () => {
		const { open, receive, book, rows } = await setup();
		await open();
		await receive('2', day(1));
		await book({ type: 'consume', quantity: '2' });
		expect(await rows()).toEqual([
			['1', day(1), null],
			['3', day(10), null],
		]);
	});

	it('consume by date takes the opened row of that date, then the unopened', async () => {
		const { open, receive, book, rows } = await setup();
		await open();
		await receive('2', day(3));
		await book({ type: 'consume', quantity: '2', expiresOn: day(3) });
		expect(await rows()).toEqual([
			['1', day(3), null],
			['3', day(10), null],
		]);
	});

	it('undated: consuming too much makes the unopened row negative', async () => {
		const { open, receive, book, rows } = await setup(null);
		await book({ type: 'empty', quantity: undefined });
		await open({ stockItemId: await receive('2', null) });
		await book({ type: 'consume', quantity: '3' });
		expect(await rows()).toEqual([['-1', null, null]]);
	});

	it('moving keeps the opening day, with and without a named row', async () => {
		const { open, book, cellar, owner, spaceId } = await setup();
		const opened = (await open({ quantity: '2' })).stockItems.find(
			(i) => i.openedOn
		)!;
		const move = { type: 'move', toLocationId: cellar };
		await book({ ...move, quantity: '1', stockItemId: opened.id });
		await book({ ...move, quantity: '2' });
		const items = await ok<Item[]>(owner, STOCK, { spaceId });
		expect(
			items.map((i) => [
				i.quantity,
				i.expiresOn,
				i.openedOn,
				i.location.id === cellar,
			])
		).toEqual([
			['2', day(3), day(0), true],
			['1', day(10), null, expect.any(Boolean)],
			['1', day(10), null, expect.any(Boolean)],
		]);
	});

	/// One pack, opened on the web; an offline phone still names its row.
	const openedMeanwhile = async () => {
		const s = await setup();
		await s.book({ type: 'consume', quantity: '3' });
		await s.open();
		return s;
	};
	const reviews = () =>
		prisma.stockItem.count({ where: { needsReview: true } });

	it('consume on the row of a pack opened meanwhile uses that pack up', async () => {
		const { book, rows, row, spaceId } = await openedMeanwhile();
		const movementId = uuidv7();
		const consume = () =>
			book({
				type: 'consume',
				quantity: '1',
				stockItemId: row,
				movementId,
			});
		const first = await consume();
		expect(first.movement).toMatchObject({ quantity: '-1' });
		expect(await rows()).toEqual([]);
		// The retry books nothing more.
		expect((await consume()).movement).toEqual(first.movement);
		expect(await rows()).toEqual([]);
		expect(await reviews()).toBe(0);
		expect(
			await prisma.movement.findMany({
				where: { spaceId, type: 'consume' },
				select: { stockItemId: true, quantity: true },
				orderBy: { createdAt: 'desc' },
				take: 1,
			})
		).toMatchObject([{ stockItemId: row }]);
		expect(await prisma.movement.count({ where: { spaceId } })).toBe(4);
	});

	it('move on that row takes the opened pack along with its dates', async () => {
		const { book, row, cellar, owner, spaceId } = await openedMeanwhile();
		const movementId = uuidv7();
		const move = () =>
			book({
				type: 'move',
				toLocationId: cellar,
				quantity: '1',
				stockItemId: row,
				movementId,
			});
		const { movement } = await move();
		expect(movement).toMatchObject({ quantity: '1' });
		await move();
		expect(await ok<Item[]>(owner, STOCK, { spaceId })).toMatchObject([
			{
				quantity: '1',
				expiresOn: day(3),
				openedOn: day(0),
				location: { id: cellar },
			},
		]);
		expect(await reviews()).toBe(0);
	});

	it('partly covered: the row first, then opened ones by date, then negative', async () => {
		const { book, open, rows, row, cellar } = await setup();
		await open({ openedOn: day(-1), expiresOn: day(5) });
		await open({ expiresOn: day(2) });
		// An opened one elsewhere stays out of it.
		const other = (await open({ expiresOn: day(4) })).stockItems.find(
			(i) => i.expiresOn === day(4)
		)!;
		await book({
			type: 'move',
			toLocationId: cellar,
			quantity: '1',
			stockItemId: other.id,
		});
		await book({ type: 'consume', quantity: '2', stockItemId: row });
		expect(await rows()).toEqual([
			['1', day(4), day(0)],
			['1', day(5), day(-1)],
		]);
		await book({ type: 'consume', quantity: '3', stockItemId: row });
		// 1 more was opened here, 2 are missing: at the named row.
		expect(await rows()).toEqual([
			['1', day(4), day(0)],
			['-2', day(10), null],
		]);
		expect(await reviews()).toBe(1);
	});

	it('a named opened row never takes from an unopened one', async () => {
		const { book, open, rows } = await setup();
		const opened = (await open()).stockItems.find((i) => i.openedOn)!;
		await book({
			type: 'consume',
			quantity: '2',
			stockItemId: opened.id,
		});
		expect(await rows()).toEqual([
			['-1', day(3), day(0)],
			['3', day(10), null],
		]);
	});

	it('an open racing a consume of the last pack leaves nothing behind', async () => {
		const { owner, input, book, rows, row } = await setup();
		await book({ type: 'consume', quantity: '3' });
		const send = (type: string) =>
			gql(owner, BOOK, {
				input: input({ type, stockItemId: row, quantity: '1' }),
			});
		const [opened, consumed] = await Promise.all([
			send('open'),
			send('consume'),
		]);
		expect(consumed.errors).toBeUndefined();
		// Whoever is first: opened and used up, or nothing left to open.
		if (opened.errors) expect(errorOf(opened)?.reason).toBe('NOT_ENOUGH');
		expect(await rows()).toEqual([]);
		expect(await reviews()).toBe(0);
	});

	it('counting and emptying act on the named row', async () => {
		const { open, book, rows } = await setup();
		const opened = (await open({ quantity: '2' })).stockItems.find(
			(i) => i.openedOn
		)!;
		await book({ type: 'adjust', quantity: '1', stockItemId: opened.id });
		expect(await rows()).toEqual([
			['1', day(3), day(0)],
			['2', day(10), null],
		]);
		await book({ type: 'empty', stockItemId: opened.id });
		expect(await rows()).toEqual([['2', day(10), null]]);
		// Without a row all of them.
		await open();
		await book({ type: 'empty' });
		expect(await rows()).toEqual([]);
	});

	it('leaves the stock total and the shopping list alone', async () => {
		const { owner, open, spaceId, productId } = await setup();
		const entry = () =>
			prisma.shoppingItem.findMany({
				where: { spaceId, checkedAt: null, removedAt: null },
			});
		// Below the minimum without an entry yet: opening does not write it.
		await prisma.productSpaceSetting.create({
			data: { spaceId, productId, minQuantity: '10' },
		});
		await open();
		expect(await entry()).toEqual([]);
		await prisma.productSpaceSetting.deleteMany();
		await ok(
			owner,
			`mutation ($spaceId: ID!, $productId: ID!) {
				markAlmostEmpty(spaceId: $spaceId, productId: $productId) { id }
			}`,
			{ spaceId, productId }
		);
		await prisma.shoppingSnooze.create({ data: { spaceId, productId } });
		const before = await entry();
		expect(before).toMatchObject([{ source: 'almostEmpty' }]);
		await open();
		expect(await entry()).toEqual(before);
		expect(await prisma.shoppingSnooze.count()).toBe(1);
		expect(
			await ok(
				owner,
				`query ($spaceId: ID!) { stockTotals(spaceId: $spaceId) { quantity } }`,
				{ spaceId }
			)
		).toEqual([{ quantity: '4' }]);
	});

	it('members and managers open, viewers and strangers do not', async () => {
		const { spaceId, input, row } = await setup();
		for (const [role, refusal] of [
			['viewer', 'A-FORBIDDEN'],
			[null, 'NOT_FOUND'],
			['member', undefined],
			['manager', undefined],
		] as const) {
			const who = await signUpAndSignIn(app, {
				email: `${role}@example.com`,
			});
			if (role) {
				await prisma.spaceGrant.create({
					data: { spaceId, userId: who.userId, role },
				});
			}
			const res = await gql(who, BOOK, {
				input: input({
					type: 'open',
					stockItemId: row,
					quantity: '1',
				}),
			});
			expect(errorOf(res)?.code, String(role)).toBe(refusal);
		}
	});

	it('changes brings both rows, the movement and the days', async () => {
		const { owner, open, spaceId } = await setup();
		type Changes = {
			cursor: string;
			movements: object[];
			stockItems: Item[];
			products: object[];
		};
		const { cursor } = await ok<Changes>(owner, CHANGES, { spaceId });
		await open({ quantity: '4' });
		const next = await ok<Changes>(owner, CHANGES, {
			spaceId,
			since: cursor,
		});
		expect(next.movements).toEqual([{ type: 'open' }]);
		expect(
			next.stockItems.map((i) => [i.quantity, i.openedOn]).sort()
		).toEqual([
			['0', null],
			['4', day(0)],
		]);
		expect(next.products).toEqual([{ openedLifeDays: 3 }]);
	});

	it('the digest mail uses the new date', async () => {
		const { open } = await setup();
		env.SMTP_HOST = 'smtp.invalid';
		mails.length = 0;
		// Past 7 o'clock in Berlin, whatever time the test runs at.
		const noon = new Date(`${day(0)}T12:00:00Z`);
		await runDigest(noon);
		expect(mails).toEqual([]);
		await open();
		await runDigest(noon);
		expect(mails).toHaveLength(1);
		const [y, m, d] = day(3).split('-');
		expect(mails[0]).toContain('1 cup');
		expect(mails[0]).toContain(`${d}.${m}.${y}`);
		expect(mails[0]).not.toContain('3 cup');
	});

	it('exports the opening day, the days and the booking', async () => {
		const { owner, open, spaceId } = await setup();
		await open();
		const csv = async (kind: string, locale: string) =>
			(
				await app.inject({
					method: 'GET',
					url: `/api/v1/spaces/${spaceId}/export/${kind}.csv?locale=${locale}`,
					headers: { authorization: `Bearer ${owner.token}` },
				})
			).body
				.trim()
				.split('\r\n');
		const [head, ...stock] = await csv('stock', 'en');
		expect(head).toMatch(/,Needs review,Opened on$/);
		expect(stock.sort()).toEqual([
			`Yoghurt,Fridge,1,cup,${day(3)},,${day(0)}`,
			`Yoghurt,Fridge,3,cup,${day(10)},,`,
		]);
		const products = await csv('products', 'de');
		expect(products[0]).toMatch(/;Haltbarkeit nach dem Öffnen in Tagen$/);
		expect(products[1]).toMatch(/;3$/);
		expect((await csv('movements', 'de')).join()).toContain(';Geöffnet;');
	});

	it('managers set the days of a product, 0 to 36500 or none', async () => {
		const { owner, spaceId, productId } = await setup();
		const set = (who: Auth, openedLifeDays: number | null, revision = 1) =>
			gql(who, UPDATE, {
				spaceId,
				id: productId,
				input: { openedLifeDays, revision },
			});
		for (const days of [-1, 36501]) {
			expect(errorOf(await set(owner, days))?.code).toBe('VALIDATION');
		}
		const member = await signUpAndSignIn(app, { email: 'm@example.com' });
		await prisma.spaceGrant.create({
			data: { spaceId, userId: member.userId, role: 'member' },
		});
		expect(errorOf(await set(member, 5))?.code).toBe('A-FORBIDDEN');
		expect((await set(owner, 0)).data?.updateProduct).toMatchObject({
			openedLifeDays: 0,
		});
		expect((await set(owner, null, 2)).data?.updateProduct).toMatchObject({
			openedLifeDays: null,
		});
		// A client that does not know the field leaves it alone.
		await set(owner, 7, 3);
		const kept = await ok(owner, UPDATE, {
			spaceId,
			id: productId,
			input: { name: 'Yogurt', revision: 4 },
		});
		expect(kept).toMatchObject({ openedLifeDays: 7 });
	});
});
