import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import prisma from '../src/database.js';
import { exportCsv } from '../src/services/ExportService.js';
import { purgeImportLines } from '../src/services/ImportService.js';
import { underBookingLocks } from '../src/services/MinStockService.js';
import { buildServer } from '../src/server.js';
import { resetDb } from './helpers/db.js';
import { signUpAndSignIn } from './helpers/session.js';
import { uuidv7 } from './helpers/uuid.js';

const app = buildServer();
beforeEach(resetDb);

type Auth = { token: string; userId: string };
type Row = { line: number } & Record<string, unknown>;
type Seen = {
	line: number;
	action: string;
	reason: string | null;
	field: string | null;
	productId: string | null;
	productName: string | null;
	baseUnit: string | null;
	locationPath: string | null;
	newLocation: boolean;
	expiresOn: string | null;
	quantity: string | null;
	stockNow: string | null;
	stockAfter: string | null;
	stockKey: string | null;
	otherStock: string | null;
	kept: string[];
	unchanged: boolean;
};
type Done = {
	line: number;
	outcome: string;
	reason: string | null;
	field: string | null;
	booked: string | null;
};

async function gql(auth: Auth | null, query: string, variables: object) {
	const res = await app.inject({
		method: 'POST',
		url: '/graphql',
		headers: auth ? { authorization: `Bearer ${auth.token}` } : {},
		payload: { query, variables },
	});
	return res.json<{
		data?: Record<string, unknown> | null;
		errors?: { extensions: { code: string } }[];
	}>();
}
async function ok<T>(auth: Auth, query: string, variables: object) {
	const res = await gql(auth, query, variables);
	expect(res.errors).toBeUndefined();
	return Object.values(res.data!)[0] as T;
}
const PREVIEW = `query ($spaceId: ID!, $rows: [ImportRowInput!]!, $createLocations: Boolean, $locationId: ID) {
	importPreview(spaceId: $spaceId, rows: $rows, createLocations: $createLocations, locationId: $locationId) {
		productsLeft
		rows {
			line action reason field productId productName baseUnit locationPath newLocation expiresOn
			quantity stockNow stockAfter stockKey otherStock kept unchanged
		}
	}
}`;
const IMPORT = `mutation ($input: ImportRowsInput!) {
	importRows(input: $input) { line outcome reason field booked }
}`;

async function setup() {
	const owner = await signUpAndSignIn(app, { email: 'owner@example.com' });
	const ownerKey = `u:${owner.userId}`;
	const { id: spaceId } = await prisma.space.create({
		data: {
			ownerUserId: owner.userId,
			name: 'Home',
			mode: 'business',
			modules: ['minStock', 'shopping', 'units', 'expiry'],
		},
	});
	const place = (name: string, parentId?: string) =>
		prisma.location.create({
			data: { spaceId, name, type: 'shelf', parentId },
		});
	const hall = await place('Hall');
	const shelf = await place('Shelf 1/2', hall.id);
	const product = (name: string, codes: string[] = [], data: object = {}) =>
		prisma.product.create({
			data: {
				ownerUserId: owner.userId,
				name,
				searchText: name.toLowerCase(),
				codes: { create: codes.map((code) => ({ code, ownerKey })) },
				...data,
			},
		});
	const preview = async (rows: Row[], options: object = {}, who = owner) =>
		(
			await ok<{ rows: Seen[]; productsLeft: number | null }>(
				who,
				PREVIEW,
				{ spaceId, rows, ...options }
			)
		).rows;
	const run = (
		rows: Row[],
		options: object = {},
		importId = randomUUID(),
		who = owner
	) =>
		ok<Done[]>(who, IMPORT, {
			input: { importId, spaceId, rows, ...options },
		});
	const stock = async (name: string) =>
		(
			await prisma.stockItem.findMany({
				where: { spaceId, product: { name } },
				orderBy: { expiresOn: 'asc' },
			})
		).map((s) => Number(s.quantity));
	const share = async (role: 'viewer' | 'member') => {
		const who = await signUpAndSignIn(app, {
			email: `${role}@example.com`,
		});
		await prisma.spaceGrant.create({
			data: { spaceId, userId: who.userId, role },
		});
		return who;
	};
	return {
		owner,
		ownerKey,
		spaceId,
		hall,
		shelf,
		place,
		product,
		preview,
		run,
		stock,
		share,
	};
}
const AT = 'Hall / Shelf 1/2';
const reasons = (rows: (Seen | Done)[]) =>
	rows.map((r) => (r.reason ? `${r.reason} ${r.field}` : null));
