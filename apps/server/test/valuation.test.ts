import { randomUUID } from 'node:crypto';
import * as mupdf from 'mupdf';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@better-auth/cimd/node', () => import('./helpers/mcp.js'));

// Passes everything on, and says which connection the stock was read with.
vi.mock('../src/services/MinStockService.js', async (importOriginal) => {
	const all =
		await importOriginal<
			typeof import('../src/services/MinStockService.js')
		>();
	return { ...all, onHand: vi.fn(all.onHand) };
});

import prisma from '../src/database.js';
import { Prisma } from '../src/generated/prisma/client.js';
import { buildServer } from '../src/server.js';
import { onHand } from '../src/services/MinStockService.js';
import { dayStart } from '../src/services/ValuationService.js';
import { connectChat, resetMcp, rpc } from './helpers/mcp.js';
import { signUpAndSignIn } from './helpers/session.js';
import { uuidv7 } from './helpers/uuid.js';

vi.setConfig({ testTimeout: 60_000 });

const app = buildServer();
beforeEach(resetMcp);

type Auth = { token: string; userId: string; cookie: string };
type Res = {
	data?: Record<string, unknown> | null;
	errors?: { extensions: { code: string; reason?: string } }[];
};
type Step = {
	kind: string;
	quantity: string | null;
	price: string | null;
	averagePrice: string | null;
	stock: string;
	note: string | null;
	mergedName: string | null;
	order: { number: string } | null;
	project: { name: string } | null;
};
type Prices = {
	averagePrice: string | null;
	stock: string;
	lastPurchase: { price: string; order: object | null } | null;
	steps: Step[];
	hasMore: boolean;
	gone: string | null;
	keptName: string | null;
};
type Value = {
	day: string;
	total: string;
	articles: number;
	unpriced: number;
	byCategory: {
		category: string | null;
		articles: number;
		value: string | null;
	}[];
	categories: (string | null)[];
	lines: {
		productId: string;
		name: string;
		category: string | null;
		quantity: string;
		averagePrice: string | null;
		value: string | null;
	}[];
	hasMore: boolean;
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

const ALL = `{ averagePrice stock lastPurchase { price order { number } } hasMore gone keptName
	steps { id kind at user { name } quantity price averagePrice stock note mergedName order { number } project { name } } }`;
const PRICES = `query ($spaceId: ID!, $productId: ID!, $take: Int, $skip: Int) {
	productPrices(spaceId: $spaceId, productId: $productId, take: $take, skip: $skip) ${ALL} }`;
const START = `mutation ($spaceId: ID!, $productId: ID!, $price: Price!) {
	setStartingPrice(spaceId: $spaceId, productId: $productId, price: $price) ${ALL} }`;
const CORRECT = `mutation ($spaceId: ID!, $productId: ID!, $price: Price!, $averagePrice: Price!, $note: String!) {
	correctPrice(spaceId: $spaceId, productId: $productId, price: $price, averagePrice: $averagePrice, note: $note) ${ALL} }`;
const VALUE = `query ($spaceId: ID!, $day: Date, $locationId: ID, $category: String, $unpriced: Boolean, $take: Int, $skip: Int) {
	stockValue(spaceId: $spaceId, day: $day, locationId: $locationId, category: $category, unpriced: $unpriced, take: $take, skip: $skip) {
		day today total articles unpriced byCategory { category articles value } categories
		lines { productId name baseUnit category quantity averagePrice value } hasMore } }`;
const BOOK = `mutation ($input: BookingInput!) { book(input: $input) { movement { id unitPrice } } }`;
const CREATE = `mutation ($spaceId: ID!, $input: CreateProjectInput!) { createProject(spaceId: $spaceId, input: $input) { id } }`;
const PROJECT = `query ($spaceId: ID!, $id: ID!) { project(spaceId: $spaceId, id: $id) { materialValue { value incomplete } } }`;
const PROJECTS = `query ($spaceId: ID!) { projects(spaceId: $spaceId) { projects { id materialValue { value incomplete } } } }`;
const MATERIAL = `query ($spaceId: ID!, $id: ID!) { projectMaterial(spaceId: $spaceId, id: $id) {
	material { product { name } quantity averagePrice value valueIncomplete } } }`;
const PARTS = `query ($spaceId: ID!, $id: ID!, $productId: ID!) { projectParts(spaceId: $spaceId, id: $id, productId: $productId) {
	space { id } lot { id } expiresOn openedOn quantity } }`;
const MOVEMENTS = `query ($spaceId: ID!) { movements(spaceId: $spaceId) { id type unitPrice note project { name } } }`;
const CHANGES = `query ($spaceId: ID!) { changes(spaceId: $spaceId) { movements { id unitPrice } stockItems { id quantity } products { id name } } }`;
const LOG = `query ($spaceId: ID!) { auditLog(spaceId: $spaceId) { entries { changed what } } }`;
const MERGE = `mutation ($spaceId: ID!, $keepId: ID!, $dropId: ID!) { mergeProducts(spaceId: $spaceId, keepId: $keepId, dropId: $dropId) { id } }`;
const ISSUE = `mutation ($input: IssueDeviceInput!) { issueDevice(input: $input) { id } }`;
const RETURN = `mutation ($input: ReturnDeviceInput!) { returnDevice(input: $input) { id } }`;
const CONTAINER = `mutation ($input: MoveLocationInput!) { moveLocation(input: $input) { id } }`;

const MODULES = [
	'valuation',
	'projects',
	'batches',
	'serials',
	'assignments',
	'units',
];

async function setup({ org = false, modules = MODULES } = {}) {
	const owner = await signUpAndSignIn(app, { email: 'owner@example.com' });
	const organizationId = org ? randomUUID() : null;
	const join = (userId: string, role: string) =>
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
				name: 'Brandt',
				slug: organizationId,
				createdAt: new Date(),
			},
		});
		await join(owner.userId, 'owner');
	}
	const catalog = organizationId
		? { organizationId }
		: { ownerUserId: owner.userId };
	const place = (spaceId: string, name: string, more: object = {}) =>
		prisma.location
			.create({ data: { spaceId, name, type: 'shelf', ...more } })
			.then((l) => l.id);
	const space = async (name: string) => {
		const { id } = await prisma.space.create({
			data: { ...catalog, name, mode: 'business', modules },
		});
		return { id, shelf: await place(id, `Regal ${name}`) };
	};
	const { id: spaceId, shelf } = await space('Lager');
	const product = async (name: string, more: object = {}) =>
		(
			await prisma.product.create({
				data: {
					...catalog,
					name,
					searchText: name.toLowerCase(),
					...more,
				},
			})
		).id;
	const send = (
		type: string,
		productId: string,
		quantity: string | null,
		input: object = {},
		auth: Auth = owner
	) =>
		gql(auth, BOOK, {
			input: {
				movementId: uuidv7(),
				spaceId,
				locationId: shelf,
				type,
				productId,
				quantity,
				...input,
			},
		});
	const book = async (...args: Parameters<typeof send>) => {
		expect((await send(...args)).errors).toBeUndefined();
	};
	const prices = (productId: string, more: object = {}) =>
		ok<Prices>(owner, PRICES, { spaceId, productId, ...more });
	const value = (filter: object = {}, auth: Auth = owner) =>
		ok<Value>(auth, VALUE, { spaceId, ...filter });
	const start = (productId: string, price: string, auth: Auth = owner) =>
		gql(auth, START, { spaceId, productId, price });
	const correct = (
		productId: string,
		price: string,
		averagePrice: string,
		note = 'Tippfehler'
	) =>
		gql(owner, CORRECT, {
			spaceId,
			productId,
			price,
			averagePrice,
			note,
		});
	const project = async (name: string) =>
		(
			await ok<{ id: string }>(owner, CREATE, {
				spaceId,
				input: { id: uuidv7(), name },
			})
		).id;
	const valueOf = async (id: string) =>
		(
			await ok<{ materialValue: object }>(owner, PROJECT, {
				spaceId,
				id,
			})
		).materialValue;
	const material = async (id: string, auth: Auth = owner) =>
		(
			await ok<{ material: Record<string, unknown>[] }>(auth, MATERIAL, {
				spaceId,
				id,
			})
		).material.map((m) => [
			(m.product as { name: string }).name,
			m.quantity,
			m.averagePrice,
			m.value,
			m.valueIncomplete,
		]);
	/// Brings back `quantity` of the only part that is out.
	const back = async (
		projectId: string,
		productId: string,
		quantity: string,
		into: object = {}
	) => {
		const [part] = await ok<
			{
				space: { id: string };
				lot: { id: string } | null;
				expiresOn: string | null;
				openedOn: string | null;
			}[]
		>(owner, PARTS, { spaceId, id: projectId, productId });
		await book('receive', productId, quantity, {
			projectId,
			takenFromSpaceId: part!.space.id,
			lotId: part!.lot?.id,
			expiresOn: part!.expiresOn,
			openedOn: part!.openedOn,
			...into,
		});
	};
	const guest = async (
		role?: 'viewer' | 'member' | 'manager',
		{ to = spaceId, name = '' } = {}
	) => {
		const user = await signUpAndSignIn(app, {
			email: `${name || (role ?? 'stranger')}@example.com`,
		});
		if (organizationId && role) await join(user.userId, 'member');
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
	const csv = async (path: string, auth: Auth = owner) => {
		const res = await file(path, auth);
		expect(res.statusCode).toBe(200);
		return res.body
			.replace(/^\uFEFF/, '')
			.trim()
			.split('\r\n')
			.map((l) => l.split(';'));
	};
	const pdf = async (path: string, auth: Auth = owner) => {
		const res = await file(path, auth);
		expect(res.statusCode).toBe(200);
		const doc = mupdf.Document.openDocument(
			res.rawPayload,
			'application/pdf'
		);
		return Array.from({ length: doc.countPages() }, (_, i) =>
			doc.loadPage(i).toStructuredText('').asText()
		).join('\n');
	};
	return {
		owner,
		spaceId,
		shelf,
		space,
		place,
		product,
		send,
		book,
		prices,
		value,
		start,
		correct,
		project,
		valueOf,
		material,
		back,
		guest,
		file,
		csv,
		pdf,
	};
}
type Setup = Awaited<ReturnType<typeof setup>>;

