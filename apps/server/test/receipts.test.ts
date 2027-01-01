import { randomUUID } from 'node:crypto';
import * as mupdf from 'mupdf';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import prisma from '../src/database.js';
import { buildServer } from '../src/server.js';
import { liveLocation } from '../src/services/StockService.js';
import { resetDb } from './helpers/db.js';
import { signUpAndSignIn } from './helpers/session.js';
import { uuidv7 } from './helpers/uuid.js';

vi.setConfig({ testTimeout: 30_000 });
vi.mock('../src/services/StockService.js', async (importOriginal) => {
	const all =
		await importOriginal<
			typeof import('../src/services/StockService.js')
		>();
	return { ...all, liveLocation: vi.fn(all.liveLocation) };
});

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
			lineId?: string;
			lines?: { lineId: string; open: string }[];
			order?: { number: string; status: string };
			receipt?: object;
		};
	}[];
};
type Order = {
	id: string;
	number: string;
	status: string;
	revision: number;
	lines: {
		id: string;
		name: string;
		received: string;
		open: string;
		closed: boolean;
		tracking: string;
		baseUnit: string;
		stockUnit: string;
	}[];
	receipts: {
		id: string;
		user: { name: string };
		receivedOn: string;
		deliveryNote: string | null;
		positions: {
			lineId: string;
			name: string;
			baseUnit: string;
			over: string;
			movement: {
				quantity: string;
				unitName: string | null;
				unitQuantity: string | null;
				unitPrice: string | null;
				lot: { code: string } | null;
			};
		}[];
	}[];
	closings: { closed: boolean; user: { name: string }; lines: string[] }[];
};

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

const MOVEMENT = `{ id type quantity unitName unitQuantity unitPrice lot { code }
	receipt { id deliveryNote orderId orderNumber supplierName } }`;
const ORDER = `{ id number status revision
	lines { id name received open closed tracking baseUnit stockUnit }
	receipts { id user { name } receivedOn deliveryNote
		positions { lineId name baseUnit over movement ${MOVEMENT} } }
	closings { closed user { name } lines } }`;
const CREATE = `mutation ($spaceId: ID!, $input: CreateOrderInput!, $place: Boolean! = true) {
	createOrder(spaceId: $spaceId, input: $input, place: $place) ${ORDER} }`;
const ONE = `query ($spaceId: ID!, $id: ID!) { order(spaceId: $spaceId, id: $id) ${ORDER} }`;
const RECEIVE = `mutation ($spaceId: ID!, $id: ID!, $input: ReceiveOrderInput!) {
	receiveOrder(spaceId: $spaceId, id: $id, input: $input) {
		order ${ORDER} receipt { id positions { movement { id } } } keptSuppliers { name } } }`;
const CLOSE = `mutation ($spaceId: ID!, $id: ID!, $revision: Int!, $lineIds: [ID!], $closed: Boolean! = true) {
	closeOrderLines(spaceId: $spaceId, id: $id, revision: $revision, lineIds: $lineIds, closed: $closed) ${ORDER} }`;
const CANCEL = `mutation ($spaceId: ID!, $id: ID!, $revision: Int!) {
	cancelOrder(spaceId: $spaceId, id: $id, revision: $revision) { status } }`;
const LOW = `query ($spaceId: ID!) { lowStock(spaceId: $spaceId) { onOrder suggestedQuantity } }`;
const SHOPPING = `query ($spaceId: ID!) { shoppingList(spaceId: $spaceId) { name quantity } }`;
const MOVEMENTS = `query ($spaceId: ID!) { movements(spaceId: $spaceId) ${MOVEMENT} }`;
const CHANGES = `query ($spaceId: ID!) { changes(spaceId: $spaceId) { movements ${MOVEMENT} } }`;
const TRACE = `query ($spaceId: ID!, $lotId: ID!) { lotTrace(spaceId: $spaceId, lotId: $lotId) {
	lot { supplier { name } } steps { movement ${MOVEMENT} } } }`;
const LOG = `query ($spaceId: ID!) { auditLog(spaceId: $spaceId) { entries { changed what } } }`;
const MERGE = `mutation ($spaceId: ID!, $keepId: ID!, $dropId: ID!) {
	mergeProducts(spaceId: $spaceId, keepId: $keepId, dropId: $dropId) { id } }`;

/// A price nobody without the right may meet.
const PRICE = '7.1234';
const LEAK = /7[.,]12/;
const MODULES = [
	'orders',
	'minStock',
	'shopping',
	'units',
	'batches',
	'serials',
];

type Ordered = string | [quantity: string, unitId: string];