const counts = async () => [
	await prisma.product.count(),
	await prisma.location.count(),
	await prisma.movement.count(),
	await prisma.stockItem.count(),
	await prisma.importLine.count(),
	await prisma.productSpaceSetting.count(),
];

describe('policies', () => {
	it('is for members; strangers learn nothing', async () => {
		const s = await setup();
		await s.product('Milk');
		const viewer = await s.share('viewer');
		const member = await s.share('member');
		const stranger = await signUpAndSignIn(app, { email: 'x@example.com' });
		const rows = [{ line: 2, name: 'Milk', quantity: '1', location: AT }];
		for (const [who, code] of [
			[null, 'A-AUTH'],
			[stranger, 'NOT_FOUND'],
			[viewer, 'A-FORBIDDEN'],
		] as const) {
			for (const [query, variables] of [
				[PREVIEW, { spaceId: s.spaceId, rows }],
				[
					IMPORT,
					{
						input: {
							importId: randomUUID(),
							spaceId: s.spaceId,
							rows,
						},
					},
				],
			] as const) {
				const res = await gql(who, query, variables);
				expect(res.errors?.[0]?.extensions.code).toBe(code);
			}
		}
		expect(await s.stock('Milk')).toEqual([]);
		expect(await s.run(rows, {}, undefined, member)).toMatchObject([
			{ outcome: 'added', booked: '1' },
		]);
	});

	it('lets a member book stock, but nothing a manager decides', async () => {
		const s = await setup();
		await s.product('Milk', ['111']);
		const member = await s.share('member');
		const rows = [
			{ line: 2, name: 'New', quantity: '1', location: AT },
			{ line: 3, code: '111', quantity: '1', location: 'Cellar' },
			{ line: 4, name: 'Milk', minQuantity: '3' },
			{
				line: 5,
				name: 'Milk',
				code: '999',
				category: 'Dairy',
				tags: 'a',
				minQuantity: '3',
				units: 'Box=6',
				quantity: '2',
				location: AT,
			},
		];
		const expected = [
			'MANAGER name',
			'MANAGER location',
			'QUANTITY_MISSING quantity',
			null,
		];
		const options = { createLocations: true };
		const seen = await s.preview(rows, options, member);
		expect(reasons(seen)).toEqual(expected);
		// Milk has no stock here yet: the guest does not see it.
		expect(seen[3]).toMatchObject({
			productId: null,
			productName: null,
			baseUnit: null,
			kept: [],
			stockAfter: '2',
		});
		expect(reasons(await s.run(rows, options, undefined, member))).toEqual(
			expected
		);
		expect(await s.stock('Milk')).toEqual([2]);
		const milk = await prisma.product.findFirstOrThrow({
			where: { name: 'Milk' },
			include: { codes: true, units: true, settings: true },
		});
		expect(milk).toMatchObject({
			category: null,
			tags: [],
			units: [],
			settings: [],
			revision: 1,
		});
		expect(milk.codes).toHaveLength(1);
		expect((await s.preview(rows, options, member))[3]!.kept).toEqual([
			'category',
			'tags',
			'code',
			'units',
			'minQuantity',
		]);
	});
});