/// The stored averages say the same as the bookings worked out anew.
async function sameAnew(t: Setup, productId: string) {
	const { steps, averagePrice, stock } = await t.prices(productId, {
		take: 200,
	});
	const stored = await prisma.priceChange.findMany({
		where: { spaceId: t.spaceId, productId },
		orderBy: { id: 'asc' },
	});
	const anew = steps.filter((s) => !s.mergedName && s.price).reverse();
	expect(anew.map((s) => s.averagePrice)).toEqual(
		stored
			.filter((c) => c.kind !== 'merge')
			.map((c) => c.average?.toString() ?? null)
	);
	expect(steps[0]?.averagePrice ?? null).toBe(averagePrice);
	expect(steps[0]?.stock ?? '0').toBe(stock);
}

/// Noon of the day the tests began. Past days are counted from there: at noon a
/// day is the same in UTC and in Berlin, also across midnight and when the clocks
/// change.
const NOON = new Date(
	`${new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(new Date())}T12:00:00Z`
);
/// Moves everything booked so far into the past, by `days`; what was booked just
/// now counts as booked at noon.
async function age(days: number) {
	for (const table of ['Movement', 'PriceChange'].map((t) => Prisma.raw(t)))
		await prisma.$executeRaw`
			UPDATE ${table} SET createdAt =
				IF(createdAt > ${NOON} - INTERVAL 1 DAY, ${NOON}, createdAt) - INTERVAL ${days} DAY`;
}
const daysAgo = (days: number) =>
	new Date(NOON.getTime() - days * 86_400_000).toISOString().slice(0, 10);