async function setup({ org = false } = {}) {
	const owner = await signUpAndSignIn(app, { email: 'owner@example.com' });
	const organizationId = org ? randomUUID() : null;
	const member = (userId: string, role: string) =>
		prisma.member.create({
			data: {
				id: randomUUID(),
				organizationId: organizationId!,
				userId,
				role,
				createdAt: new Date(),
			},
		});
	if (organizationId) {
		await prisma.organization.create({
			data: {
				id: organizationId,
				name: 'Elektro Brandt',
				slug: organizationId,
				createdAt: new Date(),
			},
		});
		await member(owner.userId, 'owner');
	}
	const catalog = organizationId
		? { organizationId }
		: { ownerUserId: owner.userId };
	const { id: spaceId } = await prisma.space.create({
		data: { ...catalog, name: 'Lager', mode: 'business', modules: MODULES },
	});
	const place = async (name = 'Halle') =>
		(
			await prisma.location.create({
				data: { spaceId, name, type: 'shelf' },
			})
		).id;
	const hall = await place();
	const { id: supplierId } = await prisma.supplier.create({
		data: { ...catalog, name: 'Nordfisch' },
	});
	const product = async (name: string, more: object = {}, min?: number) => {
		const { id } = await prisma.product.create({
			data: {
				...catalog,
				name,
				searchText: name.toLowerCase(),
				settings: { create: { spaceId, minQuantity: min } },
				...more,
			},
		});
		await prisma.supplierProduct.create({
			data: { supplierId, productId: id, price: PRICE, preferred: true },
		});
		return id;
	};
	const order = (lines: Record<string, Ordered>, place = true) =>
		ok<Order>(owner, CREATE, {
			spaceId,
			place,
			input: {
				id: uuidv7(),
				supplierId,
				lines: Object.entries(lines).map(([productId, q]) =>
					Array.isArray(q)
						? { productId, quantity: q[0], unitId: q[1] }
						: { productId, quantity: q }
				),
			},
		});
	const one = (id: string, auth: Auth = owner) =>
		ok<Order>(auth, ONE, { spaceId, id });
	/// All that `order` has open, or `amounts` in the order of its lines ('' for
	/// a line that did not come).
	const arriving = (of: Order, amounts?: string[], more: object = {}) => ({
		id: uuidv7(),
		lines: of.lines.flatMap(({ id: lineId, open }, i) => {
			const quantity = amounts ? amounts.at(i) : open;
			return Number(quantity)
				? [{ lineId, open, quantity, locationId: hall, ...more }]
				: [];
		}),
	});
	const receive = (id: string, input: object, auth: Auth = owner) =>
		gql(auth, RECEIVE, { spaceId, id, input });
	const received = async (...args: Parameters<typeof receive>) => {
		const res = await receive(...args);
		expect(res.errors).toBeUndefined();
		return res.data!.receiveOrder as {
			order: Order;
			keptSuppliers: { name: string }[];
		};
	};
	const close = (of: Order, more: object = {}, auth: Auth = owner) =>
		gql(auth, CLOSE, {
			spaceId,
			id: of.id,
			revision: of.revision,
			...more,
		});
	const stock = async (productId: string) =>
		Number(
			(
				await prisma.stockItem.aggregate({
					where: { productId },
					_sum: { quantity: true },
				})
			)._sum.quantity
		);
	/// How much was written at all.
	const written = async () => [
		await prisma.goodsReceipt.count(),
		await prisma.movement.count(),
		await prisma.stockItem.count(),
		await prisma.lot.count(),
		await prisma.auditEvent.count(),
	];
	const guest = async (role?: 'viewer' | 'member' | 'manager') => {
		const user = await signUpAndSignIn(app, {
			email: `${role ?? 'stranger'}@example.com`,
		});
		if (organizationId && role) await member(user.userId, 'member');
		if (role)
			await prisma.spaceGrant.create({
				data: { spaceId, userId: user.userId, role },
			});
		return user;
	};
	const file = (path: string, auth: Auth = owner) =>
		app.inject({
			url: `/api/v1/spaces/${spaceId}/${path}`,
			headers: { authorization: `Bearer ${auth.token}` },
		});
	return {
		owner,
		catalog,
		spaceId,
		supplierId,
		hall,
		place,
		product,
		order,
		one,
		arriving,
		receive,
		received,
		close,
		stock,
		written,
		guest,
		file,
	};
}

const states = (o: Order) => [
	o.status,
	...o.lines.map(
		(l) => `${l.received} ${l.open}${l.closed ? ' closed' : ''}`
	),
];