describe('preview', () => {
	it('writes nothing', async () => {
		const s = await setup();
		await s.product('Milk');
		const before = await counts();
		const rows = await s.preview(
			[
				{ line: 2, name: 'milk', quantity: '1,5', location: AT },
				{
					line: 3,
					name: 'Tea',
					code: '5',
					units: 'Box=6',
					minQuantity: '2',
					quantity: '2',
					location: 'Cellar/Box',
				},
			],
			{ createLocations: true }
		);
		expect(rows).toMatchObject([
			{ action: 'update', stockAfter: '1.5', newLocation: false },
			{
				action: 'create',
				productId: null,
				locationPath: 'Cellar / Box',
				newLocation: true,
			},
		]);
		expect(await counts()).toEqual(before);
	});

	it('counts lines for the same product and place in order', async () => {
		const s = await setup();
		await s.product('Milk');
		const at = { name: 'Milk', location: AT };
		await s.run([
			{ line: 1, ...at, quantity: '5' },
			{ line: 2, ...at, quantity: '4', expiresOn: '2030-01-31' },
		]);
		const rows = await s.preview([
			{ line: 1, ...at, quantity: '1' },
			{ line: 2, ...at, quantity: '10', mode: 'set' },
			{ line: 3, ...at, quantity: '100', mode: 'skip' },
			{ line: 4, ...at, quantity: '2' },
			{ line: 5, ...at, quantity: '2', expiresOn: '31.01.2030' },
			{ line: 6, name: 'New', quantity: '1', location: AT },
			{ line: 7, name: 'NEW', quantity: '1', location: AT },
		]);
		expect(rows.map((r) => [r.stockNow, r.stockAfter])).toEqual([
			['5', '6'],
			['6', '10'],
			['10', '10'],
			['10', '12'],
			['4', '6'],
			['0', '1'],
			['1', '2'],
		]);
		expect(rows.map((r) => r.action).slice(5)).toEqual([
			'create',
			'update',
		]);
		expect(rows[0]!.otherStock).toBe('4');
		expect(rows[4]!.otherStock).toBeNull();
		expect(rows[0]!.stockKey).toBe(rows[3]!.stockKey);
		expect(rows[0]!.stockKey).not.toBe(rows[4]!.stockKey);
	});

	it('names what is wrong with a line', async () => {
		const s = await setup();
		await s.product('Milk', ['111']);
		await s.product('Tea', ['222']);
		await s.product('Twin');
		await s.product('twin');
		await s.place('Double');
		await s.place('double');
		const ok = { name: 'Milk', quantity: '1', location: AT };
		const cases: [object, string | null][] = [
			[{ ...ok, name: ' ', code: '4000000071204' }, 'NAME_MISSING name'],
			[{ ...ok, name: 'Klemme', code: 'x'.repeat(65) }, 'CODE code'],
			[{ ...ok, name: 'Tea', code: '111' }, 'CODE_TAKEN code'],
			[{ ...ok, name: null, code: '111, 222' }, 'CODES_DIFFER code'],
			[{ ...ok, name: 'Twin' }, 'NAME_AMBIGUOUS name'],
			[{ ...ok, quantity: 'ca. 12' }, 'QUANTITY quantity'],
			[{ ...ok, quantity: '1,2345' }, 'QUANTITY quantity'],
			[{ ...ok, quantity: '1.234,5' }, 'QUANTITY quantity'],
			[{ ...ok, quantity: '9'.repeat(16) }, 'QUANTITY quantity'],
			[{ ...ok, quantity: '-3' }, 'NEGATIVE quantity'],
			[{ ...ok, unit: 'Karton' }, 'UNIT unit'],
			[{ ...ok, units: 'Karton' }, 'UNITS units'],
			[{ ...ok, units: 'Karton=0' }, 'UNITS units'],
			[{ ...ok, units: 'STÜCK=2' }, 'UNITS units'],
			[{ ...ok, units: 'Box=2;box=3' }, 'UNITS units'],
			[{ ...ok, location: '' }, 'LOCATION_MISSING location'],
			[{ ...ok, location: 'Cellar' }, 'LOCATION_UNKNOWN location'],
			[{ ...ok, location: 'Hall / ' }, 'LOCATION location'],
			[{ ...ok, location: 'a/'.repeat(20) + 'a' }, 'LOCATION location'],
			[{ ...ok, location: 'Double' }, 'LOCATION_AMBIGUOUS location'],
			[{ ...ok, expiresOn: '31.02.2027' }, 'DATE expiresOn'],
			[{ ...ok, expiresOn: '01/02/2027' }, 'DATE expiresOn'],
			[{ ...ok, minQuantity: 'x' }, 'MIN_QUANTITY minQuantity'],
			[{ ...ok, note: 'x'.repeat(1001) }, 'TOO_LONG note'],
			[{ ...ok, tags: 'x'.repeat(65) }, 'TOO_LONG tags'],
			[
				{
					...ok,
					tags: Array.from({ length: 101 }, (_, i) => i).join(','),
				},
				'TOO_LONG tags',
			],
			[ok, null],
		];
		const rows = cases.map(([row], line) => ({ line, ...row }));
		const expected = cases.map(([, reason]) => reason);
		expect(reasons(await s.preview(rows))).toEqual(expected);
		// The import refuses the same lines and carries out the good one.
		const done = await s.run(rows);
		expect(reasons(done)).toEqual(expected);
		expect(done.at(-1)).toMatchObject({ outcome: 'added', booked: '1' });
		expect(await prisma.movement.count()).toBe(1);
	});

	it('refuses too many lines and double line numbers', async () => {
		const s = await setup();
		const row = (line: number) => ({ line, name: 'a' });
		for (const rows of [
			[],
			[row(1), row(1)],
			Array.from({ length: 5001 }, (_, i) => row(i)),
		]) {
			const res = await gql(s.owner, PREVIEW, {
				spaceId: s.spaceId,
				rows,
			});
			expect(res.errors?.[0]?.extensions.code).toBe('VALIDATION');
		}
		const res = await gql(s.owner, IMPORT, {
			input: {
				importId: randomUUID(),
				spaceId: s.spaceId,
				rows: Array.from({ length: 201 }, (_, i) => row(i)),
			},
		});
		expect(res.errors?.[0]?.extensions.code).toBe('VALIDATION');
	});

	it('takes a file of more than 1 MB', async () => {
		const s = await setup();
		const rows = Array.from({ length: 1500 }, (_, line) => ({
			line,
			name: 'Milk',
			note: 'x'.repeat(900),
		}));
		expect(await s.preview(rows)).toHaveLength(1500);
	});
});