describe('the average price', () => {
	it('follows the worked examples', async () => {
		const t = await setup();
		const cable = await t.product('NYM-J', { baseUnit: 'm' });
		const after = async (stock: string, average: string | null) => {
			const now = await t.prices(cable);
			expect([now.stock, now.averagePrice]).toEqual([stock, average]);
			await sameAnew(t, cable);
		};
		const priced = (unitPrice: string) => ({ unitPrice });
		await after('0', null);
		await t.book('receive', cable, '60', priced('0.70'));
		await after('60', '0.7');
		await t.book('receive', cable, '60', priced('0.74'));
		await after('120', '0.72');
		await t.book('consume', cable, '35');
		await after('85', '0.72');
		await t.book('receive', cable, '15');
		await after('100', '0.72');
		await t.book('adjust', cable, '90');
		await after('90', '0.72');
		await t.book('consume', cable, '90');
		await after('0', '0.72');
		await t.book('receive', cable, '5');
		await after('5', '0.72');
		await t.book('consume', cable, '8');
		await after('-3', '0.72');
		expect((await t.value()).lines[0]).toMatchObject({
			quantity: '-3',
			value: '0',
		});
		await t.book('receive', cable, '10', priced('1.00'));
		await after('7', '1');
		await t.book('receive', cable, '3', priced('1.10'));
		await after('10', '1.03');
		expect((await t.value()).total).toBe('10.3');
	});

	it('rounds half up to four decimals', async () => {
		const t = await setup();
		const screw = await t.product('Schraube');
		await t.book('receive', screw, '1', { unitPrice: '0.0001' });
		await t.book('receive', screw, '1', { unitPrice: '0.0002' });
		expect((await t.prices(screw)).averagePrice).toBe('0.0002');
		await t.book('receive', screw, '1', { unitPrice: '1' });
		expect((await t.prices(screw)).averagePrice).toBe('0.3335');
	});

	it('takes the first price for what was there without one', async () => {
		const t = await setup();
		const box = await t.product('Dose');
		await t.book('receive', box, '20');
		expect(await t.value()).toMatchObject({
			total: '0',
			unpriced: 1,
			lines: [{ averagePrice: null, value: null }],
		});
		await t.book('receive', box, '10', { unitPrice: '3' });
		expect(await t.value()).toMatchObject({ total: '90', unpriced: 0 });
	});

	it('a price is for the base unit, also when booked in another one', async () => {
		const t = await setup();
		const box = await t.product('Dose');
		const { id: unitId } = await prisma.productUnit.create({
			data: { productId: box, name: 'Karton', factor: 12 },
		});
		await t.book('receive', box, '2', { unitId, unitPrice: '0.5' });
		expect(await t.value()).toMatchObject({
			total: '12',
			lines: [{ quantity: '24', averagePrice: '0.5' }],
		});
	});

	it('runs in the order of booking, whenever it happened', async () => {
		const t = await setup();
		const box = await t.product('Dose');
		await t.book('receive', box, '10', { unitPrice: '2' });
		await t.book('receive', box, '10', {
			unitPrice: '4',
			occurredAt: new Date(Date.now() - 86_400_000).toISOString(),
		});
		const { steps } = await t.prices(box);
		expect(steps.map((s) => s.averagePrice)).toEqual(['3', '2']);
	});

	it('of a device that is handed out stays, it is owned all the time', async () => {
		const t = await setup();
		const drill = await t.product('Bohrer', { tracking: 'serial' });
		await t.book('receive', drill, '2', {
			lotCodes: ['A', 'B'],
			unitPrice: '100',
		});
		const { id: lotId } = await prisma.lot.findFirstOrThrow({
			where: { code: 'A' },
		});
		const id = uuidv7();
		await ok(t.owner, ISSUE, {
			input: { id, spaceId: t.spaceId, lotId, personName: 'Milan' },
		});
		expect(await t.value()).toMatchObject({
			total: '200',
			lines: [{ quantity: '2' }],
		});
		// At a location is only what lies there.
		expect((await t.value({ locationId: t.shelf })).total).toBe('100');
		await t.book('receive', drill, '2', {
			lotCodes: ['C', 'D'],
			unitPrice: '200',
		});
		expect((await t.prices(drill)).averagePrice).toBe('150');
		await ok(t.owner, RETURN, {
			input: {
				movementId: uuidv7(),
				spaceId: t.spaceId,
				assignmentId: id,
				locationId: t.shelf,
			},
		});
		expect((await t.value()).total).toBe('600');
		await sameAnew(t, drill);
	});

	it('comes from the order, never from what a receipt without price brings', async () => {
		const t = await setup();
		const box = await t.product('Dose');
		await t.book('receive', box, '10', { unitPrice: '2' });
		const { price, order } = (await t.prices(box)).lastPurchase!;
		expect([price, order]).toEqual(['2', null]);
		await t.book('receive', box, '10');
		expect((await t.prices(box)).lastPurchase!.price).toBe('2');
	});
});