describe('a delivery', () => {
	it('in part, then the rest', async () => {
		const t = await setup();
		const [breaker, cable] = [
			await t.product('Schalter'),
			await t.product('Kabel'),
		];
		const placed = await t.order({ [breaker]: '30', [cable]: '100' });
		const first = await t.received(placed.id, {
			...t.arriving(placed, ['30', '50']),
			deliveryNote: ' 55201 ',
			receivedOn: '2026-01-02',
		});
		expect(states(first.order)).toEqual(['partial', '30 0', '50 50']);
		expect(first.order.receipts).toMatchObject([
			{
				receivedOn: '2026-01-02',
				deliveryNote: '55201',
				positions: [
					{
						name: 'Schalter',
						over: '0',
						movement: { quantity: '30', unitPrice: PRICE },
					},
					{ name: 'Kabel', movement: { quantity: '50' } },
				],
			},
		]);
		const last = await t.received(placed.id, t.arriving(first.order));
		expect(states(last.order)).toEqual(['delivered', '30 0', '100 0']);
		expect(last.order.receipts.map((r) => r.positions.length)).toEqual([
			2, 1,
		]);
		expect(await t.stock(cable)).toBe(100);
		// The stock counts from the booking, whatever day the paper says.
		const { occurredAt } = await prisma.movement.findFirstOrThrow();
		expect(Date.now() - occurredAt.getTime()).toBeLessThan(60_000);
	});

	it('is booked once, however often it is sent', async () => {
		const t = await setup();
		const cable = await t.product('Kabel');
		const placed = await t.order({ [cable]: '10' });
		const input = t.arriving(placed, ['4']);
		const answers = await Promise.all([
			t.received(placed.id, input),
			t.received(placed.id, input),
		]);
		answers.push(
			// Written another way it is the same.
			await t.received(placed.id, {
				...input,
				lines: [{ ...input.lines[0], quantity: '4.0' }],
			})
		);
		for (const { order } of answers)
			expect(states(order)).toEqual(['partial', '4 6']);
		expect(await t.stock(cable)).toBe(4);
		expect(await prisma.movement.count()).toBe(1);
	});

	it('other content under its id is refused and names what is stored', async () => {
		const t = await setup();
		const cable = await t.product('Kabel');
		const placed = await t.order({ [cable]: '10' });
		const input = { ...t.arriving(placed, ['4']), deliveryNote: 'L1' };
		await t.received(placed.id, input);
		const before = await t.written();
		for (const other of [
			{ ...input, deliveryNote: 'L2' },
			{ ...input, receivedOn: '2026-01-02' },
			{ ...input, lines: [{ ...input.lines[0], quantity: '5' }] },
			{ ...input, closeLineIds: [placed.lines[0]!.id] },
		]) {
			const res = await t.receive(placed.id, other);
			expect(reasonOf(res)).toBe('RECEIPT_STORED');
			expect(res.errors![0]!.extensions).toMatchObject({
				receipt: { id: input.id, deliveryNote: 'L1' },
				order: { number: placed.number, status: 'partial' },
				lines: [{ lineId: placed.lines[0]!.id, open: '6' }],
			});
		}
		// Of somebody else it says nothing.
		const member = await t.guest('member');
		const foreign = await t.receive(placed.id, input, member);
		expect(reasonOf(foreign)).toBe('VALIDATION');
		expect(foreign.errors![0]!.extensions).not.toHaveProperty('receipt');
		expect(await t.written()).toEqual(before);
	});

	it('two who book the same goods at once do not book them twice', async () => {
		const t = await setup();
		const cable = await t.product('Kabel');
		const placed = await t.order({ [cable]: '10' });
		const results = await Promise.all(
			[1, 2, 3].map(() => t.receive(placed.id, t.arriving(placed)))
		);
		const refused = results.filter((r) => r.errors);
		expect(refused.map(reasonOf)).toEqual([
			'RECEIPT_OPEN_CHANGED',
			'RECEIPT_OPEN_CHANGED',
		]);
		expect(refused[0]!.errors![0]!.extensions.lines).toEqual([
			{ lineId: placed.lines[0]!.id, open: '0' },
		]);
		expect(await t.stock(cable)).toBe(10);
		expect(states(await t.one(placed.id))).toEqual(['delivered', '10 0']);
	});

	it('of more than is open needs a yes, and keeps how much', async () => {
		const t = await setup();
		const cable = await t.product('Kabel', { baseUnit: 'm' });
		const placed = await t.order({ [cable]: '10' });
		const before = await t.written();
		const refused = await t.receive(placed.id, t.arriving(placed, ['12']));
		expect(reasonOf(refused)).toBe('RECEIPT_OVER');
		expect(refused.errors![0]!.extensions.lines).toEqual([
			{ lineId: placed.lines[0]!.id, open: '10' },
		]);
		// Two parts of a line count together.
		const part = t.arriving(placed, ['6']).lines[0]!;
		expect(
			reasonOf(
				await t.receive(placed.id, {
					id: uuidv7(),
					lines: [part, part],
				})
			)
		).toBe('RECEIPT_OVER');
		expect(await t.written()).toEqual(before);
		const { order } = await t.received(
			placed.id,
			t.arriving(placed, ['12'], { over: true })
		);
		expect(states(order)).toEqual(['delivered', '12 0']);
		expect(order.receipts[0]!.positions[0]!.over).toBe('2');
		const more = await t.received(
			placed.id,
			t.arriving(order, ['3'], { over: true })
		);
		expect(more.order.receipts.map((r) => r.positions[0]!.over)).toEqual([
			'2',
			'3',
		]);
		const { entries } = await ok<{ entries: { what: string[] }[] }>(
			t.owner,
			LOG,
			{ spaceId: t.spaceId }
		);
		expect(entries.map((e) => e.what[0])).toContain(
			'Wareneingang gebucht, mehr als bestellt: „Kabel“ 2 m'
		);
	});

	it('takes two batches of one line', async () => {
		const t = await setup();
		const fish = await t.product('Lachs', { tracking: 'batch' });
		const placed = await t.order({ [fish]: '10' });
		const part = t.arriving(placed, ['5']).lines[0]!;
		const { order } = await t.received(placed.id, {
			id: uuidv7(),
			lines: [
				{ ...part, lotCode: 'A' },
				{ ...part, lotCode: 'B' },
			],
		});
		expect(states(order)).toEqual(['delivered', '10 0']);
		expect(
			order.receipts[0]!.positions.map((p) => p.movement.lot?.code)
		).toEqual(['A', 'B']);
	});

	it('is of a placed order, today or earlier, of something', async () => {
		const t = await setup();
		const cable = await t.product('Kabel');
		const placed = await t.order({ [cable]: '10' });
		const other = await t.order({ [cable]: '1' });
		const draft = await t.order({ [cable]: '10' }, false);
		const input = t.arriving(placed);
		const [line] = input.lines;
		const refused = async (id: string, more: object) =>
			reasonOf(await t.receive(id, { ...input, ...more }));
		expect(await refused(placed.id, { receivedOn: '2999-01-01' })).toBe(
			'VALIDATION'
		);
		expect(await refused(placed.id, { lines: [] })).toBe('VALIDATION');
		for (const wrong of [
			{ quantity: '0' },
			{ quantity: '-1' },
			{ inUnit: true },
			{ lineId: other.lines[0]!.id },
		])
			expect(
				await refused(placed.id, { lines: [{ ...line, ...wrong }] })
			).toBe('VALIDATION');
		expect(await refused(draft.id, t.arriving(draft))).toBe(
			'ORDER_NOT_PLACED'
		);
		await ok(t.owner, CANCEL, {
			spaceId: t.spaceId,
			id: other.id,
			revision: other.revision,
		});
		expect(await refused(other.id, t.arriving(other))).toBe(
			'ORDER_NOT_PLACED'
		);
		expect(await prisma.goodsReceipt.count()).toBe(0);
	});
});