describe('import', () => {
	it('adds, sets and skips', async () => {
		const s = await setup();
		for (const name of ['A', 'B', 'C']) await s.product(name);
		const row = (line: number, name: string, mode?: string) => ({
			line,
			name,
			quantity: '10',
			location: AT,
			...(mode && { mode }),
		});
		await s.run([row(1, 'A'), row(2, 'B'), row(3, 'C')]);
		// Changed after a preview: set books against the stock of the moment.
		await s.run([{ ...row(1, 'B'), quantity: '3' }]);
		expect(
			await s.run([
				row(1, 'A', 'add'),
				row(2, 'B', 'set'),
				row(3, 'C', 'skip'),
				{ line: 4, name: 'A', quantity: '0', location: AT },
			])
		).toMatchObject([
			{ outcome: 'added', booked: '10' },
			{ outcome: 'set', booked: '-3' },
			{ outcome: 'skipped', booked: null },
			{ outcome: 'skipped', booked: null },
		]);
		expect(await s.stock('A')).toEqual([20]);
		expect(await s.stock('B')).toEqual([10]);
		expect(await s.stock('C')).toEqual([10]);
		const last = await prisma.movement.findMany({
			orderBy: { seq: 'desc' },
			take: 2,
		});
		expect(last.map((m) => m.type)).toEqual(['adjust', 'receive']);
	});

	it('creates a product with everything the line has', async () => {
		const s = await setup();
		const row = {
			line: 2,
			name: 'Tea',
			code: '111, 22 2',
			quantity: '2',
			unit: 'Pack',
			location: AT,
			category: 'Drinks',
			tags: 'hot, green',
			manufacturer: 'Leaf',
			expiresOn: '31.01.2030',
			minQuantity: '5',
			note: 'first',
			units: 'Box=12;Half\\;box\\=6=6',
		};
		expect(await s.run([row])).toMatchObject([
			{ outcome: 'created', booked: '2' },
		]);
		const tea = await prisma.product.findFirstOrThrow({
			include: {
				codes: { orderBy: { code: 'asc' } },
				units: { orderBy: { factor: 'asc' } },
				settings: true,
				movements: true,
				shoppingItems: true,
			},
		});
		expect(tea).toMatchObject({
			name: 'Tea',
			baseUnit: 'Pack',
			category: 'Drinks',
			tags: ['hot', 'green'],
			manufacturer: 'Leaf',
			searchText: 'tea\ndrinks\nleaf\nhot\ngreen',
		});
		expect(tea.codes.map((c) => c.code)).toEqual(['111', '222']);
		expect(tea.units.map((u) => [u.name, Number(u.factor)])).toEqual([
			['Half;box=6', 6],
			['Box', 12],
		]);
		expect(Number(tea.settings[0]!.minQuantity)).toBe(5);
		expect(tea.movements[0]).toMatchObject({
			type: 'receive',
			note: 'first',
			expiresOn: new Date('2030-01-31'),
		});
		// Below its minimum: on the shopping list, once.
		expect(tea.shoppingItems.map((i) => Number(i.quantity))).toEqual([3]);
	});

	it('fills empty fields only and says what stays', async () => {
		const s = await setup();
		await s.product('Milk', ['111'], {
			category: 'Dairy',
			units: { create: { name: 'Box', factor: 6 } },
		});
		const row = {
			line: 2,
			name: 'Vollmilch',
			code: '111, 999',
			category: 'Drinks',
			manufacturer: 'Farm',
			tags: 'fresh',
			units: 'box=10;Pallet=100',
			location: AT,
			minQuantity: '4',
		};
		const [seen] = await s.preview([row]);
		expect(seen).toMatchObject({
			action: 'update',
			productName: 'Milk',
			kept: ['name', 'category', 'units'],
			unchanged: false,
		});
		expect(await s.run([row])).toMatchObject([
			{ outcome: 'added', booked: null },
		]);
		const milk = await prisma.product.findFirstOrThrow({
			include: { codes: true, units: true, settings: true },
		});
		expect(milk).toMatchObject({
			name: 'Milk',
			category: 'Dairy',
			manufacturer: 'Farm',
			tags: ['fresh'],
			revision: 2,
		});
		expect(milk.codes).toHaveLength(2);
		expect(
			milk.units.map((u) => [u.name, Number(u.factor)]).sort()
		).toEqual([
			['Box', 6],
			['Pallet', 100],
		]);
		expect(milk.settings[0]).toMatchObject({
			defaultLocationId: s.shelf.id,
		});
		expect(await prisma.movement.count()).toBe(0);
		// Another import of the same line finds nothing to do.
		expect((await s.preview([row]))[0]).toMatchObject({ unchanged: true });
		expect(await s.run([row])).toMatchObject([{ outcome: 'skipped' }]);
	});

	it('takes base unit, further units and the code of a pack', async () => {
		const s = await setup();
		const milk = await s.product('Milk', ['111']);
		const box = await prisma.productUnit.create({
			data: { productId: milk.id, name: 'Box', factor: 12 },
		});
		await prisma.productCode.create({
			data: {
				productId: milk.id,
				unitId: box.id,
				code: 'BOX',
				ownerKey: s.ownerKey,
			},
		});
		const rows = [
			{ line: 1, name: 'Milk', quantity: '1', unit: 'stück' },
			{ line: 2, name: 'Milk', quantity: '2', unit: 'box' },
			{ line: 3, code: 'box', quantity: '1' },
			{ line: 4, code: 'box', quantity: '1', unit: 'Stück' },
		].map((r) => ({ ...r, location: AT }));
		expect((await s.preview(rows)).map((r) => r.stockAfter)).toEqual([
			'1',
			'25',
			'37',
			'38',
		]);
		expect((await s.run(rows)).map((r) => r.booked)).toEqual([
			'1',
			'24',
			'12',
			'1',
		]);
		expect(await s.stock('Milk')).toEqual([38]);
		expect(
			await prisma.movement.findFirst({ where: { quantity: 24 } })
		).toMatchObject({ unitName: 'Box' });
	});

	it('takes the default place, then the one chosen for the import', async () => {
		const s = await setup();
		const milk = await s.product('Milk');
		await s.product('Tea');
		await prisma.productSpaceSetting.create({
			data: {
				spaceId: s.spaceId,
				productId: milk.id,
				defaultLocationId: s.shelf.id,
			},
		});
		const rows = [
			{ line: 1, name: 'Milk', quantity: '1' },
			{ line: 2, name: 'Tea', quantity: '1' },
		];
		const seen = await s.preview(rows, { locationId: s.hall.id });
		expect(seen.map((r) => r.locationPath)).toEqual([AT, 'Hall']);
		await s.run(rows, { locationId: s.hall.id });
		const items = await prisma.stockItem.findMany({
			orderBy: { product: { name: 'asc' } },
		});
		expect(items.map((i) => i.locationId)).toEqual([s.shelf.id, s.hall.id]);
		const res = await gql(s.owner, PREVIEW, {
			spaceId: s.spaceId,
			rows,
			locationId: randomUUID(),
		});
		expect(res.errors?.[0]?.extensions.code).toBe('VALIDATION');
	});

	it('creates a place once for equal paths, also in later batches', async () => {
		const s = await setup();
		await s.product('Milk');
		const row = (line: number, location: string) => ({
			line,
			name: 'Milk',
			quantity: '1',
			location,
		});
		const importId = randomUUID();
		const options = { createLocations: true };
		const seen = await s.preview(
			[row(1, 'Hall/Bay'), row(2, 'hall / bay'), row(3, 'Hall/Bay/Box')],
			options
		);
		expect(seen.map((r) => r.newLocation)).toEqual([true, false, true]);
		await s.run(
			[row(1, 'Hall/Bay'), row(2, 'hall / bay')],
			options,
			importId
		);
		await Promise.all([
			s.run([row(3, 'Hall/Bay/Box')], options, importId),
			s.run([row(4, 'HALL/BAY/BOX')], options, importId),
		]);
		const bays = await prisma.location.findMany({
			where: { name: { in: ['Bay', 'Box'] } },
			orderBy: { name: 'asc' },
		});
		expect(bays).toMatchObject([
			{ name: 'Bay', parentId: s.hall.id },
			{ name: 'Box', parentId: bays[0]!.id },
		]);
		expect(await s.stock('Milk')).toEqual([2, 2]);
	});

	it('resolves code and name of a merged product to the kept one', async () => {
		const s = await setup();
		const kept = await s.product('Oat drink', ['111', '222']);
		await s.product('Oat milk', [], {
			deletedAt: new Date(),
			mergedIntoId: kept.id,
		});
		await s.product('Gone', [], { deletedAt: new Date() });
		const rows = [
			{ line: 1, code: '222', quantity: '1', location: AT },
			{ line: 2, name: 'oat milk', quantity: '1', location: AT },
			{ line: 3, name: 'Gone', quantity: '1', location: AT },
		];
		expect(await s.preview(rows)).toMatchObject([
			{ productName: 'Oat drink' },
			{ productName: 'Oat drink', kept: ['name'] },
			{ action: 'create' },
		]);
		await s.run(rows);
		expect(await s.stock('Oat drink')).toEqual([2]);
	});
});