describe('for any order of bookings', () => {
	it.each([1, 2, 3])(
		'averages, stock and past days are the same worked out anew (seed %s)',
		async (start) => {
			const t = await setup();
			let seed = start;
			const random = (n: number) => {
				seed = (seed * 1103515245 + 12345) % 2147483648;
				return (seed >> 16) % n;
			};
			const pick = <T>(all: T[]) => all[random(all.length)]!;
			const box = await t.place(t.spaceId, 'Koffer', {
				movable: true,
				parentId: t.shelf,
			});
			const other = await t.place(t.spaceId, 'Regal 2');
			const places = [t.shelf, box, other];
			const articles = [
				await t.product('A', { category: 'X' }),
				await t.product('B', { category: 'Y' }),
				await t.product('C'),
				await t.product('D', { category: 'X' }),
			];
			const project = await t.project('Neubau');
			/// The same calculation, written a second time and with numbers.
			const model = new Map(
				articles.map((id) => [id, { stock: 0, price: NaN }])
			);
			const shown: { whole: Value; shelf: Value }[] = [];
			const DAYS = 12;
			for (let day = 0; day < DAYS; day++) {
				for (let i = 0; i < 6; i++) {
					const id = pick([...model.keys()]);
					const m = model.get(id)!;
					const n = 1 + random(9);
					const price = (1 + random(400)) / 100;
					const at = { locationId: pick(places) };
					switch (
						pick([
							'priced',
							'priced',
							'receive',
							'consume',
							'project',
							'move',
							'adjust',
							'empty',
							'start',
							'correct',
							'container',
						])
					) {
						case 'priced':
							await t.book('receive', id, String(n), {
								...at,
								unitPrice: String(price),
							});
							m.price =
								m.stock > 0 && !Number.isNaN(m.price)
									? Math.round(
											((m.stock * m.price + n * price) /
												(m.stock + n)) *
												1e4 +
												1e-6
										) / 1e4
									: price;
							m.stock += n;
							break;
						case 'receive':
							await t.book('receive', id, String(n), at);
							m.stock += n;
							break;
						case 'consume':
							await t.book('consume', id, String(n), at);
							m.stock -= n;
							break;
						case 'project':
							await t.book('consume', id, String(n), {
								...at,
								projectId: project,
							});
							m.stock -= n;
							break;
						case 'move':
							await t.book('move', id, String(n), {
								locationId: t.shelf,
								toLocationId: other,
							});
							break;
						case 'adjust':
						case 'empty': {
							const row = await prisma.stockItem.findFirst({
								where: { productId: id, ...at },
							});
							const to = random(2) ? n : 0;
							await t.book('adjust', id, String(to), at);
							m.stock += to - Number(row?.quantity ?? 0);
							break;
						}
						case 'start': {
							const refused = reasonOf(
								await t.start(id, String(price))
							);
							expect(refused).toBe(
								!Number.isNaN(m.price)
									? 'PRICE_EXISTS'
									: m.stock <= 0
										? 'NO_STOCK'
										: undefined
							);
							if (!refused) m.price = price;
							break;
						}
						case 'correct':
							if (Number.isNaN(m.price)) break;
							expect(
								reasonOf(
									await t.correct(
										id,
										String(price),
										String(m.price)
									)
								)
							).toBeUndefined();
							m.price = price;
							break;
						case 'container':
							await ok(t.owner, CONTAINER, {
								input: {
									movementId: uuidv7(),
									id: box,
									toParentId: pick([t.shelf, other]),
								},
							});
							break;
					}
				}
				if (day === DAYS / 2) {
					// The last one goes into the first one.
					const [keepId, dropId] = [articles[0]!, articles[3]!];
					const [a, b] = [model.get(keepId)!, model.get(dropId)!];
					const [x, y] = [Math.max(a.stock, 0), Math.max(b.stock, 0)];
					const booked = await prisma.movement.count({
						where: { productId: dropId },
					});
					await ok(t.owner, MERGE, {
						spaceId: t.spaceId,
						keepId,
						dropId,
					});
					if (booked) {
						if (Number.isNaN(a.price)) a.price = b.price;
						else if (!Number.isNaN(b.price) && x + y)
							a.price =
								Math.round(
									((x * a.price + y * b.price) / (x + y)) *
										1e4 +
										1e-6
								) / 1e4;
						a.stock += b.stock;
					}
					model.delete(dropId);
				}
				for (const [id, m] of model) {
					const now = await t.prices(id);
					expect(Number(now.stock)).toBe(m.stock);
					expect(Number(now.averagePrice ?? NaN)).toBe(m.price);
				}
				const whole = await t.value();
				expect(Number(whole.total)).toBeCloseTo(
					whole.lines.reduce((sum, l) => sum + Number(l.value), 0),
					6
				);
				shown.push({
					whole,
					shelf: await t.value({ locationId: t.shelf }),
				});
				await age(1);
			}
			for (const id of model.keys()) await sameAnew(t, id);
			// Each past day says what the report said that day, also from before
			// the merge and before the case was carried elsewhere.
			for (const [i, { whole, shelf }] of shown.entries()) {
				const day = daysAgo(DAYS - i);
				const figures = ({ total, lines, byCategory }: Value) => ({
					total,
					lines,
					byCategory,
				});
				expect(figures(await t.value({ day }))).toEqual(figures(whole));
				expect(
					figures(await t.value({ day, locationId: t.shelf }))
				).toEqual(figures(shelf));
			}
		}
	);
});

describe('a merge', () => {
	it('keeps the value, the past and what the two were before', async () => {
		const t = await setup();
		const [a, b] = [await t.product('A'), await t.product('B')];
		await t.book('receive', a, '10', { unitPrice: '2' });
		await t.book('receive', b, '30', { unitPrice: '3' });
		await age(2);
		await ok(t.owner, MERGE, { spaceId: t.spaceId, keepId: a, dropId: b });
		expect(await t.value()).toMatchObject({
			total: '110',
			lines: [{ name: 'A', quantity: '40', averagePrice: '2.75' }],
		});
		expect(await t.value({ day: daysAgo(1) })).toMatchObject({
			total: '110',
			lines: [
				{ name: 'B', averagePrice: '3', value: '90' },
				{ name: 'A', averagePrice: '2', value: '20' },
			],
		});
		const { steps } = await t.prices(a);
		expect(
			steps.map((s) => [s.kind, s.mergedName, s.averagePrice, s.stock])
		).toEqual([
			['merge', 'B', '2.75', '40'],
			['receive', 'B', '3', '30'],
			['receive', null, '2', '10'],
		]);
		await t.book('consume', a, '4');
		expect((await t.prices(a)).stock).toBe('36');
	});

	it('leaves a word on what went into another one or was deleted', async () => {
		const t = await setup();
		const [a, b] = [await t.product('A'), await t.product('B')];
		await t.book('receive', b, '5', { unitPrice: '3' });
		expect(await t.prices(b)).toMatchObject({ gone: null, keptName: null });
		await ok(t.owner, MERGE, { spaceId: t.spaceId, keepId: a, dropId: b });
		// A manager of this space alone sees no product without bookings.
		for (const auth of [t.owner, await t.guest('manager')])
			expect(
				await ok<Prices>(auth, PRICES, {
					spaceId: t.spaceId,
					productId: b,
				})
			).toMatchObject({ gone: 'merged', keptName: 'A' });
		await prisma.product.update({
			where: { id: a },
			data: { deletedAt: new Date() },
		});
		expect(await t.prices(a)).toMatchObject({
			gone: 'deleted',
			keptName: null,
		});
	});

	it('takes the only price there is', async () => {
		const t = await setup();
		const [a, b] = [await t.product('A'), await t.product('B')];
		await t.book('receive', a, '10');
		await t.book('receive', b, '30', { unitPrice: '3' });
		await ok(t.owner, MERGE, { spaceId: t.spaceId, keepId: a, dropId: b });
		expect((await t.value()).total).toBe('120');
	});
});