it('says where a line goes: with the order, else where the product belongs', async () => {
	const t = await setup();
	const [cable, fish, fresh] = [
		await t.product('Kabel'),
		await t.product('Lachs'),
		await t.product('Neu'),
	];
	const [van, cold] = [await t.place('Van'), await t.place('Kühlung')];
	for (const [productId, locationId, quantity] of [
		[cable, van, 5],
		[cable, cold, 3],
		[fish, van, 9],
	] as const)
		await prisma.stockItem.create({
			data: { spaceId: t.spaceId, productId, locationId, quantity },
		});
	await prisma.productSpaceSetting.updateMany({
		where: { productId: fish },
		data: { defaultLocationId: cold },
	});
	const { id } = await t.order({ [cable]: '1', [fish]: '1', [fresh]: '1' });
	const goes = async () =>
		(
			await ok<{ lines: { suggestedLocationId: string | null }[] }>(
				t.owner,
				`query ($spaceId: ID!, $id: ID!) { order(spaceId: $spaceId, id: $id) {
					lines { suggestedLocationId } } }`,
				{ spaceId: t.spaceId, id }
			)
		).lines.map((l) => l.suggestedLocationId);
	expect(await goes()).toEqual([van, cold, null]);
	await prisma.purchaseOrder.update({
		where: { id },
		data: { locationId: t.hall },
	});
	expect(await goes()).toEqual([t.hall, t.hall, t.hall]);
});

