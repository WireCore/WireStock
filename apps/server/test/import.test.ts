import { randomUUID } from 'node:crypto';
import { request } from 'node:http';
import { type AddressInfo, connect } from 'node:net';
import { fileURLToPath } from 'node:url';
import { type DocumentNode, parse, print } from 'graphql';
import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from 'vitest';
import prisma from '../src/database.js';
import { MAX_QUERY_TOKENS } from '../src/graphql/plugin.js';
import { exportCsv } from '../src/services/ExportService.js';
import { purgeImportLines } from '../src/services/ImportService.js';
import { underBookingLocks } from '../src/services/MinStockService.js';
import { env } from '../src/lib/env.js';
import { buildServer } from '../src/server.js';
import { resetDb } from './helpers/db.js';
import { signUpAndSignIn } from './helpers/session.js';
import { uuidv7 } from './helpers/uuid.js';

const app = buildServer();
beforeAll(() => app.listen({ port: 0, host: '127.0.0.1' }));
afterAll(() => app.close());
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
const PREVIEW = `query ($spaceId: ID!, $rows: [ImportRowInput!]!, $createLocations: Boolean, $locationId: ID, $numberFormat: ImportNumberFormat) {
	importPreview(spaceId: $spaceId, rows: $rows, createLocations: $createLocations, locationId: $locationId, numberFormat: $numberFormat) {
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
				{ line: 2, name: 'milk', quantity: '1.5', location: AT },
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
			[{ ...ok, name: 'X', code: '4,00638E+12' }, 'CODE_NUMBER code'],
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
			[{ ...ok, openedOn: '2999-01-01' }, 'DATE openedOn'],
			[{ ...ok, shelfLifeDays: '1.5' }, 'DAYS shelfLifeDays'],
			[{ ...ok, openedLifeDays: '36501' }, 'DAYS openedLifeDays'],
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

	it('reads numbers in the format of the file only', async () => {
		const s = await setup();
		await s.product('Milk');
		const read = async (quantity: string, numberFormat: string) => {
			const [r] = await s.preview(
				[{ line: 1, name: 'Milk', quantity, location: AT }],
				{ numberFormat }
			);
			return r!.quantity ?? r!.reason;
		};
		for (const [text, comma, point] of [
			['1.234', '1234', '1.234'],
			['1,234', '1.234', '1234'],
			['1.234,5', '1234.5', 'QUANTITY'],
			['1,234.5', 'QUANTITY', '1234.5'],
			['1.234.567', '1234567', 'QUANTITY'],
			['0.500', 'QUANTITY', '0.5'],
			['2,5', '2.5', 'QUANTITY'],
			['12.34', 'QUANTITY', '12.34'],
			['1234', '1234', '1234'],
		] as const) {
			expect([text, await read(text, 'comma')]).toEqual([text, comma]);
			expect([text, await read(text, 'point')]).toEqual([text, point]);
		}
	});

	it('refuses a second count of the same row, also when sent again', async () => {
		const s = await setup();
		await s.product('Milk');
		const set = { name: 'Milk', location: AT, mode: 'set' };
		const rows = [
			{ line: 1, ...set, quantity: '5' },
			{ line: 2, ...set, quantity: '1' },
			{ line: 3, ...set, quantity: '2', expiresOn: '2030-01-31' },
			{ line: 4, ...set, quantity: '3', openedOn: '2026-01-31' },
			{ line: 5, ...set, quantity: '1', mode: 'add' },
		];
		const twice = 'SET_TWICE quantity';
		const expected = [null, twice, null, null, null];
		// The overview marks both; a client that sends them anyway doubles nothing.
		expect(reasons(await s.preview(rows))).toEqual([
			twice,
			...expected.slice(1),
		]);
		const importId = randomUUID();
		const first = await s.run(rows, {}, importId);
		expect(reasons(first)).toEqual(expected);
		expect(await s.run(rows, {}, importId)).toEqual(first);
		expect((await s.stock('Milk')).sort()).toEqual([2, 3, 6]);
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
				rows: Array.from({ length: 51 }, (_, i) => row(i)),
			},
		});
		expect(res.errors?.[0]?.extensions.code).toBe('VALIDATION');
	});

	it('names rows without the ids of hidden products', async () => {
		const s = await setup();
		const { id } = await s.product('Milk');
		const [row] = await s.preview(
			[{ line: 1, name: 'Milk', quantity: '1', location: AT }],
			{},
			await s.share('member')
		);
		expect(row!.productId).toBeNull();
		expect(row!.stockKey).not.toContain(id);
	});
});

describe('large requests', () => {
	/// Over a real socket: `inject` has no chunked bodies.
	async function post(
		auth: Auth | null,
		body: string,
		chunked = false,
		extra: Record<string, string> = {}
	) {
		const { port } = app.server.address() as AddressInfo;
		return new Promise<{ status: number; body: string }>(
			(resolve, reject) => {
				let answered = false;
				const req = request(
					{
						port,
						host: '127.0.0.1',
						path: '/graphql',
						method: 'POST',
						headers: {
							'content-type': 'application/json',
							...(auth && {
								authorization: `Bearer ${auth.token}`,
							}),
							...(!chunked && {
								'content-length': Buffer.byteLength(body),
							}),
							...extra,
						},
					},
					(res) => {
						answered = true;
						let text = '';
						res.on('data', (d) => (text += String(d)));
						res.on('end', () =>
							resolve({ status: res.statusCode!, body: text })
						);
						res.on('error', reject);
					}
				);
				// The server may answer and close before all is sent.
				req.on('error', (e) => {
					if (!answered) reject(e);
				});
				// Two writes: chunked without a length.
				req.write(body.slice(0, 10));
				req.end(body.slice(10));
			}
		);
	}
	const large = (spaceId: string, bytes: number) =>
		JSON.stringify({
			query: PREVIEW,
			variables: {
				spaceId,
				rows: Array.from({ length: bytes / 1000 }, (_, line) => ({
					line,
					name: 'Milk',
					category: 'x'.repeat(100),
					note: 'x'.repeat(900),
				})),
			},
		});

	it('are for signed-in callers, up to 4 MB', async () => {
		const s = await setup();
		const body = large(s.spaceId, 1_500_000);
		for (const chunked of [false, true]) {
			const res = await post(null, body, chunked);
			expect(res).toMatchObject({
				status: 413,
				body: '{"code":"VALIDATION","reason":"SIZE"}',
			});
			const mine = await post(s.owner, body, chunked);
			expect(mine.status).toBe(200);
			expect(mine.body).toContain('"stockKey"');
			const over = await post(
				s.owner,
				large(s.spaceId, 5_000_000),
				chunked
			);
			// Without a size it is noticed while reading, by mercurius.
			expect([over.status, over.body]).toEqual(
				chunked
					? [200, expect.stringContaining('INTERNAL')]
					: [413, expect.stringContaining('SIZE')]
			);
		}
		const forged = { ...s.owner, token: 'x.y' };
		expect((await post(forged, body)).status).toBe(413);
	});

	it('decides before the body arrives and reads no more than announced', async () => {
		const { port } = app.server.address() as AddressInfo;
		const talk = (head: string, body = '') =>
			new Promise<string>((resolve, reject) => {
				let text = '';
				const socket = connect(port, '127.0.0.1', () =>
					socket.write(
						`POST /graphql HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\n${head}\r\n\r\n${body}`
					)
				);
				socket.on('data', (d) => {
					text += String(d);
					if (text.includes('}')) socket.destroy();
				});
				socket.on('close', () => resolve(text));
				socket.on('error', reject);
			});
		// Nothing of the body is sent.
		expect(await talk('Content-Length: 3000000')).toContain(' 413 ');
		expect(await talk('Transfer-Encoding: chunked')).toContain(' 413 ');
		// Announced as 2 bytes: the rest is no part of this request.
		const small = await talk('Content-Length: 2', '{}' + 'a'.repeat(3e6));
		expect(small).toContain(' 400 ');
	});

	it('refuses a query text of too many parts', async () => {
		const s = await setup();
		for (const who of [null, s.owner]) {
			const res = await gql(who, `{ ${'a '.repeat(400_000)}}`, {});
			expect(JSON.stringify(res)).toContain(
				` ${MAX_QUERY_TOKENS} tokens. Parsing aborted`
			);
		}
	});

	it('leaves room for every query of our apps', async () => {
		const file = new URL(
			'../../../packages/api-types/src/graphql.ts',
			import.meta.url
		);
		const documents = Object.entries(
			(await import(fileURLToPath(file))) as Record<string, DocumentNode>
		).filter(([name]) => name.endsWith('Document'));
		expect(documents.length).toBeGreaterThan(50);
		const sizes = documents.map(
			([, document]) => parse(print(document)).tokenCount!
		);
		expect(Math.max(...sizes)).toBeLessThan(MAX_QUERY_TOKENS / 4);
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
			manufacturerNumber: 'N-1',
			shelfLifeDays: '30',
			openedLifeDays: '5',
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
			manufacturerNumber: 'N-1',
			shelfLifeDays: 30,
			openedLifeDays: 5,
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
			shelfLifeDays: 0,
			units: { create: { name: 'Box', factor: 6 } },
		});
		const row = {
			shelfLifeDays: '9',
			openedLifeDays: '4',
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
			kept: ['name', 'category', 'shelfLifeDays', 'units'],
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
			shelfLifeDays: 0,
			openedLifeDays: 4,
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
			// Of whichever batch was first.
			{ name: expect.stringMatching(/^box$/i), parentId: bays[0]!.id },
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

	it('gives up the whole batch on a deadlock and takes it again', async () => {
		const s = await setup();
		const milk = await s.product('Milk');
		const rows = [
			{ line: 1, name: 'New', quantity: '1', location: AT },
			{ line: 2, name: 'Milk', quantity: '1', location: AT },
			{ line: 3, name: 'Milk', category: 'Dairy' },
		];
		const importId = randomUUID();
		let held = () => {};
		const ready = new Promise<void>((resolve) => (held = resolve));
		let go = () => {};
		const waiting = new Promise<void>((resolve) => (go = resolve));
		const elsewhere = await prisma.space.create({
			data: {
				ownerUserId: s.owner.userId,
				name: 'Other',
				mode: 'business',
				modules: [],
			},
		});
		// Holds the product, then waits for the space the import holds. Its
		// many changes make the import the one the database ends.
		const other = prisma.$transaction(
			async (tx) => {
				await tx.importLine.createMany({
					data: Array.from({ length: 500 }, (_, line) => ({
						importId: 'other',
						line,
						spaceId: elsewhere.id,
						payloadHash: 'x',
						result: {},
					})),
				});
				await tx.product.updateMany({
					where: { id: milk.id },
					data: { imageFileId: null, revision: 5 },
				});
				held();
				await waiting;
				await new Promise((r) => setTimeout(r, 300));
				await tx.$queryRaw`SELECT id FROM Space WHERE id = ${s.spaceId} FOR UPDATE`;
			},
			{ timeout: 20_000 }
		);
		await ready;
		const batch = gql(s.owner, IMPORT, {
			input: { importId, spaceId: s.spaceId, rows },
		});
		go();
		const [answer] = await Promise.all([batch, other]);
		expect(answer.errors?.[0]?.extensions.code).toBe('INTERNAL');
		expect(await prisma.importLine.count({ where: { importId } })).toBe(0);
		expect(await prisma.product.count()).toBe(1);
		expect(await s.run(rows, {}, importId)).toMatchObject([
			{ outcome: 'created' },
			{ outcome: 'added' },
			{ outcome: 'added' },
		]);
		expect(await s.stock('Milk')).toEqual([1]);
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
			spaceIds: [s.spaceId],
			prices: false,
			values: false,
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
				manufacturerNumber: 'N-1',
				shelfLifeDays: 30,
				openedLifeDays: 5,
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
				{ line: 1, name: 'Tea', quantity: '2.5', location: AT },
				{
					line: 2,
					name: 'Tea',
					quantity: '3',
					location: AT,
					expiresOn: '2030-01-31',
				},
				// Opened packs with the same dates are rows of their own.
				{
					line: 3,
					name: 'Tea',
					quantity: '1',
					location: AT,
					openedOn: '2026-01-31',
				},
				{
					line: 4,
					name: 'Tea',
					quantity: '7',
					location: AT,
					expiresOn: '2030-01-31',
					openedOn: '2026-01-31',
				},
			]);
			const numberFormat = locale === 'de' ? 'comma' : 'point';
			const products = (await csv(s, 'products', locale)).map(
				(c, line) => ({
					line,
					name: c[0],
					category: c[1],
					tags: c[2],
					code: c[3],
					unit: c[4],
					manufacturer: c[5],
					manufacturerNumber: c[6],
					shelfLifeDays: c[7],
					units: c[8],
					minQuantity: c[9],
					location: c[10],
					openedLifeDays: c[11],
				})
			);
			const allProducts = await csv(s, 'products', locale);
			expect(await s.preview(products, { numberFormat })).toMatchObject([
				{ action: 'update', kept: [], unchanged: true },
			]);
			const stock = (await csv(s, 'stock', locale)).map((c, line) => ({
				line,
				name: c[0],
				location: c[1],
				quantity: c[2],
				unit: c[3],
				expiresOn: c[4],
				openedOn: c[6],
				mode: 'set',
			}));
			const allStock = await csv(s, 'stock', locale);
			const seen = await s.preview(stock, { numberFormat });
			expect(seen).toHaveLength(4);
			for (const r of seen) expect(r.stockAfter).toBe(r.stockNow);

			// Into an empty catalog: everything is there again.
			await prisma.movement.deleteMany();
			await prisma.stockItem.deleteMany();
			await prisma.product.deleteMany();
			expect(await s.run(products, { numberFormat })).toMatchObject([
				{ outcome: 'created' },
			]);
			await s.run(stock, { numberFormat });
			expect(await csv(s, 'products', locale)).toEqual(allProducts);
			expect((await csv(s, 'stock', locale)).sort()).toEqual(
				allStock.sort()
			);
		}
	);
});

it('limits previews per person', async () => {
	const { owner, spaceId, share, run } = await setup();
	const member = await share('member');
	const limited = async (who: Auth) =>
		(
			await gql(who, PREVIEW, {
				spaceId,
				rows: [{ line: 1, name: 'Milk' }],
			})
		).errors?.[0]?.extensions.code === 'RATE_LIMIT';
	env.RATE_LIMITS = true;
	try {
		for (let i = 0; i < 20; i++) expect(await limited(owner)).toBe(false);
		expect(await limited(owner)).toBe(true);
		expect(await limited(member)).toBe(false);
		// Importing goes on.
		expect(await run([{ line: 1, name: 'Milk' }])).toHaveLength(1);
	} finally {
		env.RATE_LIMITS = false;
	}
});