describe('a price set by hand', () => {
	it('starts stock without one, once, and is corrected with a note', async () => {
		const t = await setup();
		const box = await t.product('Dose');
		expect(reasonOf(await t.start(box, '2'))).toBe('NO_STOCK');
		await t.book('receive', box, '20');
		expect(reasonOf(await t.correct(box, '2', '1'))).toBe('NO_PRICE');
		// Sent again after a lost answer it is no second one.
		for (let i = 0; i < 2; i++)
			expect((await t.start(box, '2')).errors).toBeUndefined();
		expect(await prisma.priceChange.count()).toBe(1);
		expect(reasonOf(await t.start(box, '3'))).toBe('PRICE_EXISTS');
		expect((await t.value()).total).toBe('40');
		expect(await prisma.movement.count()).toBe(1);

		expect(reasonOf(await t.correct(box, '3', '2', '  '))).toBe(
			'VALIDATION'
		);
		expect(reasonOf(await t.correct(box, '3', '1.9'))).toBe(
			'PRICE_CHANGED'
		);
		for (let i = 0; i < 2; i++)
			expect((await t.correct(box, '3', '2')).errors).toBeUndefined();
		const { steps, averagePrice } = await t.prices(box);
		expect(averagePrice).toBe('3');
		expect(steps.map((s) => [s.kind, s.price, s.note, s.stock])).toEqual([
			['correction', '3', 'Tippfehler', '20'],
			['start', '2', null, '20'],
			['receive', null, null, '20'],
		]);
		const log = await ok<{
			entries: { changed: string; what: string[] }[];
		}>(t.owner, LOG, { spaceId: t.spaceId });
		expect(log.entries).toEqual([
			{
				changed: 'Dose',
				what: [
					'Durchschnittspreis: 2,00\u00a0€ / Stück → 3,00\u00a0€ / Stück',
					'Notiz: – → „Tippfehler“',
				],
			},
			{
				changed: 'Dose',
				what: ['Startpreis gesetzt: 2,00\u00a0€ / Stück'],
			},
		]);
	});

	it('works the history out only after the locks are gone', async () => {
		const t = await setup();
		const box = await t.product('Dose');
		await t.book('receive', box, '20', { unitPrice: '2' });
		vi.mocked(onHand).mockClear();
		const { data } = await t.correct(box, '3', '2');
		expect(data!.correctPrice).toMatchObject({
			averagePrice: '3',
			steps: [{ kind: 'correction' }, { kind: 'receive' }],
		});
		const read = vi.mocked(onHand).mock.calls;
		expect(read).toHaveLength(1);
		expect(read[0]![0] === prisma).toBe(true);
	});

	it('of two managers at once is set by one', async () => {
		const t = await setup();
		const box = await t.product('Dose');
		await t.book('receive', box, '20');
		const both = await Promise.all([t.start(box, '2'), t.start(box, '3')]);
		expect(both.map(reasonOf).sort()).toEqual(['PRICE_EXISTS', undefined]);
	});

	it('a receipt sent twice counts once, with another price it is refused', async () => {
		const t = await setup();
		const box = await t.product('Dose');
		const movementId = uuidv7();
		await t.book('receive', box, '10', { movementId, unitPrice: '2' });
		await t.book('receive', box, '10', { movementId, unitPrice: '2' });
		expect(await prisma.priceChange.count()).toBe(1);
		expect(
			reasonOf(
				await t.send('receive', box, '10', {
					movementId,
					unitPrice: '3',
				})
			)
		).toBe('VALIDATION');
		for (const type of ['consume', 'adjust', 'empty'])
			expect(
				reasonOf(await t.send(type, box, '1', { unitPrice: '2' }))
			).toBe('VALIDATION');
	});
});