describe('all or none', () => {
	it.each([
		[
			'a device that is here already',
			'SERIAL_IN_STOCK',
			{ tracking: 'serial' },
			{ quantity: '1', lotCodes: ['S1'] },
		],
		[
			'another date of a batch',
			'LOT_DATE',
			{ tracking: 'batch' },
			{ lotCode: 'A', expiresOn: '2099-02-02' },
		],
		['a deleted product', 'PRODUCT_GONE', { deletedAt: new Date() }, {}],
	])('%s: %s names the line', async (_, reason, more, entry) => {
		const t = await setup();
		const [cable, other] = [
			await t.product('Kabel'),
			await t.product('Anderes'),
		];
		const placed = await t.order({ [cable]: '10', [other]: '2' });
		await prisma.product.update({ where: { id: other }, data: more });
		if ('tracking' in more) {
			const serial = more.tracking === 'serial';
			const { id: lotId } = await prisma.lot.create({
				data: {
					productId: other,
					kind: serial ? 'serial' : 'batch',
					code: serial ? 'S1' : 'A',
					expiresOn: serial ? null : new Date('2099-01-01'),
				},
			});
			await prisma.stockItem.create({
				data: {
					spaceId: t.spaceId,
					productId: other,
					locationId: t.hall,
					lotId,
					quantity: 1,
				},
			});
		}
		const input = t.arriving(placed);
		Object.assign(input.lines[1]!, entry);
		const before = await t.written();
		const res = await t.receive(placed.id, input);
		expect(reasonOf(res)).toBe(reason);
		expect(res.errors![0]!.extensions.lineId).toBe(placed.lines[1]!.id);
		expect(await t.written()).toEqual(before);
		expect(states(await t.one(placed.id))).toEqual([
			'ordered',
			'0 10',
			'0 2',
		]);
		// Without that line the rest comes in.
		await t.received(placed.id, { ...input, lines: [input.lines[0]] });
	});

	it('a deleted location names the line', async () => {
		const t = await setup();
		const cable = await t.product('Kabel');
		const placed = await t.order({ [cable]: '10' });
		const locationId = await t.place('Weg');
		await prisma.location.update({
			where: { id: locationId },
			data: { deletedAt: new Date() },
		});
		const res = await t.receive(
			placed.id,
			t.arriving(placed, undefined, { locationId })
		);
		expect(res.errors![0]!.extensions).toMatchObject({
			reason: 'LOCATION_GONE',
			lineId: placed.lines[0]!.id,
		});
		expect(await prisma.goodsReceipt.count()).toBe(0);
	});

	it('another error at the location is not taken for a deleted one', async () => {
		const t = await setup();
		const placed = await t.order({ [await t.product('Kabel')]: '10' });
		vi.mocked(liveLocation).mockRejectedValueOnce(new Error('database'));
		const res = await t.receive(placed.id, t.arriving(placed));
		expect(res.errors).toHaveLength(1);
		expect(reasonOf(res)).not.toBe('LOCATION_GONE');
		expect(await prisma.goodsReceipt.count()).toBe(0);
	});
});

describe('the rest', () => {
	it('of an order of which nothing came is cancelled, not closed', async () => {
		const t = await setup();
		const [breaker, cable] = [
			await t.product('Schalter'),
			await t.product('Kabel'),
		];
		const placed = await t.order({ [breaker]: '3', [cable]: '10' });
		const refused = await t.close(placed);
		expect(reasonOf(refused)).toBe('ORDER_NOTHING_CAME');
		expect(refused.errors![0]!.extensions.order).toMatchObject({
			status: 'ordered',
		});
		// One of them, then the last one.
		const lineIds = placed.lines.map((l) => l.id);
		const one = (await t.close(placed, { lineIds: [lineIds[0]] })).data!
			.closeOrderLines as Order;
		expect(states(one)).toEqual(['ordered', '0 0 closed', '0 10']);
		expect(reasonOf(await t.close(one, { lineIds: [lineIds[1]] }))).toBe(
			'ORDER_NOTHING_CAME'
		);
		const cancelled = await gql(t.owner, CANCEL, {
			spaceId: t.spaceId,
			id: one.id,
			revision: one.revision,
		});
		expect(cancelled.errors).toBeUndefined();
	});

	it('that comes after all makes the line full, no more than was ordered', async () => {
		const t = await setup();
		const placed = await t.order({ [await t.product('Kabel')]: '30' });
		const [{ id }] = placed.lines as [Order['lines'][number]];
		const closed = await t.received(placed.id, {
			...t.arriving(placed, ['20']),
			closeLineIds: [id],
		});
		const part = await t.received(
			placed.id,
			t.arriving(closed.order, ['4'], { over: true })
		);
		expect(states(part.order)).toEqual(['delivered', '24 0 closed']);
		const { order } = await t.received(
			placed.id,
			t.arriving(part.order, ['8'], { over: true })
		);
		expect(states(order)).toEqual(['delivered', '32 0']);
		expect(order.receipts.map((r) => r.positions[0]!.over)).toEqual([
			'0',
			'0',
			'2',
		]);
		const { entries } = await ok<{ entries: { what: string[] }[] }>(
			t.owner,
			LOG,
			{ spaceId: t.spaceId }
		);
		expect(
			entries
				.map((e) => e.what[0]!)
				.filter((w) => w.startsWith('Wareneingang'))
		).toEqual([
			'Wareneingang gebucht, mehr als bestellt: „Kabel“ 2 Stück',
			'Wareneingang gebucht',
			'Wareneingang gebucht',
		]);
	});

	it('is not expected any more, and is again', async () => {
		const t = await setup();
		const [breaker, cable] = [
			await t.product('Schalter'),
			await t.product('Kabel', {}, 100),
		];
		const low = async () =>
			(
				await ok<{ onOrder: string; suggestedQuantity: string }[]>(
					t.owner,
					LOW,
					{ spaceId: t.spaceId }
				)
			).map((l) => [l.onOrder, l.suggestedQuantity]);
		const list = async () =>
			(
				await ok<{ quantity: string }[]>(t.owner, SHOPPING, {
					spaceId: t.spaceId,
				})
			).map((i) => i.quantity);
		const placed = await t.order({ [breaker]: '30', [cable]: '100' });
		const closeId = placed.lines[1]!.id;
		const { order } = await t.received(placed.id, {
			...t.arriving(placed, ['30', '50']),
			closeLineIds: [closeId],
		});
		expect(states(order)).toEqual(['delivered', '30 0', '50 0 closed']);
		expect(await low()).toEqual([['0', '50']]);
		expect(await list()).toEqual(['50']);
		const again = await t.close(order, {
			lineIds: [closeId],
			closed: false,
		});
		const reopened = again.data!.closeOrderLines as Order;
		expect(states(reopened)).toEqual(['partial', '30 0', '50 50']);
		expect(await low()).toEqual([['50', '0']]);
		expect(await list()).toEqual([]);
		const all = (await t.close(reopened)).data!.closeOrderLines as Order;
		expect(states(all)).toEqual(['delivered', '30 0', '50 0 closed']);
		expect(
			all.closings.map((c) => [c.closed, c.user.name, ...c.lines])
		).toEqual(
			[true, false, true].map((closed) => [
				closed,
				expect.any(String) as string,
				'Kabel',
			])
		);
		const { entries } = await ok<{ entries: { what: string[] }[] }>(
			t.owner,
			LOG,
			{ spaceId: t.spaceId }
		);
		const what = entries.map((e) => e.what[0]);
		expect(what).toContain('Rest nicht mehr erwartet: „Kabel“');
		expect(what).toContain('Rest wieder erwartet: „Kabel“');
	});

	it('can be closed for a line that did not come at all', async () => {
		const t = await setup();
		const [breaker, cable] = [
			await t.product('Schalter'),
			await t.product('Kabel'),
		];
		const placed = await t.order({ [breaker]: '3', [cable]: '10' });
		const { order } = await t.received(placed.id, {
			...t.arriving(placed, ['3', '']),
			closeLineIds: [placed.lines[1]!.id],
		});
		expect(states(order)).toEqual(['delivered', '3 0', '0 0 closed']);
	});

	it('an order with a receipt is not cancelled, nor a stale one closed', async () => {
		const t = await setup();
		const cable = await t.product('Kabel');
		const placed = await t.order({ [cable]: '10' });
		const { order } = await t.received(
			placed.id,
			t.arriving(placed, ['4'])
		);
		const cancelled = await gql(t.owner, CANCEL, {
			spaceId: t.spaceId,
			id: order.id,
			revision: order.revision,
		});
		expect(reasonOf(cancelled)).toBe('ORDER_NOT_OPEN');
		expect(reasonOf(await t.close(placed))).toBe('CONFLICT');
		expect(reasonOf(await t.close(order, { lineIds: ['x'] }))).toBe(
			'VALIDATION'
		);
	});
});