describe('idempotency', () => {
	const rows = [
		{ line: 2, name: 'New', quantity: '5', location: AT },
		{ line: 3, name: 'New', quantity: '9', location: AT, mode: 'set' },
		{ line: 4, name: 'Data', category: 'x' },
		{ line: 5, name: 'New', quantity: 'ca. 12', location: AT },
	];

	it('gives a repeated batch the same answer and books once', async () => {
		const s = await setup();
		const importId = randomUUID();
		const first = await s.run(rows, {}, importId);
		expect(first).toMatchObject([
			{ outcome: 'created', booked: '5' },
			{ outcome: 'set', booked: '4' },
			{ outcome: 'created', booked: null },
			{ outcome: 'failed', reason: 'QUANTITY' },
		]);
		const before = await counts();
		expect(await s.run(rows, {}, importId)).toEqual(first);
		expect(await counts()).toEqual(before);
		// The next batch may overlap; a new import is another one.
		expect(
			await s.run([rows[0]!, { ...rows[0]!, line: 6 }], {}, importId)
		).toMatchObject([{ outcome: 'created' }, { outcome: 'added' }]);
		expect(await s.stock('New')).toEqual([14]);
	});

	it('books once when the same batch arrives twice at the same time', async () => {
		const s = await setup();
		const importId = randomUUID();
		const answers = await Promise.all(
			[1, 2, 3].map(() => s.run(rows, {}, importId))
		);
		expect(answers[1]).toEqual(answers[0]);
		expect(answers[2]).toEqual(answers[0]);
		expect(await s.stock('New')).toEqual([9]);
		expect(await prisma.product.count()).toBe(2);
		expect(await prisma.movement.count()).toBe(2);
	});

	it('refuses other content under a used line, also of another person', async () => {
		const s = await setup();
		const importId = randomUUID();
		await s.run([rows[0]!], {}, importId);
		const used = { outcome: 'failed', reason: 'LINE_USED', booked: null };
		expect(
			await s.run([{ ...rows[0]!, quantity: '6' }], {}, importId)
		).toMatchObject([used]);
		const member = await s.share('member');
		expect(await s.run([rows[0]!], {}, importId, member)).toMatchObject([
			used,
		]);
		expect(await s.stock('New')).toEqual([5]);
	});

	it('undoes a line the database refuses, alone, and takes it again', async () => {
		const s = await setup();
		vi.spyOn(console, 'error').mockImplementation(() => {});
		await s.product('Full');
		const at = { location: AT };
		const max = '9'.repeat(15);
		const importId = randomUUID();
		const batch = [
			{ line: 1, name: 'Full', quantity: max, ...at },
			// One more than the column holds, with data of its own.
			{ line: 2, name: 'Full', quantity: '1', category: 'x', ...at },
			{ line: 3, name: 'After', quantity: '1', ...at },
		];
		expect(await s.run(batch, {}, importId)).toMatchObject([
			{ outcome: 'added' },
			{ outcome: 'failed', reason: 'FAILED' },
			{ outcome: 'created' },
		]);
		const full = await prisma.product.findFirstOrThrow({
			where: { name: 'Full' },
		});
		expect(full).toMatchObject({ category: null, revision: 1 });
		await prisma.stockItem.updateMany({
			where: { productId: full.id },
			data: { quantity: 1 },
		});
		expect(await s.run(batch, {}, importId)).toMatchObject([
			{ outcome: 'added' },
			{ outcome: 'added', booked: '1' },
			{ outcome: 'created' },
		]);
		expect(await s.stock('Full')).toEqual([2]);
		vi.restoreAllMocks();
	});

	it('goes along with a booking that waits for the same space', async () => {
		const s = await setup();
		const milk = await s.product('Milk');
		let release = () => {};
		const gate = new Promise<void>((resolve) => (release = resolve));
		const holder = underBookingLocks(s.spaceId, () => gate);
		const batch = s.run([
			{ line: 1, name: 'Milk', quantity: '1', location: AT },
		]);
		const booking = ok(
			s.owner,
			'mutation ($input: BookingInput!) { book(input: $input) { movement { id } } }',
			{
				input: {
					movementId: uuidv7(),
					spaceId: s.spaceId,
					type: 'consume',
					productId: milk.id,
					locationId: s.shelf.id,
					quantity: '1',
				},
			}
		);
		release();
		await Promise.all([holder, batch, booking]);
		expect(await s.stock('Milk')).toEqual([0]);
	});

	it('forgets lines after 90 days', async () => {
		const s = await setup();
		await s.run(rows);
		const day = 86_400_000;
		await purgeImportLines(new Date(Date.now() + 89 * day));
		expect(await prisma.importLine.count()).toBe(3);
		await purgeImportLines(new Date(Date.now() + 91 * day));
		expect(await prisma.importLine.count()).toBe(0);
	});
});