describe('the report', () => {
	it('filters by category and what has no price, and adds up what it shows', async () => {
		const t = await setup();
		const make = async (
			name: string,
			category: string | null,
			quantity: string,
			unitPrice?: string
		) => {
			const id = await t.product(name, { category });
			await t.book('receive', id, quantity, { unitPrice });
			return id;
		};
		// Exactly it would be 0.999, the rounded lines are 0.33 each.
		await make('Klemme', 'Kleinteile', '1', '0.333');
		await make('Binder', 'Kleinteile', '1', '0.333');
		await make('Dübel', 'Kleinteile', '1', '0.333');
		await make('Bohrer', 'Werkzeug', '2', '24.9');
		await make('Rest', null, '3', '1');
		await make('Rolle', 'Werkzeug', '5');
		const all = await t.value();
		expect(all).toMatchObject({
			total: '53.79',
			articles: 6,
			unpriced: 1,
			categories: ['Kleinteile', 'Werkzeug', null],
			byCategory: [
				{ category: 'Werkzeug', articles: 2, value: '49.8' },
				{ category: null, articles: 1, value: '3' },
				{ category: 'Kleinteile', articles: 3, value: '0.99' },
			],
		});
		expect(all.lines.map((l) => l.name)).toEqual([
			'Bohrer',
			'Rest',
			'Binder',
			'Dübel',
			'Klemme',
			'Rolle',
		]);
		expect(await t.value({ category: 'Kleinteile' })).toMatchObject({
			total: '0.99',
			articles: 3,
			categories: all.categories,
		});
		expect(await t.value({ category: '' })).toMatchObject({ total: '3' });
		const open = await t.value({ unpriced: true });
		expect(open).toMatchObject({ total: '53.79', articles: 6 });
		expect(open.lines.map((l) => l.name)).toEqual(['Rolle']);
		const page = await t.value({ take: 2, skip: 4 });
		expect(page.lines.map((l) => l.name)).toEqual(['Klemme', 'Rolle']);
		expect(page.hasMore).toBe(false);
		expect((await t.value({ take: 2 })).hasMore).toBe(true);

		const [head, first, ...rest] = await t.csv('value.csv?locale=de');
		expect(head).toEqual([
			'Artikel',
			'Kategorie',
			'Bestand',
			'Einheit',
			'Durchschnittspreis netto in EUR',
			'Wert netto in EUR',
		]);
		expect(first).toEqual([
			'Bohrer',
			'Werkzeug',
			'2',
			'Stück',
			'24,9',
			'49,80',
		]);
		expect(rest).toHaveLength(5);
		expect(rest.at(-1)).toEqual([
			'Rolle',
			'Werkzeug',
			'5',
			'Stück',
			'',
			'',
		]);
		expect(
			await t.csv('value.csv?locale=de&category=Werkzeug&unpriced=true')
		).toHaveLength(2);
		const pdf = await t.pdf('value.pdf?locale=de');
		for (const text of ['Lagerwert', 'Bohrer', '49,80 €', '53,79 €'])
			expect(pdf.replaceAll('\u00a0', ' ')).toContain(text);
		const english = await t.pdf('value.pdf?locale=en&category=');
		expect(english).toContain('no category');
		// As the page says it.
		expect(english).toContain('Items');
		expect(english).not.toContain('Product');
		expect((await t.csv('value.csv?locale=en'))[0]![0]).toMatch(/^Item\b/);
	});

	it.each([
		['on any day', '2026-07-01', '2026-07-02', '2026-07-02T04:00:00.000Z'],
		[
			'as the clocks go forward',
			'2026-03-08',
			'2026-03-09',
			'2026-03-09T04:00:00.000Z',
		],
		[
			'as they go back',
			'2026-11-01',
			'2026-11-02',
			'2026-11-02T05:00:00.000Z',
		],
	])('ends in the time zone of the space, %s', async (_, day, next, end) => {
		const t = await setup();
		await prisma.space.update({
			where: { id: t.spaceId },
			data: { timezone: 'America/New_York' },
		});
		const box = await t.product('Dose');
		const at = async (price: string, ms: number) => {
			await t.book('receive', box, '1', { unitPrice: price });
			const { seq } = await prisma.movement.findFirstOrThrow({
				orderBy: { seq: 'desc' },
			});
			const createdAt = new Date(Date.parse(end) + ms);
			await prisma.movement.updateMany({
				where: { seq },
				data: { createdAt },
			});
			await prisma.priceChange.updateMany({
				where: { seq },
				data: { createdAt },
			});
		};
		await at('2', -1);
		await at('4', 0);
		expect(await t.value({ day })).toMatchObject({
			total: '2',
			lines: [{ quantity: '1', averagePrice: '2' }],
		});
		expect(await t.value({ day: next })).toMatchObject({
			total: '6',
			lines: [{ quantity: '2', averagePrice: '3' }],
		});
	});

	it('takes only days up to today and places of the space', async () => {
		const t = await setup();
		const { shelf } = await t.space('Van');
		for (const filter of [
			{ day: daysAgo(-2) },
			{ locationId: shelf },
			{ take: 201 },
		])
			expect(
				reasonOf(
					await gql(t.owner, VALUE, { spaceId: t.spaceId, ...filter })
				)
			).toBe('VALIDATION');
		for (const query of [
			`day=${daysAgo(-2)}`,
			'day=2026-02-31',
			`locationId=${shelf}`,
		])
			expect((await t.file(`value.csv?${query}`)).statusCode).toBe(400);
	});

	it('ends a day in the time zone of the space, also when clocks change', () => {
		const start = (zone: string, day: string) =>
			dayStart(zone, new Date(`${day}T00:00:00Z`)).toISOString();
		expect(start('Europe/Berlin', '2027-01-01')).toBe(
			'2026-12-31T23:00:00.000Z'
		);
		expect(start('Europe/Berlin', '2026-07-01')).toBe(
			'2026-06-30T22:00:00.000Z'
		);
		expect(start('Pacific/Kiritimati', '2026-07-01')).toBe(
			'2026-06-30T10:00:00.000Z'
		);
		expect(start('Etc/GMT+12', '2026-07-01')).toBe(
			'2026-07-01T12:00:00.000Z'
		);
		// No midnight that day: the clock went from 23:59 to 1:00.
		expect(start('America/Sao_Paulo', '2018-11-04')).toBe(
			'2018-11-04T03:00:00.000Z'
		);
	});
});