describe('the supplier of batches', () => {
	it('is the one of the order, unless the batch has one', async () => {
		const t = await setup();
		const fish = await t.product('Lachs', { tracking: 'batch' });
		const { id: supplierId } = await prisma.supplier.create({
			data: { ...t.catalog, name: 'Südfisch' },
		});
		const lot = (code: string, more: object = {}) =>
			prisma.lot.create({
				data: { productId: fish, kind: 'batch', code, ...more },
			});
		const old = await lot('ALT', { supplierId });
		await lot('LEER');
		const placed = await t.order({ [fish]: '9' });
		// A deleted supplier and the module off do not stop goods that are here.
		await prisma.supplier.update({
			where: { id: t.supplierId },
			data: { deletedAt: new Date() },
		});
		await prisma.space.updateMany({ data: { modules: ['batches'] } });
		const part = t.arriving(placed, ['3']).lines[0]!;
		const { keptSuppliers } = await t.received(placed.id, {
			id: uuidv7(),
			deliveryNote: '88213',
			lines: ['ALT', 'LEER', 'NEU'].map((lotCode) => ({
				...part,
				lotCode,
			})),
		});
		expect(keptSuppliers).toEqual([{ id: undefined, name: 'Südfisch' }]);
		expect(
			(await prisma.lot.findMany({ orderBy: { code: 'asc' } })).map(
				(l) => [l.code, l.supplierId]
			)
		).toEqual([
			['ALT', supplierId],
			['LEER', t.supplierId],
			['NEU', t.supplierId],
		]);
		const trace = await ok<object>(t.owner, TRACE, {
			spaceId: t.spaceId,
			lotId: old.id,
		});
		expect(trace).toMatchObject({
			lot: { supplier: { name: 'Südfisch' } },
			steps: [
				{
					movement: {
						receipt: {
							deliveryNote: '88213',
							orderNumber: placed.number,
							supplierName: 'Nordfisch',
						},
					},
				},
			],
		});
	});
});

