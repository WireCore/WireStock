import { readdirSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import * as mupdf from 'mupdf';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import prisma from '../src/database.js';
import { buildServer } from '../src/server.js';
import { underBookingLocks } from '../src/services/MinStockService.js';
import { correctRows } from '../src/services/StockService.js';
import { resetDb } from './helpers/db.js';
import { signUpAndSignIn } from './helpers/session.js';
import { uuidv7 } from './helpers/uuid.js';

// Some send dozens of requests.
vi.setConfig({ testTimeout: 30_000 });

const app = buildServer();
beforeEach(resetDb);

type Auth = { token: string; userId: string };
type Res = {
	data?: Record<string, unknown> | null;
	errors?: {
		message: string;
		extensions: {
			code: string;
			reason?: string;
			count?: { id: string; name: string };
		};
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
const errorOf = (res: Res) => {
	const e = res.errors?.[0]?.extensions;
	return e && [e.code, ...(e.reason ? [e.reason] : [])].join(' ');
};

const LINE = `{ product { id name } location { id } expected counted difference correction skipped
	rows { expiresOn openedOn expected counted correction }
	entries { id quantity unitName unitFactor unitQuantity user { name } expectedSeen } }`;
const SESSION = `{ id name status revision wholeSpace locations { name } locationIds
	countedLines totalLines differences startedBy { id } countedBy { name } closedAt lines ${LINE} }`;
const SHORT = '{ id status revision differences }';
const START = `mutation ($id: ID!, $spaceId: ID!, $locationIds: [ID!]!) {
	startCount(id: $id, spaceId: $spaceId, locationIds: $locationIds) ${SESSION} }`;
const COUNT = `mutation ($input: CountLineInput!) { countLine(input: $input) ${LINE} }`;
const GET = `query ($id: ID!) { countSession(id: $id) ${SESSION} }`;
const ALL = `query ($spaceId: ID!, $openOnly: Boolean) { countSessions(spaceId: $spaceId, openOnly: $openOnly) ${SHORT} }`;
const step = (name: string) =>
	`mutation ($id: ID!, $revision: Int!) { ${name}Count(id: $id, revision: $revision) ${SHORT} }`;
const BOOK = `mutation ($input: BookingInput!) { book(input: $input) { movement { id } stockItems { id quantity } } }`;
const MOVEMENTS = `query ($spaceId: ID!) { movements(spaceId: $spaceId) { type quantity countSessionId } }`;
const MERGE = `mutation ($spaceId: ID!, $keepId: ID!, $dropId: ID!) {
	mergeProducts(spaceId: $spaceId, keepId: $keepId, dropId: $dropId) { id } }`;

const CREATE = `mutation ($spaceId: ID!, $input: CreateProductInput!) {
	createProduct(spaceId: $spaceId, input: $input) { id } }`;
const PRODUCT = `query ($spaceId: ID!, $id: ID!) { product(spaceId: $spaceId, id: $id) { id } }`;
const DELETE = `mutation ($spaceId: ID!, $id: ID!) { deleteProduct(spaceId: $spaceId, id: $id, revision: 1) }`;
const PREVIEW = `query ($spaceId: ID!, $keepId: ID!, $dropId: ID!) {
	mergePreview(spaceId: $spaceId, keepId: $keepId, dropId: $dropId) { keep { stock } } }`;

type Row = {
	expiresOn: string | null;
	openedOn: string | null;
	expected: string;
	counted: string | null;
	correction: string;
};
type Line = {
	product: { id: string; name: string };
	location: { id: string };
	expected: string | null;
	counted: string | null;
	difference: string | null;
	correction: string | null;
	skipped: string | null;
	rows: Row[];
	entries: { id: string; quantity: string; user: { name: string } }[];
};
type Session = {
	id: string;
	name: string;
	status: string;
	revision: number;
	wholeSpace: boolean;
	locationIds: string[];
	countedLines: number;
	totalLines: number;
	differences: number;
	lines: Line[];
};

/// Minutes from now (negative: ago), as a phone would send it.
const at = (minutes: number) =>
	new Date(Date.now() + minutes * 60_000).toISOString();

async function setup(modules = ['inventory', 'units', 'expiry']) {
	const owner = await signUpAndSignIn(app, { email: 'owner@example.com' });
	const space = await prisma.space.create({
		data: {
			ownerUserId: owner.userId,
			name: 'Lager Nord',
			mode: 'business',
			modules,
		},
	});
	const place = async (name: string, parentId?: string, movable = false) =>
		(
			await prisma.location.create({
				data: {
					spaceId: space.id,
					name,
					type: 'shelf',
					parentId,
					movable,
				},
			})
		).id;
	const product = async (name: string, units: object[] = []) =>
		(
			await prisma.product.create({
				data: {
					ownerUserId: owner.userId,
					name,
					searchText: name.toLowerCase(),
					units: { create: units as never },
				},
			})
		).id;
	const shelf = await place('Regal 1');
	const other = await place('Regal 2');
	const screws = await product('Schrauben');
	const booking = (
		type: string,
		quantity: string | undefined,
		input: object = {}
	) => ({
		movementId: uuidv7(),
		spaceId: space.id,
		locationId: shelf,
		productId: screws,
		type,
		quantity,
		...input,
	});
	const book = (...args: Parameters<typeof booking>) =>
		ok<{ stockItems: { id: string; quantity: string }[] }>(owner, BOOK, {
			input: booking(...args),
		});
	/// A session that has been running for an hour.
	const start = async (locationIds = [shelf], id = randomUUID()) => {
		const session = await ok<Session>(owner, START, {
			id,
			spaceId: space.id,
			locationIds,
		});
		await prisma.countSession.update({
			where: { id },
			data: { startedAt: new Date(at(-60)) },
		});
		return session;
	};
	const countInput = (
		countId: string,
		quantity: string | undefined,
		input: object = {}
	) => ({
		id: uuidv7(),
		countId,
		productId: screws,
		locationId: shelf,
		quantity,
		...input,
	});
	const count = (...args: Parameters<typeof countInput>) =>
		ok<Line>(owner, COUNT, { input: countInput(...args) });
	const get = (id: string) => ok<Session>(owner, GET, { id });
	const run = async (name: string, id: string, revision?: number) =>
		ok<Session>(owner, step(name), {
			id,
			revision: revision ?? (await get(id)).revision,
		});
	const close = async (id: string) => {
		await run('submit', id);
		return run('close', id);
	};
	/// The rows of a product at the shelf that hold something.
	const stock = async (productId = screws, locationId = shelf) =>
		(
			await prisma.stockItem.findMany({
				where: { productId, locationId, quantity: { not: 0 } },
				orderBy: [{ openedOn: 'desc' }, { expiresOn: 'asc' }],
			})
		).map((r) => r.quantity.toNumber());
	const guest = async (role: 'viewer' | 'member' | 'manager') => {
		const user = await signUpAndSignIn(app, {
			email: `${role}@example.com`,
		});
		await prisma.spaceGrant.create({
			data: { spaceId: space.id, userId: user.userId, role },
		});
		return user;
	};
	const corrections = async () =>
		(
			await prisma.movement.findMany({
				where: { countSessionId: { not: null } },
				orderBy: { seq: 'asc' },
			})
		).map((m) => m.quantity!.toNumber());
	return {
		owner,
		spaceId: space.id,
		place,
		product,
		shelf,
		other,
		screws,
		booking,
		book,
		start,
		countInput,
		count,
		get,
		run,
		close,
		stock,
		guest,
		corrections,
	};
}

describe('the right stock after closing', () => {
	it('with bookings before and after the count', async () => {
		const t = await setup();
		await t.book('receive', '10');
		const { id } = await t.start();
		await t.book('consume', '1');
		expect(await t.count(id, '7')).toMatchObject({
			expected: '9',
			counted: '7',
			difference: '-2',
			correction: '-2',
			skipped: null,
		});
		await t.book('consume', '3');
		await t.book('receive', '5');
		expect((await t.get(id)).lines[0]).toMatchObject({
			expected: '9',
			difference: '-2',
		});
		await t.run('submit', id);
		await t.book('consume', '1');
		await t.run('close', id);
		// 7 on the shelf, then -3 +5 -1.
		expect(await t.stock()).toEqual([8]);
		expect(await t.corrections()).toEqual([-2]);
		await t.book('consume', '1');
		expect(await t.stock()).toEqual([7]);
		const [last, correction] = await ok<
			{ type: string; quantity: string; countSessionId: string }[]
		>(t.owner, MOVEMENTS, { spaceId: t.spaceId });
		expect(last).toMatchObject({ countSessionId: null });
		expect(correction).toEqual({
			type: 'adjust',
			quantity: '-2',
			countSessionId: id,
		});
	});

	it('with moves in and out, opened packs and a moved row in between', async () => {
		const t = await setup();
		await t.book('receive', '10');
		await t.book('receive', '4', { locationId: t.other });
		const { id } = await t.start();
		const {
			stockItems: [row],
		} = await t.book('receive', '2');
		await t.count(id, '13');
		await t.book('move', '3', { toLocationId: t.other });
		await t.book('move', '1', {
			locationId: t.other,
			toLocationId: t.shelf,
		});
		await t.book('open', '2', { stockItemId: row!.id });
		expect((await t.get(id)).lines[0]).toMatchObject({
			expected: '12',
			correction: '1',
		});
		await t.close(id);
		expect((await t.stock()).reduce((a, b) => a + b)).toBe(11);
		expect(await t.stock(t.screws, t.other)).toEqual([6]);
	});

	it('when a booking and the count arrive late, in any order', async () => {
		const t = await setup();
		await t.book('receive', '10', { occurredAt: at(-50) });
		const { id } = await t.start();
		// On the shelf: 10, -2 (at -40), counted 8 (at -30), -1 (at -20).
		await t.book('consume', '1', { occurredAt: at(-20) });
		expect(await t.count(id, '8', { countedAt: at(-30) })).toMatchObject({
			expected: '10',
			difference: '-2',
		});
		await t.book('consume', '2', { occurredAt: at(-40) });
		expect((await t.get(id)).lines[0]).toMatchObject({
			expected: '8',
			difference: '0',
		});
		await t.close(id);
		expect(await t.stock()).toEqual([7]);
		expect(await t.corrections()).toEqual([]);
	});

	it('when a booking made before the count arrives after closing', async () => {
		const t = await setup();
		await t.book('receive', '10', { occurredAt: at(-50) });
		const { id } = await t.start();
		await t.count(id, '8', { countedAt: at(-30) });
		await t.close(id);
		expect(await t.stock()).toEqual([8]);
		const late = t.booking('consume', '2', { occurredAt: at(-40) });
		// The answer of the booking has the right stock already; a retry
		// changes nothing.
		for (let i = 0; i < 2; i++)
			expect(await ok(t.owner, BOOK, { input: late })).toMatchObject({
				stockItems: [{ quantity: '8' }],
			});
		expect(await t.corrections()).toEqual([-2, 2]);
		// Made after the count: it counts.
		await t.book('consume', '1', { occurredAt: at(-20) });
		expect(await t.stock()).toEqual([7]);
		// A late receipt and a late move of both places.
		await t.book('receive', '6', { occurredAt: at(-35) });
		await t.book('move', '3', {
			occurredAt: at(-35),
			toLocationId: t.other,
		});
		expect(await t.stock()).toEqual([7]);
		expect(await t.stock(t.screws, t.other)).toEqual([3]);
		// The next count starts from the right amount.
		const next = await t.start();
		expect(next.lines[0]).toMatchObject({ expected: '7' });
	});

	it('when an old booking arrives while the next count runs', async () => {
		const t = await setup();
		await t.book('receive', '10', { occurredAt: at(-55) });
		const first = await t.start();
		await t.count(first.id, '8', { countedAt: at(-50) });
		await t.close(first.id);
		await prisma.movement.updateMany({
			where: { countSessionId: first.id },
			data: { occurredAt: new Date(at(-45)) },
		});
		const { id } = await t.start();
		await t.count(id, '5', { countedAt: at(-30) });
		await t.book('consume', '2', { occurredAt: at(-52) });
		await t.close(id);
		expect(await t.stock()).toEqual([5]);
	});

	it('for any order of arrival', async () => {
		const t = await setup();
		// A small generator with a seed, so a failure can be repeated.
		let seed = 7;
		const random = (n: number) =>
			(seed = (seed * 1103515245 + 12345) % 2147483648) % n;
		for (let round = 0; round < 12; round++) {
			const productId = await t.product(`P${round}`);
			await t.book('receive', '50', {
				productId,
				occurredAt: at(-59),
			});
			const { id } = await t.start();
			// The shelf lacks some that nobody booked.
			let onShelf = 50 - random(5);
			const arriving: (() => Promise<unknown>)[] = [];
			const countAt = 1 + random(5);
			for (let i = 0; i < 7; i++) {
				const time = at(-50 + i * 5);
				if (i === countAt) {
					const counted = String(onShelf);
					arriving.push(() =>
						t.count(id, counted, { productId, countedAt: time })
					);
					continue;
				}
				const quantity = 1 + random(6);
				const type = random(2) ? 'receive' : 'consume';
				onShelf += type === 'receive' ? quantity : -quantity;
				arriving.push(() =>
					t.book(type, String(quantity), {
						productId,
						occurredAt: time,
					})
				);
			}
			for (let i = arriving.length - 1; i > 0; i--) {
				const j = random(i + 1);
				[arriving[i], arriving[j]] = [arriving[j]!, arriving[i]!];
			}
			// Closed at once after the count, or some time later.
			let left = random(3);
			let counted = false;
			let closed = false;
			for (const arrive of arriving) {
				await arrive();
				counted ||=
					(await prisma.countEntry.count({
						where: { sessionId: id },
					})) > 0;
				if (counted && !closed && left-- === 0) {
					await t.close(id);
					closed = true;
				}
			}
			if (!closed) await t.close(id);
			expect([round, ...(await t.stock(productId))]).toEqual([
				round,
				onShelf,
			]);
		}
	});

	it('for every kind of booking, with the count or bookings late', async () => {
		const t = await setup();
		let seed = 11;
		const random = (n: number) =>
			(seed = (seed * 1103515245 + 12345) % 2147483648) % n;
		for (let round = 0; round < 24; round++) {
			// By hand means "now", so only the count itself comes late there.
			const byHand = round % 2 === 0;
			const productId = await t.product(`P${round}`);
			const { stockItems } = await t.book('receive', '50', {
				productId,
				occurredAt: at(-59),
			});
			const row = { productId, stockItemId: stockItems[0]!.id };
			const { id } = await t.start();
			let here = 50 - random(5);
			let there = 0;
			const arriving: (() => Promise<unknown>)[] = [];
			let countIndex = 0;
			const countAt = random(7);
			for (let i = 0; i < 8; i++) {
				const occurredAt = at(-50 + i * 5);
				if (i === countAt) {
					const counted = String(here);
					countIndex = arriving.length;
					arriving.push(() =>
						t.count(id, counted, {
							productId,
							countedAt: occurredAt,
						})
					);
					continue;
				}
				const n = 1 + random(4);
				let quantity: string | undefined = String(n);
				let type = ['receive', 'consume', 'move', 'open'][random(4)]!;
				let input: object = { productId };
				if (byHand && random(4) === 0) {
					// Opened packs would be a second row.
					type = random(2) ? 'adjust' : 'empty';
					if (type === 'empty') {
						quantity = undefined;
						here = 0;
					} else {
						here = 30 + n;
						quantity = String(here);
						input = row;
					}
				} else if (type === 'receive') here += n;
				else if (byHand && here < n) continue;
				else if (type === 'open') {
					if (byHand) continue;
					input = row;
				} else {
					here -= n;
					if (type === 'move') {
						there += n;
						input = { productId, toLocationId: t.other };
					}
				}
				const [book, amount, more] = [type, quantity, input];
				arriving.push(() =>
					t.book(book, amount, { ...more, occurredAt })
				);
			}
			if (byHand) {
				const [count] = arriving.splice(countIndex, 1);
				arriving.splice(random(arriving.length + 1), 0, count!);
			} else
				for (let i = arriving.length - 1; i > 0; i--) {
					const j = random(i + 1);
					[arriving[i], arriving[j]] = [arriving[j]!, arriving[i]!];
				}
			let left = random(3);
			let counted = false;
			let closed = false;
			for (const arrive of arriving) {
				await arrive();
				counted ||=
					(await prisma.countEntry.count({
						where: { sessionId: id },
					})) > 0;
				if (counted && !closed && left-- === 0) {
					await t.close(id);
					closed = true;
				}
			}
			if (!closed) await t.close(id);
			const sum = (all: number[]) => all.reduce((a, b) => a + b, 0);
			expect([
				round,
				sum(await t.stock(productId)),
				sum(await t.stock(productId, t.other)),
			]).toEqual([round, here, there]);
		}
	}, 60_000);

	it('leaves a row alone that was counted by hand after the count', async () => {
		const t = await setup();
		const {
			stockItems: [row],
		} = await t.book('receive', '10');
		const { id } = await t.start();
		await t.count(id, '8');
		await t.book('adjust', '8', { stockItemId: row!.id });
		expect((await t.get(id)).lines[0]).toMatchObject({
			expected: '10',
			difference: '-2',
			correction: '0',
			skipped: 'COUNTED_LATER',
		});
		await t.close(id);
		expect(await t.stock()).toEqual([8]);
	});

	it('takes what a count by hand did for one of several rows off the sum', async () => {
		const t = await setup();
		await t.book('receive', '5', { expiresOn: '2027-01-01' });
		const { stockItems } = await t.book('receive', '5', {
			expiresOn: '2027-02-01',
		});
		const { id } = await t.start();
		await t.count(id, '7');
		await t.book('adjust', '3', { stockItemId: stockItems[0]!.id });
		expect((await t.get(id)).lines[0]).toMatchObject({
			difference: '-3',
			correction: '-1',
			skipped: 'COUNTED_LATER',
		});
		await t.close(id);
		expect(await t.stock()).toEqual([3, 4]);
	});

	it.each([
		['empty', [['receive', '3'], ['empty']]],
		[
			'adjust',
			[
				['adjust', '5'],
				['consume', '5'],
			],
		],
	] as [string, [string, string?][]][])(
		'keeps a count by hand (%s) also when the row is at 0 again',
		async (_, bookings) => {
			const t = await setup();
			const { id } = await t.start();
			await t.count(id, '5');
			for (const [type, quantity] of bookings)
				await t.book(type, quantity);
			await t.close(id);
			expect(await t.stock()).toEqual([]);
			expect((await t.get(id)).lines[0]).toMatchObject({
				difference: '5',
				correction: '0',
				skipped: 'COUNTED_LATER',
			});
		}
	);

	it('never makes a row negative, and says what is left', async () => {
		const t = await setup();
		await t.book('receive', '10');
		const { id } = await t.start();
		await t.count(id, '2');
		await t.book('consume', '5');
		await t.close(id);
		expect(await t.stock()).toEqual([]);
		const { lines, differences } = await t.get(id);
		expect(differences).toBe(1);
		expect(lines[0]).toMatchObject({
			expected: '10',
			counted: '2',
			difference: '-8',
			correction: '-5',
			skipped: 'NEGATIVE',
		});
	});

	it('brings a negative stock up and clears the mark for review', async () => {
		const t = await setup();
		await t.book('consume', '20');
		const nails = await t.product('Nägel');
		await t.book('consume', '3', { productId: nails });
		await t.book('receive', '5', { productId: nails });
		const { id } = await t.start();
		await t.count(id, '85');
		// No difference, but the mark goes.
		await t.count(id, '2', { productId: nails });
		await t.close(id);
		expect(await t.stock()).toEqual([85]);
		expect(await t.corrections()).toEqual([105]);
		expect(
			await prisma.stockItem.count({ where: { needsReview: true } })
		).toBe(0);
	});
});

describe('rows of a line', () => {
	const jan = { expiresOn: '2027-01-01' };
	const feb = { expiresOn: '2027-02-01' };
	async function dated() {
		const t = await setup();
		await t.book('receive', '5', jan);
		await t.book('receive', '5', feb);
		const { stockItems } = await t.book('receive', '2');
		return { ...t, undated: stockItems.at(0)! };
	}

	it('count one by one, also after bookings that took several rows', async () => {
		const t = await dated();
		const { id } = await t.start();
		const line = await t.count(id, undefined, {
			rows: [
				{ ...jan, quantity: '5' },
				{ ...feb, quantity: '4' },
				// Found: a date the stock did not know.
				{ expiresOn: '2027-03-01', quantity: '1' },
			],
		});
		expect(line).toMatchObject({
			expected: '10',
			counted: '10',
			difference: '0',
		});
		// Takes 5 of January and 1 of February.
		await t.book('consume', '6');
		expect((await t.get(id)).differences).toBe(1);
		await t.close(id);
		const rows = (await t.get(id)).lines[0]!.rows;
		expect(rows.map((r) => [r.expiresOn, r.expected, r.counted])).toEqual([
			['2027-01-01', '5', '5'],
			['2027-02-01', '5', '4'],
			['2027-03-01', '0', '1'],
			// Not counted, so not changed.
			[null, '2', null],
		]);
		const left = await prisma.stockItem.findMany({
			where: { productId: t.screws, quantity: { not: 0 } },
		});
		expect(
			Object.fromEntries(
				left.map((r) => [
					r.expiresOn?.toISOString().slice(0, 10) ?? '',
					r.quantity.toNumber(),
				])
			)
		).toEqual({ '2027-02-01': 3, '2027-03-01': 1, '': 2 });
	});

	it('take what is missing in one from the other counted ones', async () => {
		const t = await setup();
		await t.book('receive', '5', jan);
		await t.book('receive', '5', feb);
		await t.book('receive', '9');
		const { id } = await t.start();
		const rows = [
			{ ...jan, quantity: '0' },
			{ ...feb, quantity: '5' },
		];
		await t.count(id, undefined, { rows });
		// Books them off January, the shelf had February only.
		await t.book('consume', '3');
		expect((await t.get(id)).lines[0]).toMatchObject({
			difference: '-5',
			correction: '-5',
			skipped: null,
		});
		await t.close(id);
		// Undated ones were not counted.
		expect((await t.stock()).sort()).toEqual([2, 9]);
	});

	it('say what no counted row can give', async () => {
		const t = await setup();
		await t.book('receive', '5', jan);
		await t.book('receive', '5', feb);
		const { id } = await t.start();
		await t.count(id, undefined, {
			rows: [
				{ ...jan, quantity: '0' },
				{ ...feb, quantity: '2' },
			],
		});
		await t.book('consume', '6');
		expect((await t.get(id)).lines[0]).toMatchObject({
			difference: '-8',
			correction: '-4',
			skipped: 'NEGATIVE',
		});
		await t.close(id);
		expect(await t.stock()).toEqual([]);
	});

	it('as a sum: less comes off like a booking, more goes to the earliest date', async () => {
		const t = await dated();
		const { id } = await t.start();
		await t.count(id, '6');
		await t.close(id);
		expect(await t.stock()).toEqual([2, 4]);
		const next = await t.start();
		await t.count(next.id, '9');
		await t.close(next.id);
		expect(await t.stock()).toEqual([2, 7]);
	});

	it('opened packs keep their own amount', async () => {
		const t = await dated();
		const row = await prisma.stockItem.findFirstOrThrow({
			where: { productId: t.screws, expiresOn: new Date('2027-01-01') },
		});
		await t.book('open', '1', { stockItemId: row.id });
		const { id, lines } = await t.start();
		const opened = lines[0]!.rows.find((r) => r.openedOn)!;
		expect(opened).toMatchObject({ expected: '1', ...jan });
		await t.count(id, undefined, {
			rows: [
				{ ...jan, openedOn: opened.openedOn, quantity: '0.5' },
				{ ...jan, quantity: '4' },
			],
		});
		await t.close(id);
		expect(await t.corrections()).toEqual([-0.5]);
	});

	it('a late opening does not undo itself where a sum was counted', async () => {
		const t = await setup();
		const {
			stockItems: [row],
		} = await t.book('receive', '10', { occurredAt: at(-50) });
		const { id } = await t.start();
		await t.count(id, '10', { countedAt: at(-30) });
		await t.close(id);
		await t.book('open', '2', {
			stockItemId: row!.id,
			occurredAt: at(-40),
		});
		expect(await t.stock()).toEqual([2, 8]);
	});
});

describe('counting', () => {
	it('lets the later count win and keeps the earlier one', async () => {
		const t = await setup();
		await t.book('receive', '10', { occurredAt: at(-50) });
		const member = await t.guest('member');
		const { id } = await t.start();
		await t.count(id, '9', { countedAt: at(-10) });
		const input = t.countInput(id, '4', {
			countedAt: at(-20),
			expectedSeen: '11',
		});
		const line = await ok<Line>(member, COUNT, { input });
		expect(line).toMatchObject({
			counted: '9',
			entries: [
				{ quantity: '9', user: { name: 'owner@example.com' } },
				{
					quantity: '4',
					user: { name: 'member@example.com' },
					expectedSeen: '11',
				},
			],
		});
		await t.count(id, '10');
		expect(await t.get(id)).toMatchObject({
			countedLines: 1,
			totalLines: 1,
			differences: 0,
			countedBy: [
				{ name: 'owner@example.com' },
				{ name: 'member@example.com' },
			],
		});
	});

	it('takes units with the factor the person saw', async () => {
		const t = await setup();
		const nails = await t.product('Nägel', [
			{ name: 'Karton', factor: 120 },
		]);
		const { id: unitId } = await prisma.productUnit.findFirstOrThrow();
		await t.book('receive', '250', { productId: nails });
		const { id } = await t.start();
		const unit = { productId: nails, unitId, unitFactor: '100' };
		expect(await t.count(id, '2.5', unit)).toMatchObject({
			counted: '250',
			difference: '0',
			entries: [
				{ unitName: 'Karton', unitFactor: '100', unitQuantity: '2.5' },
			],
		});
		expect(
			await t.count(id, '2', { productId: nails, unitId })
		).toMatchObject({ counted: '240', difference: '-10' });
		await prisma.productUnit.deleteMany();
		expect(await t.count(id, '3', unit)).toMatchObject({
			counted: '300',
			entries: [{ unitName: null, unitQuantity: null }, {}, {}],
		});
		const gone = await gql(t.owner, COUNT, {
			input: t.countInput(id, '3', { productId: nails, unitId }),
		});
		expect(errorOf(gone)).toBe('VALIDATION');
	});

	it('adds a product found on the shelf, expected 0', async () => {
		const t = await setup();
		const { id } = await t.start();
		expect(await t.count(id, '3')).toMatchObject({
			expected: '0',
			difference: '3',
		});
		await t.close(id);
		expect(await t.stock()).toEqual([3]);
	});

	it('leaves what nobody counted, and names it in the result', async () => {
		const t = await setup();
		await t.book('receive', '10');
		const nails = await t.product('Nägel');
		await t.book('receive', '4', { productId: nails });
		const { id } = await t.start();
		await t.count(id, '10');
		await t.close(id);
		await t.book('consume', '1', { productId: nails });
		const closed = await t.get(id);
		expect(closed).toMatchObject({ countedLines: 1, totalLines: 2 });
		expect(closed.lines).toMatchObject([
			{ product: { name: 'Nägel' }, expected: null, counted: null },
			{ product: { name: 'Schrauben' }, expected: '10', counted: '10' },
		]);
		expect(await t.stock(nails)).toEqual([3]);
	});

	it('refuses what makes no sense', async () => {
		const t = await setup();
		const { id } = await t.start();
		const rows = [{ quantity: '1' }];
		for (const [quantity, input, error] of [
			[undefined, {}, 'VALIDATION'],
			['1', { rows }, 'VALIDATION'],
			['-1', {}, 'VALIDATION'],
			[undefined, { rows: [] }, 'VALIDATION'],
			[undefined, { rows: [...rows, ...rows] }, 'VALIDATION'],
			[
				undefined,
				{
					rows: [
						{ quantity: '999999999999999' },
						{
							expiresOn: '2027-01-01',
							quantity: '999999999999999',
						},
					],
				},
				'VALIDATION',
			],
			['1', { id: 'x' }, 'VALIDATION'],
			['1', { unitFactor: '2' }, 'VALIDATION'],
			['1', { locationId: t.other }, 'VALIDATION COUNT_PLACE'],
			['1', { productId: randomUUID() }, 'NOT_FOUND'],
			['1', { countId: randomUUID() }, 'NOT_FOUND'],
		] as const) {
			const res = await gql(t.owner, COUNT, {
				input: t.countInput(id, quantity, input),
			});
			expect([input, errorOf(res)]).toEqual([input, error]);
		}
		expect(await prisma.countEntry.count()).toBe(0);
	});

	it('takes a count made before the submit, and the check is asked again', async () => {
		const t = await setup();
		await t.book('receive', '10', { occurredAt: at(-50) });
		const { id } = await t.start();
		const { revision } = await t.run('submit', id);
		const late = await gql(t.owner, COUNT, {
			input: t.countInput(id, '9'),
		});
		expect(errorOf(late)).toBe('VALIDATION COUNT_SUBMITTED');
		await t.count(id, '9', { countedAt: at(-5) });
		const stale = await gql(t.owner, step('close'), { id, revision });
		expect(errorOf(stale)).toBe('CONFLICT');
		await t.run('close', id);
		expect(await t.stock()).toEqual([9]);
		const closed = await gql(t.owner, COUNT, {
			input: t.countInput(id, '9', { countedAt: at(-5) }),
		});
		expect(errorOf(closed)).toBe('VALIDATION COUNT_CLOSED');
	});
});

describe('a product that was created at the shelf', () => {
	const create = async (auth: Auth, spaceId: string, name: string) =>
		(
			await ok<{ id: string }>(auth, CREATE, {
				spaceId,
				input: { name },
			})
		).id;
	/// What the server answers to reading, counting and booking a product.
	async function tries(
		t: Awaited<ReturnType<typeof setup>>,
		auth: Auth,
		countId: string,
		productId: string
	) {
		const answers = [
			await gql(auth, PRODUCT, { spaceId: t.spaceId, id: productId }),
			await gql(auth, COUNT, {
				input: t.countInput(countId, '3', { productId }),
			}),
			await gql(auth, BOOK, {
				input: t.booking('receive', '3', { productId }),
			}),
		];
		return answers.map((a) => errorOf(a) ?? 'ok');
	}
	const NO = ['NOT_FOUND', 'NOT_FOUND', 'NOT_FOUND'];

	it('is seen, counted and booked by the member who created it', async () => {
		const t = await setup();
		const { id } = await t.start();
		const member = await t.guest('member');
		const own = await create(member, t.spaceId, 'Winkel');
		expect(await tries(t, member, id, own)).toEqual(['ok', 'ok', 'ok']);
		// Each of them without the other, which makes it visible for everybody.
		const booked = await create(member, t.spaceId, 'Haken');
		await ok(member, BOOK, {
			input: t.booking('receive', '3', { productId: booked }),
		});
	});

	it('is nothing for others, and gives no other product', async () => {
		const t = await setup();
		const { id } = await t.start();
		const member = await t.guest('member');
		const second = await signUpAndSignIn(app, { email: 'two@example.com' });
		await prisma.spaceGrant.create({
			data: {
				spaceId: t.spaceId,
				userId: second.userId,
				role: 'member',
			},
		});
		const own = await create(member, t.spaceId, 'Winkel');
		expect(await tries(t, second, id, own)).toEqual(NO);
		const ofOwner = await create(t.owner, t.spaceId, 'Haken');
		expect(await tries(t, member, id, ofOwner)).toEqual(NO);
		// Of the member's own catalog.
		const home = await prisma.space.create({
			data: {
				ownerUserId: member.userId,
				name: 'Zuhause',
				mode: 'household',
				modules: [],
			},
		});
		const elsewhere = await create(member, home.id, 'Milch');
		expect(await tries(t, member, id, elsewhere)).toEqual(NO);
		// Only looking since.
		await prisma.spaceGrant.updateMany({
			where: { userId: member.userId },
			data: { role: 'viewer' },
		});
		expect(await tries(t, member, id, own)).toEqual([
			'NOT_FOUND',
			'A-FORBIDDEN',
			'A-FORBIDDEN',
		]);
	});

	it('that was deleted is gone for those who saw it, unknown for others', async () => {
		const t = await setup();
		const { id } = await t.start();
		const member = await t.guest('member');
		const own = await create(member, t.spaceId, 'Winkel');
		const hidden = await create(t.owner, t.spaceId, 'Haken');
		for (const productId of [own, hidden])
			await ok(t.owner, DELETE, { spaceId: t.spaceId, id: productId });
		const count = async (auth: Auth, productId: string) =>
			errorOf(
				await gql(auth, COUNT, {
					input: t.countInput(id, '3', { productId }),
				})
			);
		expect(await count(member, own)).toBe('VALIDATION PRODUCT_GONE');
		expect(await count(member, hidden)).toBe('NOT_FOUND');
		expect(await count(member, randomUUID())).toBe('NOT_FOUND');
		expect(await count(t.owner, hidden)).toBe('VALIDATION PRODUCT_GONE');
		const stranger = await signUpAndSignIn(app, {
			email: 'eve@example.com',
		});
		expect(await count(stranger, own)).toBe('NOT_FOUND');
		// Merged into one the member does not see.
		const merged = await create(member, t.spaceId, 'Schelle');
		const kept = await create(t.owner, t.spaceId, 'Schellen');
		await ok(t.owner, MERGE, {
			spaceId: t.spaceId,
			keepId: kept,
			dropId: merged,
		});
		expect(await count(member, merged)).toBe('NOT_FOUND');
	});
});

it('gives only the counted lines when asked to', async () => {
	const t = await setup();
	await t.book('receive', '10');
	const nails = await t.product('Nägel');
	await t.book('receive', '4', { productId: nails });
	const { id } = await t.start();
	await t.count(id, '0');
	const names = async (args: string) =>
		(
			await ok<{ totalLines: number; lines: Line[] }>(
				t.owner,
				`query ($id: ID!) { countSession(id: $id) { totalLines lines${args} { product { id name } } } }`,
				{ id }
			)
		).lines.map((l) => l.product.name);
	expect(await names('')).toEqual(['Nägel', 'Schrauben']);
	expect(await names('(countedOnly: true)')).toEqual(['Schrauben']);
});

describe('a phone whose clock is wrong', () => {
	/// Its clock shows `off` minutes too many.
	const phone = (off: number) => (minutes: number) => ({
		time: at(minutes + off),
		sentAt: at(off),
	});

	it.each([-5, 5, -100_000])(
		'by %s minutes books and counts at the right time',
		async (off) => {
			const t = await setup();
			await t.book('receive', '10', { occurredAt: at(-50) });
			const { id } = await t.start();
			await t.count(id, '8', { countedAt: at(-3) });
			const clock = phone(off);
			const sent = (minutes: number) => {
				const { time, sentAt } = clock(minutes);
				return { occurredAt: time, sentAt };
			};
			// After the count, then before it.
			await t.book('consume', '3', sent(-1));
			await t.book('consume', '1', sent(-6));
			expect((await t.get(id)).lines[0]).toMatchObject({
				expected: '9',
				difference: '-1',
			});
			await t.close(id);
			expect(await t.stock()).toEqual([5]);
			await t.book('consume', '1', sent(-1));
			expect(await t.stock()).toEqual([4]);

			const next = await t.start();
			const { time: countedAt, sentAt } = clock(-10);
			await t.count(next.id, '9', { countedAt, sentAt });
			const { countedAt: stored } =
				await prisma.countEntry.findFirstOrThrow({
					where: { sessionId: next.id },
				});
			expect(
				Math.abs(stored.getTime() - Date.parse(at(-10)))
			).toBeLessThan(20_000);
		}
	);

	it('a retry with a new sentAt does nothing', async () => {
		const t = await setup();
		await t.book('receive', '10', { occurredAt: at(-50) });
		const { id } = await t.start();
		const booking = t.booking('consume', '1', { occurredAt: at(-9) });
		const counted = t.countInput(id, '9', { countedAt: at(-8) });
		for (const sentAt of [at(-5), at(-4), undefined]) {
			await ok(t.owner, BOOK, { input: { ...booking, sentAt } });
			await ok(t.owner, COUNT, { input: { ...counted, sentAt } });
		}
		expect(await t.stock()).toEqual([9]);
		expect((await t.get(id)).lines[0]!.entries).toHaveLength(1);
		// Without a time of its own there is nothing to shift.
		await t.book('consume', '1', { sentAt: at(-500) });
		expect(await t.stock()).toEqual([8]);
	});
});

describe('a check-off of the shopping list that arrives late', () => {
	const CHECK = `mutation ($input: CheckShoppingItemInput!) {
		checkShoppingItem(input: $input) { id bookedStockItems { id quantity } } }`;

	it('counts against the count from the moment it was confirmed', async () => {
		const t = await setup();
		await t.book('receive', '10', { occurredAt: at(-50) });
		const { id } = await t.start();
		await t.count(id, '12', { countedAt: at(-10) });
		// Its clock shows an hour too many.
		const off = 60;
		const checkOff = async (minutes: number) => {
			const item = await prisma.shoppingItem.create({
				data: {
					id: randomUUID(),
					spaceId: t.spaceId,
					productId: t.screws,
					name: 'Schrauben',
					createdById: t.owner.userId,
				},
			});
			const receive = {
				movementId: uuidv7(),
				locationId: t.shelf,
				quantity: '2',
				occurredAt: at(minutes + off),
			};
			// A retry has another `sentAt` and books nothing again.
			for (const sentAt of [at(off), at(off + 1)]) {
				const { bookedStockItems } = await ok<{
					bookedStockItems: { quantity: string }[];
				}>(t.owner, CHECK, {
					input: { id: item.id, receive: { ...receive, sentAt } },
				});
				expect(bookedStockItems).toHaveLength(1);
			}
		};
		// Before the count: the counted amount already has it.
		await checkOff(-20);
		expect((await t.get(id)).lines[0]).toMatchObject({
			expected: '12',
			difference: '0',
		});
		// After it: the count does not know it.
		await checkOff(-5);
		expect((await t.get(id)).lines[0]).toMatchObject({
			expected: '12',
			difference: '0',
		});
		await t.close(id);
		expect(await t.stock()).toEqual([14]);
		// Closed long ago: the correction takes back what was counted.
		await checkOff(-15);
		expect(await t.stock()).toEqual([14]);
	});
});

describe('a check that is no longer up to date', () => {
	it('is refused after late bookings and counts by hand', async () => {
		const t = await setup();
		await t.book('receive', '10', { occurredAt: at(-50) });
		const nails = await t.product('Nägel');
		const { id } = await t.start();
		await t.count(id, '8', { countedAt: at(-30) });
		const { revision } = await t.run('submit', id);
		const now = async () => (await t.get(id)).revision;
		// The difference stays.
		await t.book('consume', '1');
		await t.book('receive', '1', { occurredAt: at(-20) });
		await t.book('receive', '1', {
			occurredAt: at(-40),
			productId: nails,
		});
		expect(await now()).toBe(revision);
		await t.book('consume', '2', { occurredAt: at(-40) });
		expect(await now()).toBe(revision + 1);
		const stale = await gql(t.owner, step('close'), { id, revision });
		expect(errorOf(stale)).toBe('CONFLICT');
		await t.book('adjust', '7');
		expect(await now()).toBe(revision + 2);
		await t.run('close', id);
		expect(await t.stock()).toEqual([7]);
	});
});

describe('at the same time', () => {
	it('a booking and the closing both count', async () => {
		const t = await setup();
		for (let i = 0; i < 5; i++) {
			const productId = await t.product(`P${i}`);
			await t.book('receive', '10', { productId });
			const { id } = await t.start();
			await t.count(id, '7', { productId });
			const { revision } = await t.run('submit', id);
			await Promise.all([
				t.book('consume', '1', { productId }),
				ok(t.owner, step('close'), { id, revision }),
				t.book('receive', '3', { productId }),
			]);
			expect(await t.stock(productId)).toEqual([9]);
		}
	});

	it('a booking waits for a long closing', async () => {
		const t = await setup();
		let release = () => {};
		const held = new Promise<void>((resolve) => (release = resolve));
		const holder = underBookingLocks(t.spaceId, () => held);
		await new Promise((resolve) => setTimeout(resolve, 200));
		const booked = t.book('receive', '1');
		setTimeout(release, 6000);
		await booked;
		await holder;
		expect(await t.stock()).toEqual([1]);
	}, 15_000);
});

describe('sessions', () => {
	it('cover the places below, containers too, and are named after them', async () => {
		const t = await setup();
		const hall = await t.place('Halle');
		const a = await t.place('Regal 10', hall);
		const b = await t.place('Regal 9', hall);
		const box = await t.place('Koffer', a, true);
		await t.book('receive', '1', { locationId: box });
		const session = await t.start([a, box, b]);
		expect(session.name).toBe('Halle / Regal 9 und Regal 10');
		expect(session.locationIds.sort()).toEqual([a, b, box].sort());
		expect(session.lines).toMatchObject([{ location: { id: box } }]);
		// Carried away meanwhile: still part of this count, and of no other.
		await prisma.location.update({
			where: { id: box },
			data: { parentId: t.shelf },
		});
		const other = await gql(t.owner, START, {
			id: randomUUID(),
			spaceId: t.spaceId,
			locationIds: [t.shelf],
		});
		expect(errorOf(other)).toBe('VALIDATION COUNT_OVERLAP');
		expect(other.errors![0]!.extensions.count).toEqual({
			id: session.id,
			name: 'Halle / Regal 9 und Regal 10',
		});
		await t.run('cancel', session.id);
		const all = await t.start([hall, t.shelf, t.other]);
		expect(all).toMatchObject({
			wholeSpace: true,
			name: 'Lager Nord komplett',
		});
	});

	it('starts overlapping ones only once when they come at the same time', async () => {
		const t = await setup();
		const results = await Promise.all(
			[1, 2, 3].map(() =>
				gql(t.owner, START, {
					id: randomUUID(),
					spaceId: t.spaceId,
					locationIds: [t.shelf],
				})
			)
		);
		expect(results.map(errorOf).sort()).toEqual([
			'VALIDATION COUNT_OVERLAP',
			'VALIDATION COUNT_OVERLAP',
			undefined,
		]);
	});

	it('closes once when two managers do it at the same time', async () => {
		const t = await setup();
		await t.book('receive', '10');
		const { id } = await t.start();
		await t.count(id, '7');
		const { revision } = await t.run('submit', id);
		const closed = await Promise.all(
			[1, 2, 3].map(() =>
				ok<Session>(t.owner, step('close'), { id, revision })
			)
		);
		expect(closed.map((s) => s.status)).toEqual(Array(3).fill('closed'));
		expect(await t.stock()).toEqual([7]);
		expect(await t.corrections()).toEqual([-3]);
	});

	it('repeat every step without a second effect', async () => {
		const t = await setup();
		await t.book('receive', '10');
		const id = randomUUID();
		await t.start([t.shelf], id);
		expect(await t.start([t.shelf], id)).toMatchObject({ id });
		const other = { id, spaceId: t.spaceId, locationIds: [t.other] };
		expect(errorOf(await gql(t.owner, START, other))).toBe('VALIDATION');

		const input = t.countInput(id, '7');
		await ok(t.owner, COUNT, { input });
		// Queued after a lost answer: now with its time.
		const line = await ok<Line>(t.owner, COUNT, {
			input: { ...input, countedAt: at(-1) },
		});
		expect(line.entries).toHaveLength(1);
		const changed = await gql(t.owner, COUNT, {
			input: { ...input, quantity: '6' },
		});
		expect(errorOf(changed)).toBe('VALIDATION');

		const first = await t.run('submit', id, 1);
		expect(first).toMatchObject({ status: 'submitted', revision: 2 });
		expect(await t.run('submit', id, 1)).toEqual(first);
		const reopened = await t.run('reopen', id, 2);
		expect(reopened).toMatchObject({ status: 'running', revision: 3 });
		expect(await t.run('reopen', id, 2)).toEqual(reopened);
		// A submit that hung in the network does not undo the reopening.
		const old = await gql(t.owner, step('submit'), { id, revision: 1 });
		expect(errorOf(old)).toBe('CONFLICT');
		await t.run('submit', id, 3);
		const closed = await t.run('close', id, 4);
		expect(await t.run('close', id, 4)).toEqual(closed);
		expect(await t.stock()).toEqual([7]);
		// The count itself is still known, too.
		await ok(t.owner, COUNT, { input });
	});

	it('allow only the steps that fit the status', async () => {
		const t = await setup();
		await t.book('receive', '10');
		const { id } = await t.start();
		await t.count(id, '7');
		const failing = async (name: string) =>
			errorOf(
				await gql(t.owner, step(name), {
					id,
					revision: (await t.get(id)).revision,
				})
			);
		expect(await failing('close')).toBe('VALIDATION COUNT_RUNNING');
		await t.close(id);
		for (const name of ['reopen', 'cancel'])
			expect(await failing(name)).toBe('VALIDATION COUNT_CLOSED');
		const next = await t.start();
		await t.count(next.id, '1');
		const cancelled = await t.run('cancel', next.id);
		expect(await t.run('cancel', next.id, 1)).toEqual(cancelled);
		expect(
			errorOf(
				await gql(t.owner, step('submit'), { id: next.id, revision: 1 })
			)
		).toBe('VALIDATION COUNT_CANCELLED');
		expect(
			errorOf(
				await gql(t.owner, COUNT, { input: t.countInput(next.id, '1') })
			)
		).toBe('VALIDATION COUNT_CANCELLED');
		expect(await t.stock()).toEqual([7]);
		const third = await t.start();
		const list = (openOnly?: boolean) =>
			ok<Session[]>(t.owner, ALL, { spaceId: t.spaceId, openOnly });
		expect((await list()).map((s) => s.id)[0]).toBe(third.id);
		expect(await list()).toHaveLength(3);
		expect(await list(true)).toHaveLength(1);
	});

	it('need the module only to start', async () => {
		const t = await setup();
		const { id } = await t.start();
		await prisma.space.update({
			where: { id: t.spaceId },
			data: { modules: [] },
		});
		await t.count(id, '2');
		await t.close(id);
		expect(await t.stock()).toEqual([2]);
		const res = await gql(t.owner, START, {
			id: randomUUID(),
			spaceId: t.spaceId,
			locationIds: [t.shelf],
		});
		expect(errorOf(res)).toBe('VALIDATION COUNT_MODULE_OFF');
	});

	it('refuse places that are none', async () => {
		const t = await setup();
		for (const locationIds of [
			[],
			[randomUUID()],
			Array.from({ length: 501 }, () => t.shelf),
		]) {
			const res = await gql(t.owner, START, {
				id: randomUUID(),
				spaceId: t.spaceId,
				locationIds,
			});
			expect(errorOf(res)).toBe('VALIDATION');
		}
	});

	it('keep their places and products from being deleted', async () => {
		const t = await setup();
		const { id } = await t.start();
		await t.count(id, '2');
		const deleteLocation =
			'mutation ($id: ID!) { deleteLocation(id: $id, revision: 1) }';
		const deleteProduct =
			'mutation ($spaceId: ID!, $id: ID!) { deleteProduct(spaceId: $spaceId, id: $id, revision: 1) }';
		const product = { spaceId: t.spaceId, id: t.screws };
		expect(
			errorOf(await gql(t.owner, deleteLocation, { id: t.shelf }))
		).toBe('VALIDATION IN_COUNT');
		expect(errorOf(await gql(t.owner, deleteProduct, product))).toBe(
			'VALIDATION IN_COUNT'
		);
		await t.close(id);
		await t.book('empty', undefined);
		await ok(t.owner, deleteLocation, { id: t.shelf });
		await ok(t.owner, deleteProduct, product);
		// The result still names both.
		expect(await t.get(id)).toMatchObject({
			name: 'Regal 1',
			lines: [{ product: { name: 'Schrauben' }, counted: '2' }],
		});
		await ok(t.owner, 'mutation ($id: ID!) { deleteSpace(id: $id) }', {
			id: t.spaceId,
		});
		expect(await prisma.countSession.count()).toBe(0);
	});

	it('update the automatic shopping list', async () => {
		const t = await setup(['inventory', 'minStock', 'shopping']);
		await prisma.productSpaceSetting.create({
			data: { spaceId: t.spaceId, productId: t.screws, minQuantity: 5 },
		});
		await t.book('receive', '10');
		const { id } = await t.start();
		await t.count(id, '2');
		expect(await prisma.shoppingItem.count()).toBe(0);
		await t.close(id);
		expect(await prisma.shoppingItem.findMany()).toMatchObject([
			{ source: 'minStock' },
		]);
	});
});

describe('a merge and a count', () => {
	async function pair() {
		const t = await setup();
		const drop = await t.product('Schrauben alt');
		await t.book('receive', '10', { occurredAt: at(-50) });
		const both = { spaceId: t.spaceId, keepId: t.screws, dropId: drop };
		const merge = () => ok(t.owner, MERGE, both);
		return { ...t, drop, both, merge, ofDrop: { productId: drop } };
	}

	it.each(['kept', 'dropped'])(
		'is refused once the %s one is counted, until the count ends',
		async (which) => {
			const t = await pair();
			const { id } = await t.start();
			await t.count(id, '7', which === 'kept' ? {} : t.ofDrop);
			const refused = async () => {
				const res = await gql(t.owner, MERGE, t.both);
				// The dialog hears it before anybody confirms.
				const preview = await gql(t.owner, PREVIEW, t.both);
				expect(preview.errors![0]!.extensions).toEqual(
					res.errors![0]!.extensions
				);
				return [errorOf(res), res.errors?.[0]?.extensions.count];
			};
			const wanted = ['VALIDATION IN_COUNT', { id, name: 'Regal 1' }];
			expect(await refused()).toEqual(wanted);
			await t.run('submit', id);
			expect(await refused()).toEqual(wanted);
			await t.run('close', id);
			await t.merge();
			expect(await t.stock()).toEqual([which === 'kept' ? 7 : 17]);
			// A retry after the merge, whatever is counted by then.
			const next = await t.start();
			await t.count(next.id, '6');
			await t.merge();
		}
	);

	it('names a count of another space only to who may read it', async () => {
		const t = await pair();
		const manager = await t.guest('manager');
		const cellar = await prisma.space.create({
			data: {
				ownerUserId: t.owner.userId,
				name: 'Keller',
				mode: 'business',
				modules: ['inventory'],
				locations: { create: { name: 'Fach', type: 'shelf' } },
			},
			include: { locations: true },
		});
		const id = randomUUID();
		const locationId = cellar.locations[0]!.id;
		await ok(t.owner, START, {
			id,
			spaceId: cellar.id,
			locationIds: [locationId],
		});
		await t.count(id, '1', { ...t.ofDrop, locationId });
		const hidden = await gql(manager, MERGE, t.both);
		expect(errorOf(hidden)).toBe('VALIDATION IN_COUNT');
		expect(JSON.stringify(hidden)).not.toMatch(/Keller|Fach/);
		expect(hidden.errors![0]!.extensions.count).toBeUndefined();
		const open = await gql(t.owner, MERGE, t.both);
		expect(open.errors![0]!.extensions.count).toEqual({
			id,
			name: 'Keller komplett',
		});
		// The one the caller may read is named, also beside another.
		const own = await t.start();
		await t.count(own.id, '7');
		const both = await gql(manager, MERGE, t.both);
		expect(both.errors![0]!.extensions.count).toMatchObject({
			id: own.id,
		});
	});

	it('refuses a count of one of them that arrives later', async () => {
		const t = await pair();
		await t.book('receive', '6', { ...t.ofDrop, occurredAt: at(-50) });
		const { id } = await t.start();
		await t.merge();
		for (const productId of [t.screws, t.drop]) {
			const res = await gql(t.owner, COUNT, {
				input: t.countInput(id, '6', {
					productId,
					countedAt: at(-10),
				}),
			});
			expect(errorOf(res)).toBe('VALIDATION COUNT_MERGED');
		}
		// One made after the merge counts both, also by the dropped product's id.
		await t.count(id, '16', t.ofDrop);
	});

	it('before a count: late bookings of both were seen by it', async () => {
		const t = await pair();
		await t.book('receive', '6', { ...t.ofDrop, occurredAt: at(-50) });
		await t.merge();
		const { id } = await t.start();
		await t.count(id, '14');
		await t.close(id);
		expect(await t.stock()).toEqual([14]);
		await t.book('consume', '2', { ...t.ofDrop, occurredAt: at(-40) });
		await t.book('consume', '1', { occurredAt: at(-40) });
		expect(await t.stock()).toEqual([14]);
	});

	it('leaves closed counts as they were, also for late bookings', async () => {
		const t = await pair();
		await t.book('receive', '6', { ...t.ofDrop, occurredAt: at(-50) });
		const { id } = await t.start();
		await t.count(id, '5', { ...t.ofDrop, countedAt: at(-30) });
		await t.close(id);
		await t.merge();
		// The counted one's booking was seen, the other one's was not.
		await t.book('consume', '1', { ...t.ofDrop, occurredAt: at(-40) });
		expect(await t.stock()).toEqual([15]);
		await t.book('consume', '1', { occurredAt: at(-40) });
		expect(await t.stock()).toEqual([14]);
		expect((await t.get(id)).lines).toMatchObject([
			{ product: { name: 'Schrauben' }, counted: null },
			{ product: { name: 'Schrauben alt' }, counted: '5' },
		]);
	});
});

describe('policies', () => {
	it('members count, managers decide, viewers read, strangers see nothing', async () => {
		const t = await setup();
		await t.book('receive', '10');
		const { id } = await t.start();
		const stranger = await signUpAndSignIn(app, {
			email: 'stranger@example.com',
		});
		const users = {
			viewer: await t.guest('viewer'),
			member: await t.guest('member'),
			manager: await t.guest('manager'),
			stranger,
		};
		const pdf = `/api/v1/counts/${id}/protocol.pdf`;
		const READ = ['ok', 'ok', 'ok', 'NOT_FOUND'];
		const MEMBER = ['A-FORBIDDEN', 'ok', 'ok', 'NOT_FOUND'];
		const MANAGER = ['A-FORBIDDEN', 'A-FORBIDDEN', 'ok', 'NOT_FOUND'];
		// An old revision: whoever may do it gets a conflict.
		const may = (res: Res) => {
			const error = errorOf(res);
			return !error || /CONFLICT|OVERLAP|COUNT_/.test(error)
				? 'ok'
				: error;
		};
		const old = { id, revision: 99 };
		for (const [query, variables, wanted] of [
			[GET, { id }, READ],
			[ALL, { spaceId: t.spaceId }, READ],
			[COUNT, { input: t.countInput(id, '10') }, MEMBER],
			[step('submit'), old, MEMBER],
			[
				START,
				{
					id: randomUUID(),
					spaceId: t.spaceId,
					locationIds: [t.shelf],
				},
				MANAGER,
			],
			[step('reopen'), old, MANAGER],
			[step('close'), old, MANAGER],
			[step('cancel'), old, MANAGER],
		] as const) {
			const got = [];
			for (const user of Object.values(users)) {
				const vars =
					'input' in variables
						? { input: { ...variables.input, id: uuidv7() } }
						: variables;
				got.push(may(await gql(user, query, vars)));
			}
			expect([query, got]).toEqual([query, wanted]);
		}
		for (const [name, user] of Object.entries(users)) {
			const res = await app.inject({
				url: pdf,
				headers: { authorization: `Bearer ${user.token}` },
			});
			expect([name, res.statusCode]).toEqual([
				name,
				name === 'stranger' ? 404 : 200,
			]);
		}
		expect((await app.inject({ url: pdf })).statusCode).toBe(401);
		const signedOut = await app.inject({
			method: 'POST',
			url: '/graphql',
			payload: { query: GET, variables: { id } },
		});
		expect(errorOf(signedOut.json<Res>())).toBe('A-AUTH');
	});
});

describe('protocol', () => {
	const textOf = (doc: mupdf.Document, page: number) =>
		doc.loadPage(page).toStructuredText('').asText();

	it('has places, people, every line and page numbers', async () => {
		const t = await setup();
		await t.book('receive', '1450');
		await t.book('receive', '3', { expiresOn: '2027-01-01' });
		const ids = await Promise.all(
			Array.from({ length: 60 }, (_, i) => t.product(`Artikel ${i + 1}`))
		);
		await prisma.stockItem.createMany({
			data: ids.map((productId) => ({
				spaceId: t.spaceId,
				productId,
				locationId: t.shelf,
				quantity: 4,
			})),
		});
		const { id } = await t.start();
		await t.count(id, undefined, {
			rows: [
				{ quantity: '1438' },
				{ expiresOn: '2027-01-01', quantity: '3' },
			],
		});
		const load = async (query = '') => {
			const res = await app.inject({
				url: `/api/v1/counts/${id}/protocol.pdf${query}`,
				headers: { authorization: `Bearer ${t.owner.token}` },
			});
			expect(res.statusCode).toBe(200);
			expect(res.headers['content-type']).toBe('application/pdf');
			return mupdf.Document.openDocument(
				res.rawPayload,
				'application/pdf'
			);
		};
		expect(textOf(await load(), 0)).toContain('Vorläufig');
		await t.close(id);
		const doc = await load();
		const pages = doc.countPages();
		expect(pages).toBeGreaterThan(1);
		const texts = Array.from({ length: pages }, (_, i) => textOf(doc, i));
		for (const [i, text] of texts.entries()) {
			expect(text).toContain(`Seite ${i + 1} von ${pages}`);
			expect(text).toContain('Differenz');
		}
		const all = texts.join('\n');
		for (const text of [
			'Inventurprotokoll',
			'Lager Nord',
			'Regal 1',
			'owner@example.com',
			'1 von 61 gezählt',
			'1.453 Stück',
			'1.441 Stück',
			'−12',
			'01.01.2027',
			'nicht gezählt',
			'Artikel 60',
		])
			expect(all).toContain(text);
		expect(all).not.toContain('Vorläufig');
		expect(textOf(await load('?locale=en'), 0)).toContain('Page 1 of');
	});

	it('says why less was booked than the difference', async () => {
		const t = await setup();
		await t.book('receive', '10');
		const { id } = await t.start();
		await t.count(id, '2');
		await t.book('consume', '5');
		await t.close(id);
		const res = await app.inject({
			url: `/api/v1/counts/${id}/protocol.pdf`,
			headers: { authorization: `Bearer ${t.owner.token}` },
		});
		const doc = mupdf.Document.openDocument(
			res.rawPayload,
			'application/pdf'
		);
		expect(textOf(doc, 0)).toContain('mehr ist nicht mehr da');
	});
});

it('the migration switches inventory on for business spaces only', async () => {
	const { owner } = await setup();
	const make = (mode: 'business' | 'household', modules: string[]) =>
		prisma.space.create({
			data: { ownerUserId: owner.userId, name: mode, mode, modules },
		});
	const spaces = [
		await make('business', ['units']),
		await make('business', ['inventory']),
		await make('household', ['expiry']),
	];
	const dir = new URL('../prisma/migrations/', import.meta.url);
	const name = readdirSync(dir).find((d) => d.endsWith('_stock_counts'))!;
	const sql = readFileSync(new URL(`${name}/migration.sql`, dir), 'utf8');
	await prisma.$executeRawUnsafe(/^UPDATE [^;]+;/m.exec(sql)![0]);
	const modules = await Promise.all(
		spaces.map((s) =>
			prisma.space.findUniqueOrThrow({ where: { id: s.id } })
		)
	);
	expect(modules.map((s) => s.modules)).toEqual([
		['units', 'inventory'],
		['inventory'],
		['expiry'],
	]);
});

it('books more corrections than fit into one statement', async () => {
	const t = await setup();
	const day = '2027-01-05';
	const products = Array.from({ length: 1002 }, (_, i) => ({
		id: randomUUID(),
		ownerUserId: t.owner.userId,
		name: `Teil ${i}`,
		searchText: `teil ${i}`,
	}));
	await prisma.product.createMany({ data: products });
	// The first is new at the shelf, the last stays below zero.
	const last = products.at(-1)!.id;
	await prisma.stockItem.createMany({
		data: products.slice(1).map(({ id }) => ({
			spaceId: t.spaceId,
			productId: id,
			locationId: t.shelf,
			expiresOn: new Date(day),
			quantity: id === last ? -5 : 3,
			needsReview: true,
			updatedAt: new Date(0),
		})),
	});
	const { id } = await t.start();
	await underBookingLocks(t.spaceId, (tx) =>
		correctRows(tx, {
			userId: t.owner.userId,
			session: { id, spaceId: t.spaceId },
			corrections: products.map(({ id: productId }) => ({
				productId,
				locationId: t.shelf,
				expiresOn: day,
				openedOn: null,
				delta: '1.125',
			})),
			occurredAt: new Date(),
		})
	);
	const rows = await prisma.stockItem.findMany();
	const of = (productId: string) =>
		rows
			.filter((r) => r.productId === productId)
			.map((r) => [r.quantity.toString(), r.needsReview]);
	expect(rows).toHaveLength(1002);
	expect(of(products[0]!.id)).toEqual([['1.125', false]]);
	expect(of(products[1]!.id)).toEqual([['4.125', false]]);
	expect(of(products[1000]!.id)).toEqual([['4.125', false]]);
	expect(of(last)).toEqual([['-3.875', true]]);
	// The phones get them.
	expect(rows.every((r) => Date.now() - +r.updatedAt < 60_000)).toBe(true);
	const booked = await prisma.movement.findMany({ orderBy: { seq: 'asc' } });
	expect(booked.map((m) => m.productId)).toEqual(products.map((p) => p.id));
	expect(booked[0]).toMatchObject({
		type: 'adjust',
		countSessionId: id,
		toLocationId: t.shelf,
		stockItemId: rows.find((r) => r.productId === products[0]!.id)!.id,
		rowChanges: [
			{
				locationId: t.shelf,
				expiresOn: day,
				openedOn: null,
				delta: '1.125',
			},
		],
	});
});