describe('the value of a project', () => {
	it('is frozen at the withdrawal and taken back at the same price', async () => {
		const t = await setup();
		const box = await t.product('Dose');
		const id = await t.project('Neubau');
		expect(await t.valueOf(id)).toEqual({
			value: '0.00',
			incomplete: false,
		});
		await t.book('receive', box, '100', { unitPrice: '2' });
		await t.book('consume', box, '10', { projectId: id });
		await t.book('receive', box, '90', { unitPrice: '5' });
		expect((await t.prices(box)).averagePrice).toBe('3.5');
		expect(await t.material(id)).toEqual([
			['Dose', '10', '2', '20.00', false],
		]);
		await t.book('consume', box, '5', { projectId: id });
		expect(await t.valueOf(id)).toEqual({
			value: '37.50',
			incomplete: false,
		});
		await t.back(id, box, '6');
		expect(await t.material(id)).toEqual([
			['Dose', '9', '2.5', '22.50', false],
		]);
		// It changes no average, though it was worth less.
		expect((await t.prices(box)).averagePrice).toBe('3.5');
		await t.back(id, box, '9');
		expect(await t.valueOf(id)).toEqual({
			value: '0.00',
			incomplete: false,
		});
		const sum = await prisma.movement.aggregate({
			_sum: { projectValue: true },
		});
		expect(sum._sum.projectValue?.toString()).toBe('0');
		await sameAnew(t, box);
	});

	it('takes a batch back at what that batch was worth', async () => {
		const t = await setup();
		const glue = await t.product('Kleber', { tracking: 'batch' });
		const id = await t.project('Neubau');
		await t.book('receive', glue, '4', { lotCode: 'A', unitPrice: '3' });
		await t.book('consume', glue, '2', { projectId: id });
		await t.book('consume', glue, '2');
		await t.book('receive', glue, '4', { lotCode: 'B', unitPrice: '8' });
		await t.book('consume', glue, '2', { projectId: id });
		const { id: lotId } = await prisma.lot.findFirstOrThrow({
			where: { code: 'B' },
		});
		await t.back(id, glue, '1', { lotId });
		expect(await t.valueOf(id)).toEqual({
			value: '14.00',
			incomplete: false,
		});
	});

	it('without a price at the withdrawal it has none, and says so', async () => {
		const t = await setup();
		const box = await t.product('Dose');
		const id = await t.project('Neubau');
		await t.book('receive', box, '100');
		await t.book('consume', box, '10', { projectId: id });
		expect(await t.valueOf(id)).toEqual({ value: null, incomplete: true });
		expect(await t.material(id)).toEqual([
			['Dose', '10', null, null, true],
		]);
		await t.start(box, '2');
		expect(await t.valueOf(id)).toEqual({ value: null, incomplete: true });
		await t.book('consume', box, '5', { projectId: id });
		expect(await t.material(id)).toEqual([
			['Dose', '15', null, '10.00', true],
		]);
		await t.back(id, box, '15');
		expect(await t.valueOf(id)).toEqual({
			value: '0.00',
			incomplete: false,
		});
	});

	it('stays right when the space it came back into is deleted', async () => {
		const t = await setup();
		const box = await t.product('Dose');
		const id = await t.project('Neubau');
		const van = await t.space('Van');
		await t.book('receive', box, '10', { unitPrice: '2' });
		await t.book('consume', box, '10', { projectId: id });
		await t.back(id, box, '4', {
			spaceId: van.id,
			locationId: van.shelf,
		});
		// There it has no price: a return brings none.
		expect(
			await ok<Value>(t.owner, VALUE, { spaceId: van.id })
		).toMatchObject({ unpriced: 1, total: '0' });
		await ok(t.owner, `mutation ($id: ID!) { deleteSpace(id: $id) }`, {
			id: van.id,
		});
		expect(await t.valueOf(id)).toEqual({
			value: '12.00',
			incomplete: false,
		});
	});

	it('is in the files, whose total is that of the page', async () => {
		const t = await setup();
		const id = await t.project('Neubau');
		await t.project('Leer');
		for (const name of ['A', 'B', 'C']) {
			const p = await t.product(name);
			await t.book('receive', p, '1', { unitPrice: '0.333' });
			await t.book('consume', p, '1', { projectId: id });
		}
		expect(await t.valueOf(id)).toMatchObject({ value: '0.99' });
		const list = await ok<{
			projects: { id: string; materialValue: { value: string } }[];
		}>(t.owner, PROJECTS, { spaceId: t.spaceId });
		expect(
			list.projects
				.map((p) => [p.id === id, p.materialValue.value])
				.sort()
		).toEqual([
			[false, '0.00'],
			[true, '0.99'],
		]);
		const csv = await t.csv(`projects/${id}/material.csv?locale=de`);
		expect(csv[0]!.slice(-2)).toEqual([
			'Durchschnittspreis netto in EUR',
			'Wert netto in EUR',
		]);
		expect(csv[1]!.slice(-2)).toEqual(['0,333', '0,33']);
		const pdf = await t.pdf(`projects/${id}/material.pdf?locale=de`);
		expect(pdf.replaceAll('\u00a0', ' ')).toContain('0,99 €');
		const all = await t.csv('export/projects.csv?locale=de');
		expect(new Set(all.map((l) => l.length))).toEqual(new Set([11]));
		expect(all.some((l) => l.at(-1) === '0,33')).toBe(true);
	});
});