describe('our own exports', () => {
	const csv = async (
		s: Awaited<ReturnType<typeof setup>>,
		kind: 'products' | 'stock',
		locale: 'de' | 'en'
	) => {
		const stream = await exportCsv({
			spaceId: s.spaceId,
			kind,
			locale,
			productWhere: {},
		});
		let text = '';
		for await (const part of stream) text += String(part);
		const sep = locale === 'de' ? ';' : ',';
		// Enough for these values; the web's parser has its own tests.
		const cells = (line: string) =>
			[
				...line.matchAll(
					// eslint-disable-next-line security/detect-non-literal-regexp -- `;` or `,`
					new RegExp(
						`(?:^|${sep})(?:"((?:[^"]|"")*)"|([^${sep}]*))`,
						'g'
					)
				),
			].map((m) => m[1]?.replaceAll('""', '"') ?? m[2]!);
		return text.slice(1).trim().split('\r\n').slice(1).map(cells);
	};

	it.each(['de', 'en'] as const)(
		'come back unchanged (%s)',
		async (locale) => {
			const s = await setup();
			const odd = await s.product('Tea', ['1,5', '222'], {
				category: 'Drinks',
				tags: ['hot', 'green'],
				manufacturer: 'Leaf',
				units: {
					create: [
						{ name: 'a;b=c\\', factor: 2.5 },
						{ name: 'Box', factor: 12 },
					],
				},
			});
			await prisma.productSpaceSetting.create({
				data: {
					spaceId: s.spaceId,
					productId: odd.id,
					minQuantity: 1.5,
					defaultLocationId: s.shelf.id,
				},
			});
			await s.run([
				{ line: 1, name: 'Tea', quantity: '2,5', location: AT },
				{
					line: 2,
					name: 'Tea',
					quantity: '3',
					location: AT,
					expiresOn: '2030-01-31',
				},
			]);
			const products = (await csv(s, 'products', locale)).map(
				(c, line) => ({
					line,
					name: c[0],
					category: c[1],
					tags: c[2],
					code: c[3],
					unit: c[4],
					manufacturer: c[5],
					units: c[8],
					minQuantity: c[9],
					location: c[10],
				})
			);
			expect(await s.preview(products)).toMatchObject([
				{ action: 'update', kept: [], unchanged: true },
			]);
			const stock = (await csv(s, 'stock', locale)).map((c, line) => ({
				line,
				name: c[0],
				location: c[1],
				quantity: c[2],
				unit: c[3],
				expiresOn: c[4],
				mode: 'set',
			}));
			const seen = await s.preview(stock);
			expect(seen).toHaveLength(2);
			for (const r of seen) expect(r.stockAfter).toBe(r.stockNow);

			// Into an empty catalog: everything is there again.
			await prisma.movement.deleteMany();
			await prisma.stockItem.deleteMany();
			await prisma.product.deleteMany();
			expect(await s.run(products)).toMatchObject([
				{ outcome: 'created' },
			]);
			await s.run(stock);
			const again = (await csv(s, 'products', locale)).map((c) =>
				c.join('|')
			);
			expect(again).toEqual([
				[
					...[
						products[0]!.name,
						products[0]!.category,
						products[0]!.tags,
					],
					...[products[0]!.code, products[0]!.unit],
					...[products[0]!.manufacturer, '', '', products[0]!.units],
					...[products[0]!.minQuantity, products[0]!.location, ''],
				].join('|'),
			]);
			expect(await s.stock('Tea')).toEqual([2.5, 3]);
		}
	);
});
