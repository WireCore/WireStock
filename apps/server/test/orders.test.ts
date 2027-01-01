import { randomUUID } from 'node:crypto';
import * as mupdf from 'mupdf';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import prisma from '../src/database.js';
import { buildServer } from '../src/server.js';
import { record } from '../src/services/AuditService.js';
import { dayIn } from '../src/services/StockService.js';
import { resetDb } from './helpers/db.js';
import { signUpAndSignIn } from './helpers/session.js';
import { uuidv7 } from './helpers/uuid.js';

vi.setConfig({ testTimeout: 30_000 });

/// Writes the log for real, unless a test lets it fail.
vi.mock(import('../src/services/AuditService.js'), async (original) => {
	const real = await original();
	return { ...real, record: vi.fn(real.record) };
});

const app = buildServer();
beforeEach(resetDb);
afterEach(() => vi.useRealTimers());

type Auth = { token: string; userId: string };
type Res = {
	data?: Record<string, unknown> | null;
	errors?: {
		message: string;
		extensions: {
			code: string;
			reason?: string;
			current?: object;
			order?: object;
		};
	}[];
};
type Line = {
	id: string;
	product: { id: string } | null;
	name: string;
	baseUnit: string;
	gone: boolean;
	quantity: string;
	unitName: string | null;
	unitQuantity: string | null;
	orderNumber: string | null;
	price: string | null;
	sum: string | null;
	leadTimeDays: number | null;
};
type Order = {
	id: string;
	status: string;
	number: string | null;
	supplier: { name: string; customerNumber: string | null; gone: boolean };
	deliveryOn: string | null;
	overdue: boolean;
	location: { name: string } | null;
	note: string | null;
	orderedBy: { name: string } | null;
	cancelledBy: { name: string } | null;
	lines: Line[];
	lineCount: number;
	receivedCount: number;
	total: string | null;
	unpricedLines: number | null;
	revision: number;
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

const ORDER = `{ id status number supplier { name customerNumber gone } deliveryOn overdue
	location { name } note orderedBy { name } cancelledBy { name }
	lines { id product { id } name baseUnit gone quantity unitName unitQuantity received closed
		orderNumber price sum leadTimeDays }
	lineCount receivedCount total unpricedLines revision }`;
const LIST = `query ($spaceId: ID!, $search: String, $status: [OrderStatus!], $take: Int, $skip: Int) {
	orders(spaceId: $spaceId, search: $search, status: $status, take: $take, skip: $skip) { orders ${ORDER} hasMore } }`;
const ONE = `query ($spaceId: ID!, $id: ID!) { order(spaceId: $spaceId, id: $id) ${ORDER} }`;
const CREATE = `mutation ($spaceId: ID!, $input: CreateOrderInput!, $place: Boolean! = false) {
	createOrder(spaceId: $spaceId, input: $input, place: $place) ${ORDER} }`;
const UPDATE = `mutation ($spaceId: ID!, $id: ID!, $input: UpdateOrderInput!, $place: Boolean! = false) {
	updateOrder(spaceId: $spaceId, id: $id, input: $input, place: $place) ${ORDER} }`;
const DELETE = `mutation ($spaceId: ID!, $id: ID!, $revision: Int!) {
	deleteOrder(spaceId: $spaceId, id: $id, revision: $revision) }`;
const CANCEL = `mutation ($spaceId: ID!, $id: ID!, $revision: Int!) {
	cancelOrder(spaceId: $spaceId, id: $id, revision: $revision) ${ORDER} }`;
const LOW = `query ($spaceId: ID!) { lowStock(spaceId: $spaceId) {
	product { name } suggestedQuantity suggestedUnit { name } onOrder
	preferredSupplier { supplier { name } orderNumber price } } }`;
const SHOPPING = `query ($spaceId: ID!) { shoppingList(spaceId: $spaceId) { id name source quantity onOrder } }`;
const LOG = `query ($spaceId: ID!) { auditLog(spaceId: $spaceId) { entries { changed what } } }`;
const HAS = `query ($id: ID!) { space(id: $id) { hasOrders } }`;
const MERGE = `mutation ($spaceId: ID!, $keepId: ID!, $dropId: ID!) {
	mergeProducts(spaceId: $spaceId, keepId: $keepId, dropId: $dropId) { id } }`;
const PREVIEW = `query ($spaceId: ID!, $keepId: ID!, $dropId: ID!) {
	mergePreview(spaceId: $spaceId, keepId: $keepId, dropId: $dropId) { sharedDrafts sharedOrders } }`;

type Role = 'viewer' | 'member' | 'manager';

/// A price nobody without the right may meet, nor what is made of it.
const PRICE = '7.1234';
const LEAK = /7[.,]12|71[.,]23/;

const ALL = ['orders', 'minStock', 'shopping', 'units'];

async function setup({ org = false, modules = ALL } = {}) {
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
	const space = async (name: string, more: object = {}) =>
		(
			await prisma.space.create({
				data: { ...catalog, name, mode: 'business', modules, ...more },
			})
		).id;
	const spaceId = await space('Lager Süd');
	const place = async (name = 'Halle') =>
		(
			await prisma.location.create({
				data: { spaceId, name, type: 'shelf' },
			})
		).id;
	/// Seen by guests of the space.
	const product = async (name: string, min?: number, more: object = {}) => {
		const { id } = await prisma.product.create({
			data: {
				...catalog,
				name,
				searchText: name.toLowerCase(),
				settings: { create: { spaceId, minQuantity: min } },
				...more,
			},
		});
		return id;
	};
	const supplier = async (name: string, more: object = {}) =>
		(await prisma.supplier.create({ data: { ...catalog, name, ...more } }))
			.id;
	const assign = (supplierId: string, productId: string, more: object = {}) =>
		prisma.supplierProduct.create({
			data: { supplierId, productId, preferred: true, ...more },
		});
	const input = (
		supplierId: string,
		lines: Record<string, string | [string, string]>,
		more: object = {}
	) => ({
		id: uuidv7(),
		supplierId,
		lines: Object.entries(lines).map(([productId, q]) =>
			Array.isArray(q)
				? { productId, quantity: q[0], unitId: q[1] }
				: { productId, quantity: q }
		),
		...more,
	});
	const create = (
		of: ReturnType<typeof input>,
		{ place = false, auth = owner, to = spaceId } = {}
	) => ok<Order>(auth, CREATE, { spaceId: to, input: of, place });
	const update = (id: string, change: object, place = false, auth = owner) =>
		gql(auth, UPDATE, { spaceId, id, input: change, place });
	const one = (id: string, auth: Auth = owner) =>
		ok<Order>(auth, ONE, { spaceId, id });
	const list = (vars: object = {}, auth: Auth = owner) =>
		ok<{ orders: Order[]; hasMore: boolean }>(auth, LIST, {
			spaceId,
			...vars,
		});
	const guest = async (role?: Role, to = spaceId) => {
		const user = await signUpAndSignIn(app, {
			email: `${role ?? 'stranger'}${to === spaceId ? '' : 2}@example.com`,
		});
		if (organizationId && role) await member(user.userId, 'member');
		if (role)
			await prisma.spaceGrant.create({
				data: { spaceId: to, userId: user.userId, role },
			});
		return user;
	};
	const file = (path: string, auth: Auth = owner) =>
		app.inject({
			method: 'GET',
			url: `/api/v1/spaces/${spaceId}/${path}`,
			headers: { authorization: `Bearer ${auth.token}` },
		});
	const pdf = async (id: string, auth: Auth = owner, locale = 'de') => {
		const res = await file(`orders/${id}/order.pdf?locale=${locale}`, auth);
		expect(res.statusCode).toBe(200);
		const doc = mupdf.PDFDocument.openDocument(
			new Uint8Array(res.rawPayload),
			'application/pdf'
		);
		const text = Array.from({ length: doc.countPages() }, (_, i) =>
			doc.loadPage(i).toStructuredText('').asText()
		).join('\n');
		return { text: text.replace(/\s+/g, ' '), headers: res.headers };
	};
	const csv = async (auth: Auth = owner, locale = 'de') => {
		const res = await file(`export/orders.csv?locale=${locale}`, auth);
		expect(res.statusCode).toBe(200);
		return res.body
			.replace(/^\uFEFF/, '')
			.trim()
			.split('\r\n');
	};
	const low = async (auth: Auth = owner) =>
		ok<
			{
				product: { name: string };
				suggestedQuantity: string;
				suggestedUnit: { name: string } | null;
				onOrder: string;
				preferredSupplier: { price: string | null } | null;
			}[]
		>(auth, LOW, { spaceId });
	const shopping = () =>
		ok<
			{
				id: string;
				name: string;
				source: string;
				quantity: string | null;
				onOrder: string | null;
			}[]
		>(owner, SHOPPING, { spaceId });
	return {
		owner,
		catalog,
		organizationId,
		spaceId,
		space,
		place,
		product,
		supplier,
		assign,
		input,
		create,
		update,
		one,
		list,
		guest,
		file,
		pdf,
		csv,
		low,
		shopping,
	};
}
type Setup = Awaited<ReturnType<typeof setup>>;

const year = () => dayIn('Europe/Berlin', new Date(), 0).getUTCFullYear();

describe('the number', () => {
	it('comes with ordering, one after the other', async () => {
		const t = await setup();
		const [nord, cable] = [
			await t.supplier('Nord'),
			await t.product('Kabel'),
		];
		const draft = await t.create(t.input(nord, { [cable]: '1' }));
		expect(draft).toMatchObject({ status: 'draft', number: null });
		const first = await t.create(t.input(nord, { [cable]: '1' }), {
			place: true,
		});
		expect(first).toMatchObject({
			status: 'ordered',
			number: `B-${year()}-001`,
		});
		const second = await t.update(draft.id, { revision: 1 }, true);
		expect(second.data!.updateOrder).toMatchObject({
			status: 'ordered',
			number: `B-${year()}-002`,
		});
	});

	it('is counted for the organization, not for the space', async () => {
		const t = await setup({ org: true });
		const [nord, cable] = [
			await t.supplier('Nord'),
			await t.product('Kabel'),
		];
		const van = await t.space('Fahrzeug');
		const numbers = [];
		for (const to of [t.spaceId, van, t.spaceId])
			numbers.push(
				(
					await t.create(t.input(nord, { [cable]: '1' }), {
						place: true,
						to,
					})
				).number
			);
		expect(numbers).toEqual(
			['001', '002', '003'].map((n) => `B-${year()}-${n}`)
		);
	});

	it('is given once each when many order at the same time', async () => {
		const t = await setup();
		const [nord, cable] = [
			await t.supplier('Nord'),
			await t.product('Kabel'),
		];
		const van = await t.space('Fahrzeug');
		const placed = await Promise.all(
			Array.from({ length: 8 }, (_, i) =>
				t.create(t.input(nord, { [cable]: '1' }), {
					place: true,
					to: i % 2 ? van : t.spaceId,
				})
			)
		);
		expect(placed.map((o) => o.number).sort()).toEqual(
			Array.from({ length: 8 }, (_, i) => `B-${year()}-00${i + 1}`)
		);
	});

	it('leaves no gap when ordering fails', async () => {
		const t = await setup();
		const [nord, gone] = [
			await t.supplier('Nord'),
			await t.supplier('Weg'),
		];
		const cable = await t.product('Kabel');
		const lamp = await t.product('Lampe');
		const place = (of: object) =>
			gql(t.owner, CREATE, {
				spaceId: t.spaceId,
				input: of,
				place: true,
			});
		const [empty, late, dead] = [
			await t.create(t.input(nord, {})),
			await t.create(t.input(gone, { [cable]: '1' })),
			await t.create(t.input(nord, { [cable]: '1', [lamp]: '1' })),
		];
		await prisma.supplier.update({
			where: { id: gone },
			data: { deletedAt: new Date() },
		});
		await prisma.product.update({
			where: { id: lamp },
			data: { deletedAt: new Date() },
		});
		const refused = async (id: string) =>
			reasonOf(await t.update(id, { revision: 1 }, true));
		expect(await refused(empty.id)).toBe('ORDER_EMPTY');
		expect(await refused(late.id)).toBe('SUPPLIER_GONE');
		expect(await refused(dead.id)).toBe('PRODUCT_GONE');
		expect(reasonOf(await place(t.input(nord, {})))).toBe('ORDER_EMPTY');
		// Also when it fails with the number already counted.
		vi.mocked(record).mockRejectedValueOnce(new Error('no log'));
		expect(reasonOf(await place(t.input(nord, { [cable]: '1' })))).toBe(
			'INTERNAL'
		);
		// Nothing of a refused one stays, and the drafts are as they were.
		expect(await prisma.purchaseOrder.count()).toBe(3);
		expect((await t.one(late.id)).supplier).toMatchObject({
			name: 'Weg',
			gone: true,
		});
		expect((await t.one(dead.id)).lines.map((l) => l.gone)).toEqual([
			false,
			true,
		]);
		const next = await t.create(t.input(nord, { [cable]: '1' }), {
			place: true,
		});
		expect(next.number).toBe(`B-${year()}-001`);
	});

	it('goes on with four digits', async () => {
		const t = await setup();
		const [nord, cable] = [
			await t.supplier('Nord'),
			await t.product('Kabel'),
		];
		await prisma.orderCounter.create({
			data: { ownerKey: `u:${t.owner.userId}`, year: year(), last: 999 },
		});
		const order = await t.create(t.input(nord, { [cable]: '1' }), {
			place: true,
		});
		expect(order.number).toBe(`B-${year()}-1000`);
	});

	it('starts anew with the year of the time zone of the space', async () => {
		vi.useFakeTimers({
			toFake: ['Date'],
			now: new Date('2027-12-31T23:30:00Z'),
		});
		const t = await setup();
		const [nord, cable] = [
			await t.supplier('Nord'),
			await t.product('Kabel'),
		];
		const iceland = await t.space('Island', {
			timezone: 'Atlantic/Reykjavik',
		});
		const numbers = [];
		for (const to of [iceland, t.spaceId, iceland, t.spaceId])
			numbers.push(
				(
					await t.create(t.input(nord, { [cable]: '1' }), {
						place: true,
						to,
					})
				).number
			);
		expect(numbers).toEqual([
			'B-2027-001',
			'B-2028-001',
			'B-2027-002',
			'B-2028-002',
		]);
	});

	it('the same request again changes nothing', async () => {
		const t = await setup();
		const [nord, cable] = [
			await t.supplier('Nord'),
			await t.product('Kabel'),
		];
		const same = t.input(nord, { [cable]: '3' });
		const both = await Promise.all([
			t.create(same, { place: true }),
			t.create(same, { place: true }),
		]);
		expect(both[0]).toEqual(both[1]);
		expect(await prisma.purchaseOrder.count()).toBe(1);
		// The id of an order of another space gives nothing away.
		const van = await t.space('Fahrzeug');
		const taken = await gql(t.owner, CREATE, {
			spaceId: van,
			input: same,
		});
		expect(reasonOf(taken)).toBe('VALIDATION');
		expect(taken.errors![0]!.extensions.order).toBeUndefined();
	});

	it('the same request again gives the order with the module off, too', async () => {
		const t = await setup();
		const nord = await t.supplier('Nord');
		const lines = { [await t.product('Kabel')]: '3' };
		const same = t.input(nord, lines);
		const member = await t.guest('member');
		const first = await t.create(same, { place: true, auth: member });
		await prisma.space.updateMany({ data: { modules: [] } });
		const again = (input: object, auth = member) =>
			gql(auth, CREATE, { spaceId: t.spaceId, input, place: true });
		expect((await again(same)).data!.createOrder).toEqual(first);
		expect(reasonOf(await again(t.input(nord, lines)))).toBe('MODULE_OFF');
		// Nobody else gets it, nor its creator without the rights.
		const other = await again(same, t.owner);
		expect(reasonOf(other)).toBe('VALIDATION');
		expect(other.errors![0]!.extensions.order).toBeUndefined();
		await prisma.spaceGrant.updateMany({
			where: { userId: member.userId },
			data: { role: 'viewer' },
		});
		expect(reasonOf(await again(same))).toBe('A-FORBIDDEN');
		expect(await prisma.purchaseOrder.count()).toBe(1);
	});

	it('other content under the same id is refused and names the stored order', async () => {
		const t = await setup();
		const [nord, cable] = [
			await t.supplier('Nord', { leadTimeDays: 2 }),
			await t.product('Kabel'),
		];
		const first = t.input(nord, { [cable]: '22' });
		const stored = await t.create(first, { place: true });
		const again = async (change: object, place: boolean) =>
			(
				await gql(t.owner, CREATE, {
					spaceId: t.spaceId,
					input: { ...first, ...change },
					place,
				})
			).errors?.[0]?.extensions;
		const other = { lines: [{ productId: cable, quantity: '23' }] };
		const named = {
			reason: 'ORDER_STORED',
			order: {
				id: stored.id,
				number: stored.number,
				status: 'ordered',
				revision: 1,
			},
		};
		expect(await again(other, true)).toMatchObject(named);
		expect(await again({ note: 'x' }, true)).toMatchObject(named);
		// The same as a draft is something else too.
		expect(await again({}, false)).toMatchObject(named);
		// An amount written in another way is the same.
		expect(
			await again(
				{ lines: [{ productId: cable, quantity: '22.0' }] },
				true
			)
		).toBeUndefined();

		const draft = t.input(nord, { [cable]: '5' });
		await t.create(draft);
		const placed = await gql(t.owner, CREATE, {
			spaceId: t.spaceId,
			input: draft,
			place: true,
		});
		expect(placed.errors![0]!.extensions).toMatchObject({
			reason: 'ORDER_STORED',
			order: { id: draft.id, number: null, status: 'draft' },
		});
		expect(await prisma.purchaseOrder.count()).toBe(2);
		expect(await prisma.orderCounter.findFirstOrThrow()).toMatchObject({
			last: 1,
		});
		// The first request gives its answer also after the draft changed.
		await t.update(draft.id, { revision: 1, note: 'later' });
		expect(await t.create(draft)).toMatchObject({ note: 'later' });
	});

	it('ordering a draft again after a lost answer gives the order', async () => {
		const t = await setup();
		const [nord, cable] = [
			await t.supplier('Nord', { leadTimeDays: 2 }),
			await t.product('Kabel'),
		];
		const draft = await t.create(t.input(nord, { [cable]: '1' }));
		const change = {
			revision: 1,
			note: 'Tor 2',
			lines: [{ productId: cable, quantity: '4' }],
		};
		const first = await t.update(draft.id, change, true);
		const second = await t.update(draft.id, change, true);
		expect(second).toEqual(first);
		expect(second.data!.updateOrder).toMatchObject({
			status: 'ordered',
			number: `B-${year()}-001`,
		});
		// Changed since: refused, with the order there is.
		const third = await t.update(
			draft.id,
			{ ...change, note: 'Tor 3' },
			true
		);
		expect(third.errors![0]!.extensions).toMatchObject({
			reason: 'ORDER_NOT_DRAFT',
			order: {
				id: draft.id,
				number: `B-${year()}-001`,
				status: 'ordered',
			},
		});
	});

	it('saving a draft again after a lost answer is no conflict', async () => {
		const t = await setup();
		const [nord, cable] = [
			await t.supplier('Nord'),
			await t.product('Kabel'),
		];
		const draft = await t.create(t.input(nord, { [cable]: '1' }));
		const change = { revision: 1, note: 'Tor 2' };
		const first = await t.update(draft.id, change);
		expect(await t.update(draft.id, change)).toEqual(first);
		expect((await t.one(draft.id)).revision).toBe(2);
	});
});

describe('ordering', () => {
	it('keeps the supplier, order numbers and prices of that moment', async () => {
		const t = await setup();
		const nord = await t.supplier('Nord', { customerNumber: '10-4471' });
		const cable = await t.product('Kabel', undefined, { baseUnit: 'm' });
		const lamp = await t.product('Lampe');
		await t.assign(nord, cable, { orderNumber: 'EN-1', price: '0.7425' });
		const draft = await t.create(
			t.input(nord, { [cable]: '100', [lamp]: '2' })
		);
		const shown = (o: Order) => ({
			supplier: o.supplier.name,
			customerNumber: o.supplier.customerNumber,
			lines: o.lines.map((l) => [l.orderNumber, l.price, l.sum]),
			total: o.total,
			unpriced: o.unpricedLines,
		});
		expect(shown(draft)).toEqual({
			supplier: 'Nord',
			customerNumber: '10-4471',
			lines: [
				['EN-1', '0.7425', '74.25'],
				[null, null, null],
			],
			total: '74.25',
			unpriced: 1,
		});
		const change = async (name: string, price: string) => {
			await prisma.supplier.update({
				where: { id: nord },
				data: { name, customerNumber: name },
			});
			await prisma.supplierProduct.updateMany({
				data: { orderNumber: name, price },
			});
		};
		// A draft follows the supplier.
		await change('Nordwest', '2');
		const now = {
			supplier: 'Nordwest',
			customerNumber: 'Nordwest',
			lines: [
				['Nordwest', '2', '200.00'],
				[null, null, null],
			],
			total: '200.00',
			unpriced: 1,
		};
		expect(shown(await t.one(draft.id))).toEqual(now);
		await t.update(draft.id, { revision: 1 }, true);
		await change('Ost', '3');
		await prisma.supplierProduct.deleteMany();
		await prisma.supplier.update({
			where: { id: nord },
			data: { deletedAt: new Date() },
		});
		const placed = await t.one(draft.id);
		expect(shown(placed)).toEqual(now);
		expect(placed.supplier.gone).toBe(true);
		expect((await t.list()).orders.map(shown)).toEqual([now]);
	});

	it('keeps the names and base units of that moment, also in the files', async () => {
		const t = await setup();
		const nord = await t.supplier('Nord');
		const cable = await t.product('Kabel', 200, { baseUnit: 'm' });
		await t.assign(nord, cable, { price: '2' });
		const roll = await prisma.productUnit.create({
			data: { productId: cable, name: 'Ring', factor: '50' },
		});
		const lines = { [cable]: ['2', roll.id] as [string, string] };
		const [draft, placed, cancelled] = [
			await t.create(t.input(nord, lines)),
			await t.create(t.input(nord, lines), { place: true }),
			await t.create(t.input(nord, lines), { place: true }),
		];
		await ok(t.owner, CANCEL, {
			spaceId: t.spaceId,
			id: cancelled.id,
			revision: 1,
		});
		await prisma.product.update({
			where: { id: cable },
			data: { name: 'Leitung', baseUnit: 'km' },
		});
		const named = async (id: string) => {
			const [l] = (await t.one(id)).lines;
			return [l!.name, l!.baseUnit, l!.quantity];
		};
		expect(await named(draft.id)).toEqual(['Leitung', 'km', '100']);
		expect(await named(placed.id)).toEqual(['Kabel', 'm', '100']);
		expect(await named(cancelled.id)).toEqual(['Kabel', 'm', '100']);
		const { text } = await t.pdf(placed.id);
		expect(text).toContain('Kabel');
		expect(text).toContain('2 Ring (100 m)');
		expect(text).toContain('/ m ');
		expect(text).not.toMatch(/Leitung|km/);
		const rows = (await t.csv()).filter((l) => l.startsWith('B-'));
		expect(rows).toHaveLength(2);
		for (const row of rows) expect(row).toContain(';Kabel;;100;m;');
		// Found by the name on the paper and by the present one.
		for (const search of ['Kabel', 'Leitung'])
			expect(
				(await t.list({ search })).orders.map((o) => o.id)
			).toContain(placed.id);
		// Only the word changed: the open amount is the same number.
		expect((await t.low())[0]!.onOrder).toBe('100');
	});

	it('rounds each line to cents and adds up what is shown', async () => {
		const t = await setup();
		const nord = await t.supplier('Nord');
		const amounts: Record<string, string> = {};
		// 0.005 each; a sum of unrounded ones would be 0.02, floats 0.00.
		for (const name of ['A', 'B', 'C']) {
			const id = await t.product(name);
			await t.assign(nord, id, { price: '0.0050' });
			amounts[id] = '1';
		}
		const big = await t.product('D');
		await t.assign(nord, big, { price: '1.0050' });
		amounts[big] = '100.1';
		const order = await t.create(t.input(nord, amounts));
		expect(order.lines.map((l) => l.sum)).toEqual([
			'0.01',
			'0.01',
			'0.01',
			'100.60',
		]);
		expect(order.total).toBe('100.63');
	});

	it('takes amounts in units and keeps them as entered', async () => {
		const t = await setup();
		const nord = await t.supplier('Nord');
		const cable = await t.product('Kabel');
		const lamp = await t.product('Lampe');
		await t.assign(nord, cable, { price: '0.5' });
		const box = await prisma.productUnit.create({
			data: { productId: cable, name: 'Karton', factor: '12' },
		});
		const of = t.input(nord, { [cable]: ['2', box.id] });
		const order = await t.create(of, { place: true });
		const line = {
			quantity: '24',
			unitName: 'Karton',
			unitQuantity: '2',
			sum: '12.00',
		};
		expect(order.lines[0]).toMatchObject(line);
		// Whatever becomes of the unit.
		await prisma.productUnit.delete({ where: { id: box.id } });
		expect((await t.one(order.id)).lines[0]).toMatchObject(line);
		const refused = async (lines: object[]) =>
			reasonOf(
				await gql(t.owner, CREATE, {
					spaceId: t.spaceId,
					input: { ...of, id: uuidv7(), lines },
				})
			);
		const own = await prisma.productUnit.create({
			data: { productId: cable, name: 'Pack', factor: '6' },
		});
		for (const quantity of ['0', '-1', '999999999999999'])
			expect(
				await refused([{ productId: cable, quantity, unitId: own.id }])
			).toBe('VALIDATION');
		expect(
			await refused([{ productId: lamp, quantity: '1', unitId: own.id }])
		).toBe('VALIDATION');
		expect(
			await refused([
				{ productId: lamp, quantity: '1' },
				{ productId: lamp, quantity: '2' },
			])
		).toBe('ORDER_DUPLICATE');
		expect(
			await refused([{ productId: randomUUID(), quantity: '1' }])
		).toBe('PRODUCT_GONE');
	});

	it('takes the delivery date from the longest lead time, unless one is set', async () => {
		const t = await setup();
		const nord = await t.supplier('Nord', { leadTimeDays: 2 });
		const [cable, lamp] = [
			await t.product('Kabel'),
			await t.product('Lampe'),
		];
		await t.assign(nord, cable, { leadTimeDays: 5 });
		const day = (n: number) =>
			dayIn('Europe/Berlin', new Date(), n).toISOString().slice(0, 10);
		const dateOf = async (lines: Record<string, string>, more = {}) =>
			(await t.create(t.input(nord, lines, more), { place: true }))
				.deliveryOn;
		expect(await dateOf({ [lamp]: '1' })).toBe(day(2));
		expect(await dateOf({ [lamp]: '1', [cable]: '1' })).toBe(day(5));
		expect(await dateOf({ [cable]: '1' }, { deliveryOn: day(9) })).toBe(
			day(9)
		);
		const draft = await t.create(t.input(nord, { [cable]: '1' }));
		expect(draft.deliveryOn).toBeNull();
		expect(draft.lines[0]!.leadTimeDays).toBe(5);
		const slow = await t.supplier('Irgendwann');
		expect(
			(await t.create(t.input(slow, { [cable]: '1' }), { place: true }))
				.deliveryOn
		).toBeNull();
	});

	it('is overdue once the day has passed and nothing came', async () => {
		const t = await setup();
		const [nord, cable] = [
			await t.supplier('Nord'),
			await t.product('Kabel'),
		];
		const day = (n: number) =>
			dayIn('Europe/Berlin', new Date(), n).toISOString().slice(0, 10);
		const overdue = async (deliveryOn: string, place: boolean) =>
			(
				await t.create(
					t.input(nord, { [cable]: '1' }, { deliveryOn }),
					{
						place,
					}
				)
			).overdue;
		expect(await overdue(day(-1), true)).toBe(true);
		expect(await overdue(day(0), true)).toBe(false);
		expect(await overdue(day(-1), false)).toBe(false);
		await prisma.purchaseOrder.updateMany({
			data: { status: 'delivered' },
		});
		expect((await t.list()).orders.some((o) => o.overdue)).toBe(false);
	});
});

describe('the status', () => {
	it('drafts change freely, an ordered one does not', async () => {
		const t = await setup();
		const [nord, sued] = [
			await t.supplier('Nord'),
			await t.supplier('Süd'),
		];
		const [cable, lamp] = [
			await t.product('Kabel'),
			await t.product('Lampe'),
		];
		const hall = await t.place('Halle');
		const draft = await t.create(
			t.input(
				nord,
				{ [cable]: '1' },
				{ note: ' Tor 2 ', locationId: hall }
			)
		);
		expect(draft).toMatchObject({
			note: 'Tor 2',
			location: { name: 'Halle' },
			revision: 1,
		});
		const changed = await t.update(draft.id, {
			revision: 1,
			supplierId: sued,
			locationId: null,
			lines: [
				{ productId: lamp, quantity: '4' },
				{ productId: cable, quantity: '2.5' },
			],
		});
		expect(changed.data!.updateOrder).toMatchObject({
			supplier: { name: 'Süd' },
			location: null,
			note: 'Tor 2',
			revision: 2,
			lines: [
				{ name: 'Lampe', quantity: '4' },
				{ name: 'Kabel', quantity: '2.5' },
			],
		});
		await t.update(draft.id, { revision: 2 }, true);
		const before = await t.one(draft.id);
		expect(before.orderedBy).toEqual({
			name: expect.any(String) as string,
		});
		for (const [change, place] of [
			[{ note: 'X' }, false],
			[{ lines: [] }, false],
			[{}, true],
		] as const)
			expect(
				reasonOf(
					await t.update(draft.id, { revision: 3, ...change }, place)
				)
			).toBe('ORDER_NOT_DRAFT');
		expect(
			reasonOf(
				await gql(t.owner, DELETE, {
					spaceId: t.spaceId,
					id: draft.id,
					revision: 3,
				})
			)
		).toBe('ORDER_NOT_DRAFT');
		expect(await t.one(draft.id)).toEqual(before);
	});

	it('a stale draft is refused and tells what is saved, without prices', async () => {
		const t = await setup();
		const [nord, cable] = [
			await t.supplier('Nord'),
			await t.product('Kabel'),
		];
		await t.assign(nord, cable, { price: PRICE });
		const draft = await t.create(t.input(nord, { [cable]: '1' }));
		await t.update(draft.id, {
			revision: 1,
			lines: [{ productId: cable, quantity: '10' }],
		});
		for (const place of [false, true]) {
			const stale = await t.update(
				draft.id,
				{ revision: 1, note: 'Meins' },
				place
			);
			expect(reasonOf(stale)).toBe('CONFLICT');
			expect(stale.errors![0]!.extensions.current).toMatchObject({
				revision: 2,
				note: null,
				lines: [{ name: 'Kabel', quantity: '10' }],
			});
			expect(JSON.stringify(stale)).not.toMatch(LEAK);
		}
		expect(await t.one(draft.id)).toMatchObject({
			status: 'draft',
			note: null,
		});
	});

	it('two who order the same draft give it one number', async () => {
		const t = await setup();
		const [nord, cable] = [
			await t.supplier('Nord'),
			await t.product('Kabel'),
		];
		const draft = await t.create(t.input(nord, { [cable]: '1' }));
		const both = await Promise.all(
			[t.owner, await t.guest('member')].map((auth) =>
				t.update(draft.id, { revision: 1 }, true, auth)
			)
		);
		expect(both.map(reasonOf).filter(Boolean)).toEqual(['ORDER_NOT_DRAFT']);
		expect(await prisma.orderCounter.findFirstOrThrow()).toMatchObject({
			last: 1,
		});
	});

	it('is cancelled as long as nothing arrived, and keeps its number', async () => {
		const t = await setup();
		const [nord, cable] = [
			await t.supplier('Nord'),
			await t.product('Kabel'),
		];
		const make = (place: boolean) =>
			t.create(t.input(nord, { [cable]: '5' }), { place });
		const cancel = (id: string, revision: number) =>
			gql(t.owner, CANCEL, { spaceId: t.spaceId, id, revision });
		const order = await make(true);
		expect(reasonOf(await cancel(order.id, 7))).toBe('CONFLICT');
		const res = await cancel(order.id, order.revision);
		expect(res.data!.cancelOrder).toMatchObject({
			status: 'cancelled',
			number: order.number,
			cancelledBy: { name: expect.any(String) as string },
		});
		expect(reasonOf(await cancel(order.id, order.revision + 1))).toBe(
			'ORDER_NOT_OPEN'
		);
		const draft = await make(false);
		expect(reasonOf(await cancel(draft.id, 1))).toBe('ORDER_NOT_OPEN');
		const arrived = await make(true);
		await prisma.purchaseOrderLine.updateMany({
			where: { orderId: arrived.id },
			data: { received: 1 },
		});
		expect(reasonOf(await cancel(arrived.id, arrived.revision))).toBe(
			'ORDER_NOT_OPEN'
		);
	});
});

describe('what is on its way', () => {
	it('is taken off the proposal, which names the preferred supplier', async () => {
		const t = await setup();
		const nord = await t.supplier('Nord');
		const [cable, lamp] = [
			await t.product('Kabel', 30),
			await t.product('Lampe', 10),
		];
		await t.assign(nord, cable, { orderNumber: 'EN-1', price: '2.4' });
		expect(await t.low()).toEqual([
			{
				product: { name: 'Kabel' },
				suggestedQuantity: '30',
				suggestedUnit: null,
				onOrder: '0',
				preferredSupplier: {
					supplier: { name: 'Nord' },
					orderNumber: 'EN-1',
					price: '2.4',
				},
			},
			{
				product: { name: 'Lampe' },
				suggestedQuantity: '10',
				suggestedUnit: null,
				onOrder: '0',
				preferredSupplier: null,
			},
		]);
		const amounts = async () =>
			(await t.low()).map((l) => [l.onOrder, l.suggestedQuantity]);
		// A draft is no order yet.
		await t.create(t.input(nord, { [cable]: '20' }));
		expect(await amounts()).toEqual([
			['0', '30'],
			['0', '10'],
		]);
		const order = await t.create(
			t.input(nord, { [cable]: '20', [lamp]: '15' }),
			{ place: true }
		);
		expect(await amounts()).toEqual([
			['20', '10'],
			['15', '0'],
		]);
		const line = (data: object) =>
			prisma.purchaseOrderLine.updateMany({
				where: { orderId: order.id, productId: cable },
				data,
			});
		await line({ received: 5 });
		expect((await amounts())[0]).toEqual(['15', '15']);
		// More came than was ordered: nothing is on its way.
		await line({ received: 25 });
		expect((await amounts())[0]).toEqual(['0', '30']);
		await line({ received: 5, closed: true });
		expect((await amounts())[0]).toEqual(['0', '30']);
	});

	it('is covered by whole reorder units of what is still missing', async () => {
		const t = await setup();
		const [nord, cable] = [
			await t.supplier('Nord'),
			await t.product('Kabel', 30),
		];
		const box = await prisma.productUnit.create({
			data: { productId: cable, name: 'Karton', factor: '12' },
		});
		await prisma.productSpaceSetting.updateMany({
			data: { reorderQuantity: 1, reorderUnitId: box.id },
		});
		const boxes = async () => {
			const [l] = await t.low();
			return [l!.suggestedQuantity, l!.suggestedUnit?.name];
		};
		expect(await boxes()).toEqual(['3', 'Karton']);
		await t.create(t.input(nord, { [cable]: '10' }), { place: true });
		expect(await boxes()).toEqual(['2', 'Karton']);
	});

	it('keeps the automatic entry off the shopping list, not one made by hand', async () => {
		const t = await setup();
		const nord = await t.supplier('Nord');
		const [cable, lamp] = [
			await t.product('Kabel', 30),
			await t.product('Lampe', 10),
		];
		const add = `mutation ($input: AddShoppingItemInput!) { addShoppingItem(input: $input) { id } }`;
		await ok(t.owner, add, {
			input: {
				id: uuidv7(),
				spaceId: t.spaceId,
				productId: lamp,
				quantity: '3',
			},
		});
		const setting = `mutation ($spaceId: ID!, $productId: ID!, $input: ProductSettingInput!) {
			setProductSetting(spaceId: $spaceId, productId: $productId, input: $input) { revision } }`;
		let revision = 1;
		const minimum = async (minQuantity: string) =>
			ok(t.owner, setting, {
				spaceId: t.spaceId,
				productId: cable,
				input: { minQuantity, revision: revision++ },
			});
		await minimum('30');
		const list = async () =>
			(await t.shopping())
				.map((i) => [i.name, i.source, i.quantity, i.onOrder])
				.sort();
		const byHand = ['Lampe', 'manual', '3'];
		expect(await list()).toEqual([
			['Kabel', 'minStock', '30', null],
			[...byHand, null],
		]);
		const order = await t.create(
			t.input(nord, { [cable]: '30', [lamp]: '10' }),
			{ place: true }
		);
		expect(await list()).toEqual([[...byHand, '10']]);
		// It does not come back while the order covers what is missing.
		await minimum('28');
		expect(await list()).toEqual([[...byHand, '10']]);
		await minimum('40');
		expect(await list()).toEqual([
			['Kabel', 'minStock', '10', '30'],
			[...byHand, '10'],
		]);
		await ok(t.owner, CANCEL, {
			spaceId: t.spaceId,
			id: order.id,
			revision: order.revision,
		});
		expect(await list()).toEqual([
			['Kabel', 'minStock', '40', null],
			[...byHand, null],
		]);
	});

	it('taking a line off while it is ordered does not silence it for good', async () => {
		const t = await setup();
		const [nord, cable] = [
			await t.supplier('Nord'),
			await t.product('Kabel', 30),
		];
		const add = `mutation ($input: AddShoppingItemInput!) { addShoppingItem(input: $input) { id } }`;
		const id = uuidv7();
		await ok(t.owner, add, {
			input: { id, spaceId: t.spaceId, productId: cable },
		});
		const order = await t.create(t.input(nord, { [cable]: '30' }), {
			place: true,
		});
		await ok(
			t.owner,
			`mutation ($id: ID!) { removeShoppingItem(id: $id) }`,
			{ id }
		);
		expect(await t.shopping()).toEqual([]);
		await ok(t.owner, CANCEL, {
			spaceId: t.spaceId,
			id: order.id,
			revision: order.revision,
		});
		expect((await t.shopping()).map((i) => i.source)).toEqual(['minStock']);
	});

	it('what an order leaves missing comes back when its line goes', async () => {
		const t = await setup();
		const [nord, cable] = [
			await t.supplier('Nord'),
			await t.product('Kabel', 20),
		];
		const id = uuidv7();
		await ok(
			t.owner,
			`mutation ($input: AddShoppingItemInput!) { addShoppingItem(input: $input) { id } }`,
			{ input: { id, spaceId: t.spaceId, productId: cable } }
		);
		await t.create(t.input(nord, { [cable]: '5' }), { place: true });
		await ok(
			t.owner,
			`mutation ($id: ID!) { removeShoppingItem(id: $id, ordered: true) }`,
			{ id }
		);
		expect(await t.shopping()).toMatchObject([
			{ source: 'minStock', quantity: '15', onOrder: '5' },
		]);
		expect(await prisma.shoppingSnooze.count()).toBe(0);
	});

	it('the proposal names what is in drafts and does not take it off', async () => {
		const t = await setup();
		const [nord, cable] = [
			await t.supplier('Nord'),
			await t.product('Kabel', 20),
		];
		await t.create(t.input(nord, { [cable]: '15' }));
		await t.create(t.input(nord, { [cable]: '3' }), { place: true });
		expect(
			await ok(
				t.owner,
				`query ($spaceId: ID!) { lowStock(spaceId: $spaceId) { suggestedQuantity onOrder inDrafts } }`,
				{ spaceId: t.spaceId }
			)
		).toEqual([{ suggestedQuantity: '17', onOrder: '3', inDrafts: '15' }]);
	});
});

describe('the list', () => {
	it('finds by number, supplier and product, by status, in pages', async () => {
		const t = await setup();
		const [nord, sued] = [
			await t.supplier('Nord'),
			await t.supplier('Süd'),
		];
		const [cable, lamp] = [
			await t.product('Kabel'),
			await t.product('Lampe'),
		];
		const a = await t.create(t.input(nord, { [cable]: '1' }), {
			place: true,
		});
		const b = await t.create(t.input(sued, { [lamp]: '1', [cable]: '2' }));
		const ids = async (vars: object) =>
			(await t.list(vars)).orders.map((o) => o.id);
		expect(await ids({})).toEqual([b.id, a.id]);
		expect(await ids({ search: a.number!.slice(-3) })).toEqual([a.id]);
		expect(await ids({ search: ' süd' })).toEqual([b.id]);
		expect(await ids({ search: 'KABEL' })).toEqual([b.id, a.id]);
		expect(await ids({ search: 'Lampe' })).toEqual([b.id]);
		expect(await ids({ status: ['draft'] })).toEqual([b.id]);
		expect(await ids({ status: ['ordered', 'partial'] })).toEqual([a.id]);
		const page = await t.list({ take: 1 });
		expect(page).toMatchObject({ hasMore: true, orders: [{ id: b.id }] });
		expect(await t.list({ take: 1, skip: 1 })).toMatchObject({
			hasMore: false,
			orders: [{ id: a.id }],
		});
		for (const take of [0, 101])
			expect(
				reasonOf(await gql(t.owner, LIST, { spaceId: t.spaceId, take }))
			).toBe('VALIDATION');
		await prisma.purchaseOrderLine.updateMany({
			where: { orderId: b.id, productId: lamp },
			data: { received: 1 },
		});
		expect(await t.one(b.id)).toMatchObject({
			lineCount: 2,
			receivedCount: 1,
		});
	});
});

describe('deleting', () => {
	const remove = (t: Setup, what: string, id: string) =>
		gql(
			t.owner,
			what === 'location'
				? `mutation ($spaceId: ID!, $id: ID!) { deleteLocation(id: $id, revision: 1) }`.replace(
						'$spaceId: ID!, ',
						''
					)
				: `mutation ($spaceId: ID!, $id: ID!) { delete${what}(spaceId: $spaceId, id: $id, revision: 1) }`,
			what === 'location' ? { id } : { spaceId: t.spaceId, id }
		);

	it('a product is refused while it is on its way', async () => {
		const t = await setup();
		const [nord, cable] = [
			await t.supplier('Nord'),
			await t.product('Kabel'),
		];
		await t.create(t.input(nord, { [cable]: '1' }));
		const order = await t.create(t.input(nord, { [cable]: '1' }), {
			place: true,
		});
		expect(reasonOf(await remove(t, 'Product', cable))).toBe('ON_ORDER');
		await prisma.purchaseOrderLine.updateMany({
			where: { orderId: order.id },
			data: { closed: true },
		});
		expect(await remove(t, 'Product', cable)).toEqual({
			data: { deleteProduct: true },
		});
		// It stays readable on both.
		for (const o of (await t.list()).orders)
			expect(o.lines).toMatchObject([
				{ name: 'Kabel', gone: true, product: null },
			]);
	});

	it('a location leaves the order without one', async () => {
		const t = await setup();
		const [nord, cable] = [
			await t.supplier('Nord'),
			await t.product('Kabel'),
		];
		const hall = await t.place('Halle');
		const shelf = await prisma.location.create({
			data: {
				spaceId: t.spaceId,
				name: 'Regal',
				type: 'shelf',
				parentId: hall,
			},
		});
		const order = await t.create(
			t.input(nord, { [cable]: '1' }, { locationId: shelf.id })
		);
		expect(await remove(t, 'location', hall)).toEqual({
			data: { deleteLocation: true },
		});
		expect((await t.one(order.id)).location).toBeNull();
		expect(
			reasonOf(
				await t.update(order.id, { revision: 1, locationId: shelf.id })
			)
		).toBe('CONFLICT');
	});

	it('a merge moves the lines: drafts add up, ordered ones keep both', async () => {
		const t = await setup();
		const nord = await t.supplier('Nord');
		const [keep, drop] = [
			await t.product('Kabel', 30),
			await t.product('Kable'),
		];
		const unit = (productId: string) =>
			prisma.productUnit.create({
				data: { productId, name: 'Rolle', factor: '10' },
			});
		const [kept, dropped] = [await unit(keep), await unit(drop)];
		await t.assign(nord, keep, { price: '2' });
		await t.assign(nord, drop, { price: '3' });
		const only = await t.create(
			t.input(nord, { [drop]: ['1', dropped.id] })
		);
		const rolls = await t.create(
			t.input(nord, {
				[drop]: ['2', dropped.id],
				[keep]: ['1', kept.id],
			})
		);
		const mixed = await t.create(
			t.input(nord, { [drop]: '5', [keep]: ['1', kept.id] })
		);
		const placed = await t.create(
			t.input(nord, { [drop]: '5', [keep]: '1' }),
			{ place: true }
		);
		const pair = { spaceId: t.spaceId, keepId: keep, dropId: drop };
		expect(await ok(t.owner, PREVIEW, pair)).toEqual({
			sharedDrafts: 2,
			sharedOrders: 1,
		});
		await ok(t.owner, MERGE, pair);
		const lines = async (id: string) =>
			(await t.one(id)).lines.map((l) => [
				l.product?.id,
				l.quantity,
				l.unitName,
				l.unitQuantity,
				l.price,
			]);
		expect(await lines(only.id)).toEqual([[keep, '10', 'Rolle', '1', '2']]);
		expect(await lines(rolls.id)).toEqual([
			[keep, '30', 'Rolle', '3', '2'],
		]);
		expect(await lines(mixed.id)).toEqual([[keep, '15', null, null, '2']]);
		expect(await lines(placed.id)).toEqual([
			[keep, '5', null, null, '3'],
			[keep, '1', null, null, '2'],
		]);
		expect((await t.one(placed.id)).lines.map((l) => l.name)).toEqual([
			'Kable',
			'Kabel',
		]);
		// Both count, and who has a draft open learns of it.
		expect((await t.low())[0]!.onOrder).toBe('6');
		expect((await t.one(mixed.id)).revision).toBe(2);
		// Its unit is one of the kept product: saving it again works.
		const line = await prisma.purchaseOrderLine.findFirstOrThrow({
			where: { orderId: rolls.id },
		});
		expect(line.unitId).toBe(kept.id);
	});
});

describe('files', () => {
	async function placed(t: Setup, place = true) {
		const nord = await t.supplier('Kabel & Co/Nord', {
			customerNumber: '10-4471',
		});
		const cable = await t.product('NYM-J', undefined, { baseUnit: 'm' });
		const trap = await t.product('=1+1');
		await t.assign(nord, cable, { orderNumber: 'EN-10315', price: PRICE });
		const roll = await prisma.productUnit.create({
			data: { productId: cable, name: 'Ring', factor: '50' },
		});
		return t.create(
			t.input(
				nord,
				{ [cable]: ['2', roll.id], [trap]: '3' },
				{
					deliveryOn: '2030-01-05',
					locationId: await t.place('Halle'),
					note: 'Bitte an Tor 2',
				}
			),
			{ place }
		);
	}

	it('the PDF has what the supplier needs, prices only for managers', async () => {
		const t = await setup({ org: true });
		const order = await placed(t);
		const { text, headers } = await t.pdf(order.id);
		for (const part of [
			'Bestellung',
			order.number!,
			'Elektro Brandt',
			'Lager Süd',
			'Kabel & Co/Nord',
			'10-4471',
			'05.01.2030',
			'Halle',
			'Bitte an Tor 2',
			'NYM-J',
			'EN-10315',
			'2 Ring (100 m)',
			'3 Stück',
			'7,1234',
			'712,34',
		])
			expect(text).toContain(part);
		expect(text).not.toContain('Entwurf');
		expect(headers['content-type']).toBe('application/pdf');
		expect(headers['content-disposition']).toContain(
			`attachment; filename="${order.number}-Kabel-Co-Nord-Bestellung-${new Date().toISOString().slice(0, 10)}.pdf"`
		);
		for (const role of ['member', 'viewer'] as const) {
			const { text } = await t.pdf(order.id, await t.guest(role));
			expect(text).toContain('EN-10315');
			expect(text).toContain('2 Ring (100 m)');
			expect(text).not.toMatch(LEAK);
			expect(text).not.toMatch(/€|EUR|Preis|Summe|Gesamt/);
		}
		expect((await t.pdf(order.id, t.owner, 'en')).text).toContain(
			'Purchase order'
		);
	});

	it('the PDF cuts no name, no order number and no large total', async () => {
		const t = await setup();
		const nord = await t.supplier('Nord');
		const cable = await t.product('Kabel '.repeat(40) + 'ENDE');
		const lamp = await t.product('Lampe');
		await t.assign(nord, cable, {
			orderNumber: 'EN-10315-'.repeat(26) + 'ZZZ',
			price: '12345678.9',
		});
		const order = await t.create(
			t.input(nord, { [cable]: '10', [lamp]: '1' }),
			{ place: true }
		);
		const { text } = await t.pdf(order.id);
		expect(text).toContain('ENDE');
		expect(text.replace(/\s/g, '')).toContain('ZZZ');
		expect(text).toContain('Gesamt netto (1 Position ohne Preis)');
		expect(text).toMatch(/123\.456\.789,00 €\s+Seite/);
	});

	it('the PDF of a draft and of a cancelled one says so', async () => {
		const t = await setup();
		const draft = await placed(t, false);
		expect((await t.pdf(draft.id)).text).toContain('Entwurf');
		await t.update(draft.id, { revision: 1 }, true);
		await ok(t.owner, CANCEL, {
			spaceId: t.spaceId,
			id: draft.id,
			revision: 2,
		});
		expect((await t.pdf(draft.id)).text).toContain('Storniert');
	});

	it('the export has one line per position, prices only for managers', async () => {
		const t = await setup();
		const order = await placed(t);
		const rows = (await t.csv()).map((l) => l.split(';'));
		expect(rows).toHaveLength(3);
		const [head, first, second] = rows as [string[], string[], string[]];
		const cell = (row: string[], name: string) => row[head.indexOf(name)];
		expect(cell(first, 'Bestellung')).toBe(order.number);
		expect(cell(first, 'Status')).toBe('Bestellt');
		expect(cell(first, 'Lieferant')).toBe('Kabel & Co/Nord');
		expect(cell(first, 'Artikel')).toBe('NYM-J');
		expect(cell(first, 'Menge')).toBe('100');
		expect(cell(first, 'Einheit')).toBe('m');
		expect(cell(first, 'Menge wie bestellt')).toBe('2 Ring');
		expect(cell(first, 'Liefertermin')).toBe('05.01.2030');
		expect(cell(first, 'Lieferort')).toBe('Halle');
		expect(cell(first, 'Nettopreis in EUR')).toBe('7,1234');
		expect(cell(first, 'Summe netto in EUR')).toBe('712,34');
		// A name is no formula.
		expect(cell(second, 'Artikel')).toBe("'=1+1");
		expect(cell(second, 'Summe netto in EUR')).toBe('');
		const member = await t.csv(await t.guest('member'));
		expect(member).toHaveLength(3);
		expect(member.join()).not.toMatch(LEAK);
		expect(member[0]).not.toMatch(/EUR|Preis/);
		expect(member[1]!.split(';')).toHaveLength(
			member[0]!.split(';').length
		);
	});
});

describe('access', () => {
	/// Every operation, each on an order of its own.
	async function operations(t: Setup) {
		const { spaceId } = t;
		const nord = await t.supplier('Nord');
		const cable = await t.product('Kabel');
		await t.assign(nord, cable, { price: PRICE });
		const make = (place: boolean) =>
			t.create(t.input(nord, { [cable]: '1' }), { place });
		const [draft, other, gone, open] = [
			await make(false),
			await make(false),
			await make(false),
			await make(true),
		];
		const read: [string, string, object][] = [
			['list', LIST, { spaceId }],
			['one', ONE, { spaceId, id: open.id }],
		];
		const write: [string, string, object][] = [
			[
				'create',
				CREATE,
				{ spaceId, input: t.input(nord, { [cable]: '1' }) },
			],
			[
				'change',
				UPDATE,
				{ spaceId, id: draft.id, input: { revision: 1, note: 'X' } },
			],
			[
				'order',
				UPDATE,
				{ spaceId, id: other.id, input: { revision: 1 }, place: true },
			],
		];
		const discard: typeof write = [
			['delete', DELETE, { spaceId, id: gone.id, revision: 1 }],
		];
		const cancel: typeof write = [
			['cancel', CANCEL, { spaceId, id: open.id, revision: 1 }],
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
		const files = async (auth: Auth) => [
			(await t.file(`orders/${draft.id}/order.pdf`, auth)).statusCode,
			(await t.file('export/orders.csv', auth)).statusCode,
		];
		return { read, write, discard, cancel, results, each, files };
	}

	it.each([
		[undefined, 'NOT_FOUND', 'NOT_FOUND', 'NOT_FOUND', 404],
		['viewer', 'ok', 'A-FORBIDDEN', 'A-FORBIDDEN', 200],
		['member', 'ok', 'ok', 'A-FORBIDDEN', 200],
		['manager', 'ok', 'ok', 'ok', 200],
	] as const)(
		'%s: reading %s, ordering %s, cancelling %s',
		async (role, reads, writes, cancels, status) => {
			const t = await setup({ org: true });
			const { read, write, discard, cancel, results, each, files } =
				await operations(t);
			const user = await t.guest(role);
			expect(await files(user)).toEqual([status, status]);
			expect(await results(user, read)).toEqual(each(read, reads));
			expect(await results(user, write)).toEqual(each(write, writes));
			expect(await results(user, discard)).toEqual(each(discard, writes));
			expect(await results(user, cancel)).toEqual(each(cancel, cancels));
			const nobody = { token: 'x', userId: '' };
			for (const of of [read, write, discard, cancel])
				expect(await results(nobody, of)).toEqual(each(of, 'A-AUTH'));
			expect(await files(nobody)).toEqual([401, 401]);
		}
	);

	it('with the module off everything stays readable, nothing new comes', async () => {
		const t = await setup();
		const { read, write, discard, cancel, results, each, files } =
			await operations(t);
		await prisma.space.updateMany({ data: { modules: ['minStock'] } });
		expect(await results(t.owner, read)).toEqual(each(read, 'ok'));
		expect(await files(t.owner)).toEqual([200, 200]);
		expect(await results(t.owner, write)).toEqual(
			each(write, 'MODULE_OFF')
		);
		expect(await ok(t.owner, HAS, { id: t.spaceId })).toEqual({
			hasOrders: true,
		});
		// What is there can be put away.
		expect(await results(t.owner, discard)).toEqual(each(discard, 'ok'));
		expect(await results(t.owner, cancel)).toEqual(each(cancel, 'ok'));
		const empty = await t.space('Leer');
		expect(await ok(t.owner, HAS, { id: empty })).toEqual({
			hasOrders: false,
		});
	});

	it('an order is found only through its own space', async () => {
		const t = await setup();
		const { results, each, read, cancel } = await operations(t);
		const van = await t.space('Fahrzeug');
		const away = [...read.slice(1), ...cancel].map(
			([name, query, vars]) =>
				[name, query, { ...vars, spaceId: van }] as [
					string,
					string,
					object,
				]
		);
		expect(await results(t.owner, away)).toEqual(each(away, 'NOT_FOUND'));
		const id = (read[1]![2] as { id: string }).id;
		const res = await app.inject({
			method: 'GET',
			url: `/api/v1/spaces/${van}/orders/${id}/order.pdf`,
			headers: { authorization: `Bearer ${t.owner.token}` },
		});
		expect(res.statusCode).toBe(404);
	});

	it('takes only suppliers, products and locations of the own catalog and space', async () => {
		const t = await setup({ org: true });
		const nord = await t.supplier('Nord');
		const cable = await t.product('Kabel');
		const hidden = await t.product('Geheim', undefined, {
			settings: undefined,
		});
		const other = await signUpAndSignIn(app, { email: 'o@example.com' });
		const foreign = await prisma.supplier.create({
			data: { ownerUserId: other.userId, name: 'Fremd' },
		});
		const van = await t.space('Fahrzeug');
		const inVan = await prisma.location.create({
			data: { spaceId: van, name: 'Kiste', type: 'bin' },
		});
		const guest = await signUpAndSignIn(app, { email: 'g@example.com' });
		await prisma.spaceGrant.create({
			data: { spaceId: t.spaceId, userId: guest.userId, role: 'member' },
		});
		await prisma.member.create({
			data: {
				id: randomUUID(),
				organizationId: t.organizationId!,
				userId: guest.userId,
				role: 'member',
				createdAt: new Date(),
			},
		});
		const refused = async (of: object) =>
			reasonOf(
				await gql(guest, CREATE, { spaceId: t.spaceId, input: of })
			);
		expect(await refused(t.input(foreign.id, { [cable]: '1' }))).toBe(
			'SUPPLIER_GONE'
		);
		expect(
			await refused(
				t.input(nord, { [cable]: '1' }, { locationId: inVan.id })
			)
		).toBe('VALIDATION');
		// A member of the organization sees the whole catalog.
		expect(await refused(t.input(nord, { [hidden]: '1' }))).toBeUndefined();
	});

	it('a guest adds only products they see, and keeps the others', async () => {
		const t = await setup();
		const [nord, cable] = [
			await t.supplier('Nord'),
			await t.product('Kabel'),
		];
		const hidden = await t.product('Geheim', undefined, {
			settings: undefined,
		});
		const member = await t.guest('member');
		const refused = await gql(member, CREATE, {
			spaceId: t.spaceId,
			input: t.input(nord, { [hidden]: '1' }),
		});
		expect(reasonOf(refused)).toBe('PRODUCT_GONE');
		const draft = await t.create(t.input(nord, { [hidden]: '1' }));
		const res = await t.update(
			draft.id,
			{
				revision: 1,
				lines: [
					{ productId: hidden, quantity: '2' },
					{ productId: cable, quantity: '1' },
				],
			},
			false,
			member
		);
		expect(res.data!.updateOrder).toMatchObject({
			lines: [
				{ product: null, name: 'Geheim', gone: false, quantity: '2' },
				{ product: { id: cable } },
			],
		});
	});
});

describe('prices', () => {
	it.each([false, true])(
		'reach nobody without the right, anywhere (organization: %s)',
		async (org) => {
			const t = await setup({ org });
			const nord = await t.supplier('Nord');
			const cable = await t.product('Kabel', 30);
			await t.assign(nord, cable, { price: PRICE });
			const { spaceId } = t;
			for (const role of ['viewer', 'member', 'manager'] as const) {
				const user = await t.guest(role);
				const seen = role === 'manager';
				const draft = await t.create(t.input(nord, { [cable]: '10' }));
				const open = await t.create(t.input(nord, { [cable]: '10' }), {
					place: true,
				});
				const answers = [
					await gql(user, LIST, { spaceId }),
					await gql(user, ONE, { spaceId, id: draft.id }),
					await gql(user, ONE, { spaceId, id: open.id }),
					await gql(user, LOW, { spaceId }),
				];
				for (const res of answers) {
					expect(res.errors).toBeUndefined();
					if (seen) expect(JSON.stringify(res)).toMatch(LEAK);
					else expect(JSON.stringify(res)).not.toMatch(LEAK);
				}
				const order = answers[2]!.data!.order as Order;
				if (seen)
					expect(order).toMatchObject({
						total: '71.23',
						unpricedLines: 0,
						lines: [{ price: '7.1234', sum: '71.23' }],
					});
				else
					expect(order).toMatchObject({
						total: null,
						unpricedLines: null,
						lines: [{ price: null, sum: null }],
					});
				// Searching for a value finds nothing.
				for (const search of ['7.1234', '71.23', '71,23'])
					expect((await t.list({ search }, user)).orders).toEqual([]);
				if (role === 'viewer') continue;
				const more = [
					await gql(user, CREATE, {
						spaceId,
						input: t.input(nord, { [cable]: '10' }),
						place: true,
					}),
					await gql(user, UPDATE, {
						spaceId,
						id: draft.id,
						input: { revision: 1 },
						place: true,
					}),
					// Stale, gone, empty.
					await gql(user, UPDATE, {
						spaceId,
						id: (await t.create(t.input(nord, { [cable]: '10' })))
							.id,
						input: { revision: 9 },
					}),
					await gql(user, DELETE, {
						spaceId,
						id: open.id,
						revision: 1,
					}),
					await gql(user, CANCEL, {
						spaceId,
						id: open.id,
						revision: 9,
					}),
				];
				if (!seen)
					for (const res of more)
						expect(JSON.stringify(res)).not.toMatch(LEAK);
			}
			// What the member ordered has the price of the supplier all the same.
			expect(
				(await t.list({ status: ['ordered'] })).orders.every(
					(o) => o.total === '71.23'
				)
			).toBe(true);
			// Nor does the change log name one, though only managers read it.
			const { entries } = await ok<{ entries: object[] }>(t.owner, LOG, {
				spaceId,
			});
			expect(entries.length).toBeGreaterThan(5);
			expect(JSON.stringify(entries)).not.toMatch(LEAK);
		}
	);

	it('an admin of the organization sees them without a grant', async () => {
		const t = await setup({ org: true });
		const [nord, cable] = [
			await t.supplier('Nord'),
			await t.product('Kabel'),
		];
		await t.assign(nord, cable, { price: '2' });
		const { id } = await t.create(t.input(nord, { [cable]: '10' }));
		const admin = await signUpAndSignIn(app, { email: 'a@example.com' });
		await prisma.member.create({
			data: {
				id: randomUUID(),
				organizationId: t.organizationId!,
				userId: admin.userId,
				role: 'admin',
				createdAt: new Date(),
			},
		});
		expect((await t.one(id, admin)).total).toBe('20.00');
	});
});

it('the change log tells who created, ordered and cancelled', async () => {
	const t = await setup();
	const [nord, cable] = [await t.supplier('Nord'), await t.product('Kabel')];
	const draft = await t.create(t.input(nord, { [cable]: '1' }));
	const thrown = await t.create(t.input(nord, {}));
	await ok(t.owner, DELETE, {
		spaceId: t.spaceId,
		id: thrown.id,
		revision: 1,
	});
	// Changing a draft is not told.
	await t.update(draft.id, { revision: 1, note: 'X' });
	await t.update(draft.id, { revision: 2 }, true);
	await ok(t.owner, CANCEL, {
		spaceId: t.spaceId,
		id: draft.id,
		revision: 3,
	});
	await prisma.user.updateMany({ data: { locale: 'de' } });
	const { entries } = await ok<{
		entries: { changed: string; what: string[] }[];
	}>(t.owner, LOG, { spaceId: t.spaceId });
	const number = `B-${year()}-001`;
	expect(entries.reverse()).toEqual([
		{
			changed: 'Bestellung',
			what: ['Entwurf für „Nord“ angelegt'],
		},
		{
			changed: 'Bestellung',
			what: ['Entwurf für „Nord“ angelegt'],
		},
		{ changed: 'Bestellung', what: ['Entwurf für „Nord“ gelöscht'] },
		{ changed: number, what: ['Bestellt bei „Nord“'] },
		{ changed: number, what: ['Bestellung storniert'] },
	]);
});