describe('access', () => {
	/// Prices that nothing else says: average, value of the stock and of the project.
	const PRICE = '7.1234';
	const LEAK = /7[.,]12|71[.,]23|21[.,]37|14[.,]25/;

	async function filled(org: boolean) {
		const t = await setup({ org });
		const box = await t.product('Dose');
		const id = await t.project('Neubau');
		await t.book('receive', box, '10', { unitPrice: PRICE });
		await t.book('consume', box, '3', { projectId: id });
		await t.back(id, box, '1');
		const bare = await t.product('Rolle');
		await t.book('receive', bare, '10');
		expect((await t.start(bare, PRICE)).errors).toBeUndefined();
		return { ...t, box, id };
	}

	it.each([false, true])(
		'prices, averages and values reach only managers (organization: %s)',
		async (org) => {
			const t = await filled(org);
			const { spaceId, box: productId, id } = t;
			const van = await t.space('Van');
			const people = {
				viewer: await t.guest('viewer'),
				member: await t.guest('member'),
				manager: await t.guest('manager'),
				/// Manages another space of the catalog and only reads this one.
				other: await t.guest('manager', { to: van.id, name: 'other' }),
			};
			await prisma.spaceGrant.create({
				data: { spaceId, userId: people.other.userId, role: 'viewer' },
			});
			for (const [role, user] of Object.entries(people)) {
				const manager = role === 'manager';
				for (const [query, more] of [
					[VALUE, {}],
					[PRICES, { productId }],
					[START, { productId, price: '1' }],
					[
						CORRECT,
						{ productId, price: '1', averagePrice: '1', note: 'x' },
					],
				] as const) {
					const res = await gql(user, query, { spaceId, ...more });
					if (manager) expect(reasonOf(res)).not.toBe('A-FORBIDDEN');
					else expect(reasonOf(res)).toBe('A-FORBIDDEN');
					if (!manager) expect(JSON.stringify(res)).not.toMatch(LEAK);
				}
				for (const type of ['csv', 'pdf'])
					expect(
						(await t.file(`value.${type}`, user)).statusCode
					).toBe(manager ? 200 : 403);
				const seen = manager || role === 'other';
				const texts = [
					await gql(user, MOVEMENTS, { spaceId }),
					await gql(user, CHANGES, { spaceId }),
					await gql(user, PROJECT, { spaceId, id }),
					await gql(user, PROJECTS, { spaceId }),
					await gql(user, MATERIAL, { spaceId, id }),
				].map((a) => {
					expect(a.errors).toBeUndefined();
					return JSON.stringify(a);
				});
				for (const path of [
					'export/movements.csv',
					'export/projects.csv',
					`projects/${id}/material.csv`,
				])
					texts.push(
						(await t.csv(`${path}?locale=de`, user)).join('\n')
					);
				texts.push(await t.pdf(`projects/${id}/material.pdf`, user));
				for (const text of texts)
					if (seen) expect(text).toMatch(LEAK);
					else expect(text).not.toMatch(LEAK);
				if (!seen) {
					// Not even that there is a column.
					for (const text of texts)
						expect(text).not.toMatch(/EUR|€|Preis:/);
					const log = await gql(user, LOG, { spaceId });
					expect(reasonOf(log)).toBe('A-FORBIDDEN');
				}
				// These tell a price to nobody.
				const none = [
					(await t.file('export/stock.csv', user)).body,
					(await t.file('export/products.csv', user)).body,
				];
				const chat = await connectChat(app, user.cookie);
				for (const [name, args] of [
					['get_stock', { productId }],
					['search_products', { query: 'Dose' }],
					['list_spaces', {}],
					['list_low_stock', {}],
					['list_expiring', {}],
					['get_shopping_list', {}],
				] as const) {
					const res = await rpc(
						app,
						chat.access_token,
						'tools/call',
						{
							name,
							arguments: args,
						}
					);
					expect(res.statusCode).toBe(200);
					none.push(res.body);
				}
				expect(none[2]).toContain('Dose');
				for (const text of none) expect(text).not.toMatch(LEAK);
			}
			const stranger = await t.guest();
			for (const [query, more] of [
				[VALUE, {}],
				[PRICES, { productId }],
				[START, { productId, price: '1' }],
				[
					CORRECT,
					{ productId, price: '1', averagePrice: '1', note: 'x' },
				],
			] as const)
				expect(
					reasonOf(await gql(stranger, query, { spaceId, ...more }))
				).toBe('NOT_FOUND');
			expect((await t.file('value.csv', stranger)).statusCode).toBe(404);
		}
	);

	it('only those who see prices enter one', async () => {
		const t = await setup();
		const box = await t.product('Dose');
		await t.book('receive', box, '1');
		const member = await t.guest('member');
		expect(
			reasonOf(
				await t.send('receive', box, '1', { unitPrice: '2' }, member)
			)
		).toBe('A-FORBIDDEN');
		await t.book('receive', box, '1', {}, member);
		expect(await prisma.priceChange.count()).toBe(0);
	});

	it('an unknown product and one of another catalog are not found', async () => {
		const t = await setup();
		const stranger = await t.guest();
		const { id } = await prisma.product.create({
			data: {
				ownerUserId: stranger.userId,
				name: 'Fremd',
				searchText: 'fremd',
			},
		});
		for (const productId of [id, randomUUID()]) {
			expect(
				reasonOf(
					await gql(t.owner, PRICES, {
						spaceId: t.spaceId,
						productId,
					})
				)
			).toBe('NOT_FOUND');
			expect(reasonOf(await t.start(productId, '1'))).toBe('NOT_FOUND');
		}
	});

	it('with the module off nothing is shown, averages go on', async () => {
		const t = await filled(false);
		const { spaceId, box: productId, id } = t;
		const modules = (on: string[]) =>
			prisma.space.update({
				where: { id: spaceId },
				data: { modules: on },
			});
		await modules(MODULES.filter((m) => m !== 'valuation'));
		for (const [query, more] of [
			[VALUE, {}],
			[PRICES, { productId }],
			[START, { productId, price: '1' }],
			[CORRECT, { productId, price: '1', averagePrice: '1', note: 'x' }],
		] as const)
			expect(
				reasonOf(await gql(t.owner, query, { spaceId, ...more }))
			).toBe('MODULE_OFF');
		expect((await t.file('value.csv')).json()).toMatchObject({
			reason: 'MODULE_OFF',
		});
		expect(
			reasonOf(
				await t.send('receive', productId, '1', { unitPrice: '1' })
			)
		).toBe('MODULE_OFF');
		expect(await t.valueOf(id)).toBeNull();
		expect(await t.material(id)).toEqual([['Dose', '2', null, null, null]]);
		for (const path of [
			`projects/${id}/material.csv`,
			'export/projects.csv',
		])
			expect((await t.file(path)).body).not.toMatch(LEAK);
		expect(await t.pdf(`projects/${id}/material.pdf`)).not.toMatch(LEAK);
		// An order still brings its prices, and what is withdrawn its value.
		await t.book('consume', productId, '1', { projectId: id });
		await modules(MODULES);
		expect(await t.valueOf(id)).toMatchObject({ value: '21.37' });
		await sameAnew(t, productId);
	});
});