describe('what changed since the order', () => {
	const unitOf = (productId: string, factor: number) =>
		prisma.productUnit.create({
			data: { productId, name: 'Rolle', factor },
		});

	it('units count as they were ordered, also deleted ones', async () => {
		const t = await setup();
		const cable = await t.product('Kabel', { baseUnit: 'm' });
		const { id: unitId } = await unitOf(cable, 100);
		const placed = await t.order({ [cable]: ['3', unitId] });
		await prisma.productUnit.update({
			where: { id: unitId },
			data: { factor: 50 },
		});
		await prisma.product.update({
			where: { id: cable },
			data: { baseUnit: 'Meter' },
		});
		const { order } = await t.received(
			placed.id,
			t.arriving(placed, ['1'], { inUnit: true })
		);
		expect(states(order)).toEqual(['partial', '100 200']);
		expect(order.lines[0]).toMatchObject({
			baseUnit: 'm',
			stockUnit: 'Meter',
		});
		expect(order.receipts[0]!.positions[0]).toMatchObject({
			baseUnit: 'm',
			movement: { unitName: 'Rolle', unitQuantity: '1' },
		});
		await prisma.productUnit.delete({ where: { id: unitId } });
		const last = await t.received(
			placed.id,
			t.arriving(order, ['2'], { inUnit: true })
		);
		expect(states(last.order)).toEqual(['delivered', '300 0']);
		expect(await t.stock(cable)).toBe(300);
	});

	it('two lines of a merged product are received one by one', async () => {
		const t = await setup();
		const [keepId, dropId] = [
			await t.product('Kabel'),
			await t.product('Kabel alt'),
		];
		const placed = await t.order({ [keepId]: '10', [dropId]: '5' });
		const { order: half } = await t.received(
			placed.id,
			t.arriving(placed, ['', '2'])
		);
		await ok(t.owner, MERGE, { spaceId: t.spaceId, keepId, dropId });
		const { order } = await t.received(
			placed.id,
			t.arriving(half, ['4', '3'])
		);
		expect(states(order)).toEqual(['partial', '4 6', '5 0']);
		expect(order.receipts[1]!.positions.map((p) => p.name)).toEqual([
			'Kabel',
			'Kabel alt',
		]);
		expect(await t.stock(keepId)).toBe(9);
	});

	it('a product tracked since then takes batches, or none and is marked', async () => {
		const t = await setup();
		const fish = await t.product('Lachs');
		const placed = await t.order({ [fish]: '10' });
		await prisma.product.update({
			where: { id: fish },
			data: { tracking: 'batch' },
		});
		const now = await t.one(placed.id);
		expect(now.lines[0]!.tracking).toBe('batch');
		const { order } = await t.received(placed.id, t.arriving(now, ['4']));
		await t.received(
			placed.id,
			t.arriving(order, undefined, { lotCode: 'A' })
		);
		expect(
			(
				await prisma.stockItem.findMany({
					orderBy: { quantity: 'asc' },
				})
			).map((s) => [Number(s.quantity), s.needsReview])
		).toEqual([
			[4, true],
			[6, false],
		]);
	});
});

describe('access', () => {
	it.each([
		[undefined, 'NOT_FOUND'],
		['viewer', 'A-FORBIDDEN'],
		['member', undefined],
		['manager', undefined],
	] as const)('%s: %s', async (role, reason) => {
		const t = await setup({ org: true });
		const cable = await t.product('Kabel');
		const placed = await t.order({ [cable]: '10' });
		const user = await t.guest(role);
		const input = t.arriving(placed, ['4']);
		expect(reasonOf(await t.receive(placed.id, input, user))).toBe(reason);
		expect(reasonOf(await t.close(await t.one(placed.id), {}, user))).toBe(
			reason
		);
		const read = await gql(user, ONE, {
			spaceId: t.spaceId,
			id: placed.id,
		});
		expect(reasonOf(read)).toBe(role ? undefined : 'NOT_FOUND');
		const nobody = { token: 'x', userId: '' };
		expect(reasonOf(await t.receive(placed.id, input, nobody))).toBe(
			'A-AUTH'
		);
		expect(reasonOf(await t.close(placed, {}, nobody))).toBe('A-AUTH');
	});

	it('goes on with the module off, in its own space only', async () => {
		const t = await setup();
		const cable = await t.product('Kabel');
		const placed = await t.order({ [cable]: '10' });
		await prisma.space.updateMany({ data: { modules: [] } });
		const { order } = await t.received(
			placed.id,
			t.arriving(placed, ['4'])
		);
		expect(
			((await t.close(order)).data!.closeOrderLines as Order).status
		).toBe('delivered');
		const { id: spaceId } = await prisma.space.create({
			data: { ...t.catalog, name: 'Van', mode: 'business', modules: [] },
		});
		for (const [query, more] of [
			[RECEIVE, { input: t.arriving(order, ['1'], { over: true }) }],
			[CLOSE, { revision: 3 }],
		] as const)
			expect(
				reasonOf(
					await gql(t.owner, query, {
						spaceId,
						id: order.id,
						...more,
					})
				)
			).toBe('NOT_FOUND');
	});

	it.each([false, true])(
		'prices reach nobody without the right (organization: %s)',
		async (org) => {
			const t = await setup({ org });
			const fish = await t.product('Lachs', { tracking: 'batch' });
			const placed = await t.order({ [fish]: '10' });
			await t.received(
				placed.id,
				t.arriving(placed, ['1'], { lotCode: 'A' })
			);
			const { id: lotId } = await prisma.lot.findFirstOrThrow();
			const { spaceId } = t;
			for (const role of ['viewer', 'member', 'manager'] as const) {
				const user = await t.guest(role);
				const seen = role === 'manager';
				const answers = [
					await gql(user, ONE, { spaceId, id: placed.id }),
					await gql(user, MOVEMENTS, { spaceId }),
					await gql(user, CHANGES, { spaceId }),
					await gql(user, TRACE, { spaceId, lotId }),
				];
				if (role !== 'viewer') {
					const now = await t.one(placed.id);
					answers.push(
						await t.receive(
							placed.id,
							t.arriving(now, ['1'], { lotCode: 'A' }),
							user
						)
					);
				}
				const files = [
					(await t.file('export/movements.csv', user)).body,
				];
				for (const text of [
					...answers.map((a) => {
						expect(a.errors).toBeUndefined();
						return JSON.stringify(a);
					}),
					...files,
				])
					if (seen) expect(text).toMatch(LEAK);
					else expect(text).not.toMatch(LEAK);
				// Refusals name none either, to nobody.
				const refused = await t.receive(
					placed.id,
					t.arriving(placed),
					user
				);
				expect(JSON.stringify(refused)).not.toMatch(LEAK);
				const trace = await t.file(
					`lots/${lotId}/trace.csv?locale=de`,
					user
				);
				expect(trace.body).not.toMatch(LEAK);
			}
			// Who booked it has nothing to do with the price it keeps.
			expect(
				(await prisma.movement.findMany()).map((m) =>
					m.unitPrice?.toString()
				)
			).toEqual([PRICE, PRICE, PRICE]);
			const log = await ok<object>(t.owner, LOG, { spaceId });
			expect(JSON.stringify(log)).not.toMatch(LEAK);
		}
	);
});

it('history, files and change log name order, supplier and delivery note', async () => {
	const t = await setup();
	const fish = await t.product('Lachs', { tracking: 'batch' });
	const placed = await t.order({ [fish]: '10' });
	const csv = async (path: string) =>
		(await t.file(`${path}?locale=de`)).body
			.replace(/^\uFEFF/, '')
			.trim()
			.split('\r\n')
			.map((l) => l.split(';'));
	// Nothing of it as long as there is no receipt.
	expect((await csv('export/movements.csv'))[0]).not.toContain('Bestellung');
	await t.received(placed.id, {
		...t.arriving(placed, ['4'], { lotCode: 'A' }),
		deliveryNote: '88213',
	});
	const { id: lotId } = await prisma.lot.findFirstOrThrow();
	const [head, row] = await csv('export/movements.csv');
	expect(head!.slice(-4)).toEqual([
		'Bestellung',
		'Lieferant',
		'Lieferschein',
		'Nettopreis in EUR',
	]);
	expect(row!.slice(-4)).toEqual([
		placed.number,
		'Nordfisch',
		'88213',
		'7,1234',
	]);
	const [traced, step] = await csv(`lots/${lotId}/trace.csv`);
	expect(traced!.slice(-3)).toEqual([
		'Bestellung',
		'Geliefert von',
		'Lieferschein',
	]);
	expect(step!.slice(-3)).toEqual([placed.number, 'Nordfisch', '88213']);
	const pdf = await t.file(`lots/${lotId}/trace.pdf?locale=de`);
	const text = mupdf.Document.openDocument(pdf.rawPayload, 'application/pdf')
		.loadPage(0)
		.toStructuredText('')
		.asText()
		.replace(/\s+/g, ' ');
	expect(text).toContain(
		`Nordfisch, Bestellung ${placed.number}, Lieferschein 88213`
	);
	const [movement] = await ok<object[]>(t.owner, MOVEMENTS, {
		spaceId: t.spaceId,
	});
	// An app of before knows it as an ordinary receipt.
	expect(movement).toMatchObject({
		type: 'receive',
		receipt: {
			deliveryNote: '88213',
			orderId: placed.id,
			orderNumber: placed.number,
			supplierName: 'Nordfisch',
		},
	});
	const { entries } = await ok<{ entries: object[] }>(t.owner, LOG, {
		spaceId: t.spaceId,
	});
	expect(entries).toContainEqual({
		changed: placed.number,
		what: ['Wareneingang gebucht, Lieferschein 88213'],
	});
});

it('200 lines at once', async () => {
	const t = await setup();
	const ids: string[] = [];
	for (let i = 0; i < 200; i++)
		ids.push(
			await t.product(
				`Artikel ${i}`,
				i % 2 ? { tracking: 'batch' } : {},
				5
			)
		);
	const placed = await t.order(
		Object.fromEntries(ids.map((id) => [id, '10']))
	);
	const start = Date.now();
	const { order } = await t.received(
		placed.id,
		t.arriving(placed, undefined, {})
	);
	expect(order.status).toBe('delivered');
	// Its transaction may take 30 s.
	expect(Date.now() - start).toBeLessThan(15_000);
}, 60_000);
