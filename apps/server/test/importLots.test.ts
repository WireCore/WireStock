import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import prisma from '../src/database.js';
import { buildServer } from '../src/server.js';
import { resetDb } from './helpers/db.js';
import { signUpAndSignIn } from './helpers/session.js';
import { uuidv7 } from './helpers/uuid.js';

vi.setConfig({ testTimeout: 30_000 });

const app = buildServer();
beforeEach(resetDb);

type Auth = { token: string; userId: string };
type Row = {
	line: number;
	batch?: string;
	serials?: string;
	name?: string;
	location?: string;
} & Record<string, unknown>;
type Seen = {
	line: number;
	action: string;
	reason: string | null;
	field: string | null;
	quantity: string | null;
	stockNow: string | null;
	stockAfter: string | null;
	stockKey: string | null;
	otherStock: string | null;
	kept: string[];
	batch: string | null;
	tracking: string | null;
	devicesHere: number | null;
	addReason: string | null;
	setReason: string | null;
	price: string | null;
	startsPrice: boolean;
};
type Preview = {
	rows: Seen[];
	leftover: { stockKey: string; serials: string[]; total: number }[];
	needs: { key: string; named: number[][]; leftover: string | null }[];
	pricesIgnored: string | null;
};
type Done = {
	line: number;
	outcome: string;
	reason: string | null;
	field: string | null;
	booked: string | null;
};

async function gql(auth: Auth, query: string, variables: object) {
	const res = await app.inject({
		method: 'POST',
		url: '/graphql',
		headers: { authorization: `Bearer ${auth.token}` },
		payload: { query, variables },
	});
	return res.json<{
		data?: Record<string, unknown> | null;
		errors?: { extensions: { code: string; reason?: string } }[];
	}>();
}
async function ok<T>(auth: Auth, query: string, variables: object) {
	const res = await gql(auth, query, variables);
	expect(res.errors).toBeUndefined();
	return Object.values(res.data!)[0] as T;
}
const PREVIEW = `query ($spaceId: ID!, $rows: [ImportRowInput!]!, $trackNew: Boolean, $createLocations: Boolean, $numberFormat: ImportNumberFormat) {
	importPreview(spaceId: $spaceId, rows: $rows, trackNew: $trackNew, createLocations: $createLocations, numberFormat: $numberFormat) {
		pricesIgnored
		leftover { stockKey serials total }
		needs { key reason field named leftover }
		rows { line action reason field quantity stockNow stockAfter stockKey otherStock kept
			batch tracking devicesHere addReason setReason price startsPrice needs }
	}
}`;
const IMPORT = `mutation ($input: ImportRowsInput!) {
	importRows(input: $input) { line outcome reason field booked } }`;
const BOOK = `mutation ($input: BookingInput!) { book(input: $input) { movement { id } } }`;
const ISSUE = `mutation ($input: IssueDeviceInput!) { issueDevice(input: $input) { id } }`;
const PRICES = `query ($spaceId: ID!, $productId: ID!) { productPrices(spaceId: $spaceId, productId: $productId, take: 50, skip: 0) {
	averagePrice steps { kind price } } }`;

const MODULES = ['batches', 'serials', 'assignments', 'units', 'valuation'];

async function setup({ modules = MODULES, org = false } = {}) {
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
	const { id: spaceId } = await prisma.space.create({
		data: { ...catalog, name: 'Lager', mode: 'business', modules },
	});
	const place = async (name: string, of = spaceId) =>
		(
			await prisma.location.create({
				data: { spaceId: of, name, type: 'shelf' },
			})
		).id;
	const shelf = await place('Regal');
	const product = async (
		name: string,
		tracking: 'none' | 'batch' | 'serial' = 'none',
		more: object = {}
	) =>
		(
			await prisma.product.create({
				data: {
					...catalog,
					name,
					searchText: name.toLowerCase(),
					tracking,
					...more,
				},
			})
		).id;
	const book = (
		type: string,
		productId: string,
		quantity: string,
		input: object = {}
	) =>
		ok(owner, BOOK, {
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
	/// Every line lies on the shelf unless it says so.
	const placed = (rows: Row[]) =>
		rows.map((r) => ({ location: 'Regal', ...r }));
	const preview = (rows: Row[], options: object = {}, who: Auth = owner) =>
		ok<Preview>(who, PREVIEW, { spaceId, rows: placed(rows), ...options });
	const run = (
		rows: Row[],
		options: object = {},
		importId: string = randomUUID(),
		who: Auth = owner
	) =>
		ok<Done[]>(who, IMPORT, {
			input: { importId, spaceId, rows: placed(rows), ...options },
		});
	/// What is there: "L1 4", "- 3" for goods without a number.
	const stock = async (name: string, locationId?: string) =>
		(
			await prisma.stockItem.findMany({
				where: {
					spaceId,
					locationId,
					product: { name },
					quantity: { not: 0 },
				},
				include: { lot: true },
			})
		)
			.map((s) =>
				[
					s.lot?.code ?? '-',
					s.quantity.toString(),
					s.openedOn &&
						`opened ${s.openedOn.toISOString().slice(0, 10)}`,
				]
					.filter(Boolean)
					.join(' ')
			)
			.sort();
	/// The average, and the steps that said a price.
	const prices = async (productId: string) => {
		const { averagePrice, steps } = await ok<{
			averagePrice: string | null;
			steps: { kind: string; price: string | null }[];
		}>(owner, PRICES, { spaceId, productId });
		return [
			averagePrice,
			...steps.filter((s) => s.price).map((s) => `${s.kind} ${s.price}`),
		];
	};
	const member = async (role: 'member' | 'manager') => {
		const user = await signUpAndSignIn(app, {
			email: `${role}@example.com`,
		});
		if (organizationId) await join(user.userId, 'member');
		await prisma.spaceGrant.create({
			data: { spaceId, userId: user.userId, role },
		});
		return user;
	};
	const file = async (kind: string, auth: Auth = owner) => {
		const res = await app.inject({
			url: `/api/v1/spaces/${spaceId}/export/${kind}.csv?locale=en`,
			headers: { authorization: `Bearer ${auth.token}` },
		});
		expect(res.statusCode).toBe(200);
		return res.body
			.replace(/^\uFEFF/, '')
			.trim()
			.split('\r\n')
			.map((l) => l.split(','));
	};
	return {
		owner,
		catalog,
		spaceId,
		shelf,
		place,
		product,
		book,
		preview,
		run,
		stock,
		prices,
		member,
		file,
	};
}
const reasons = (seen: Preview) =>
	seen.rows.map((r) => (r.reason ? `${r.reason} ${r.field}` : null));

/// Glue in two batches, drills with two numbers.
async function filled(options?: Parameters<typeof setup>[0]) {
	const t = await setup(options);
	const glue = await t.product('Kleber', 'batch');
	const drill = await t.product('Bohrer', 'serial');
	await t.book('receive', glue, '4', {
		lotCode: 'L1',
		expiresOn: '2099-03-01',
	});
	await t.book('receive', glue, '6', {
		lotCode: 'L2',
		expiresOn: '2099-06-01',
	});
	await t.book('receive', drill, '2', { lotCodes: ['A1', 'A2'] });
	return { ...t, glue, drill };
}

describe('setting the stock of a product with batches', () => {
	it('never adds to the batches when the file does not name one', async () => {
		const t = await filled();
		const line = { line: 1, name: 'Kleber', quantity: '10', mode: 'set' };
		const [done] = await t.run([line]);
		expect(await t.stock('Kleber')).toEqual(['L1 4', 'L2 6']);
		expect(done).toMatchObject({
			outcome: 'failed',
			reason: 'LOT_NEEDED',
			field: 'batch',
		});
		expect(await t.run([{ ...line, name: 'Bohrer' }])).toMatchObject([
			{ reason: 'LOT_NEEDED', field: 'serials' },
		]);
		expect(await t.stock('Bohrer')).toEqual(['A1 1', 'A2 1']);
		// Also not where some lie without a batch: 10 may be all of it.
		await t.book('receive', t.glue, '3');
		for (const quantity of ['10', '0'])
			expect(await t.run([{ ...line, quantity }])).toMatchObject([
				{ reason: 'LOT_NEEDED', field: 'batch' },
			]);
	});

	it('applies to exactly the batch of the line', async () => {
		const t = await filled();
		const lines = [
			{
				line: 1,
				name: 'Kleber',
				quantity: '9',
				batch: ' l2 ',
				mode: 'set',
			},
			{
				line: 2,
				name: 'Kleber',
				quantity: '1.5',
				batch: 'L3',
				mode: 'set',
			},
		];
		const seen = await t.preview(lines);
		expect(seen.rows).toMatchObject([
			{ stockNow: '6', stockAfter: '9', otherStock: null },
			{ stockNow: '0', stockAfter: '1.5', batch: 'L3' },
		]);
		expect(await t.run(lines)).toMatchObject([
			{ outcome: 'set', booked: '3' },
			{ outcome: 'set', booked: '1.5' },
		]);
		expect(await t.stock('Kleber')).toEqual(['L1 4', 'L2 9', 'L3 1.5']);
		await t.run([
			{
				line: 1,
				name: 'Kleber',
				quantity: '0',
				batch: 'L1',
				mode: 'set',
			},
		]);
		expect(await t.stock('Kleber')).toEqual(['L2 9', 'L3 1.5']);
	});

	it('refuses a second count of a batch, not of another one', async () => {
		const t = await filled();
		const line = (line: number, batch: string) => ({
			line,
			name: 'Kleber',
			quantity: '1',
			batch,
			mode: 'set',
		});
		const lines = [line(1, 'L1'), line(2, 'L2'), line(3, 'l1')];
		expect(reasons(await t.preview(lines))).toEqual([
			'SET_TWICE quantity',
			null,
			'SET_TWICE quantity',
		]);
		const importId = randomUUID();
		const outcome = [
			{ outcome: 'set' },
			{ outcome: 'set' },
			{ reason: 'SET_TWICE' },
		];
		expect(await t.run(lines, {}, importId)).toMatchObject(outcome);
		expect(await t.run(lines, {}, importId)).toMatchObject(outcome);
	});

	it('keeps opened packs apart when the file tells them, else counts the batch', async () => {
		const t = await filled();
		const opened = {
			name: 'Kleber',
			batch: 'L1',
			openedOn: '2026-01-31',
			expiresOn: '2026-02-28',
		};
		// An opened pack may end before its batch, and does not date it.
		await t.run([{ line: 1, quantity: '2', ...opened }]);
		expect(await t.stock('Kleber')).toEqual([
			'L1 2 opened 2026-01-31',
			'L1 4',
			'L2 6',
		]);
		expect(
			reasons(
				await t.preview([
					{
						...opened,
						line: 1,
						quantity: '1',
						expiresOn: '2100-01-01',
					},
				])
			)
		).toEqual(['LOT_DATE expiresOn']);
		const set = { name: 'Kleber', batch: 'L1', mode: 'set' };
		const apart = [
			{ ...set, line: 1, quantity: '5', openedOn: '' },
			{ ...set, line: 2, quantity: '1', openedOn: '2026-01-31' },
		];
		expect((await t.preview(apart)).rows).toMatchObject([
			{ stockNow: '4', stockAfter: '5' },
			{ stockNow: '2', stockAfter: '1' },
		]);
		await t.run(apart);
		expect(await t.stock('Kleber')).toEqual([
			'L1 1 opened 2026-01-31',
			'L1 5',
			'L2 6',
		]);
		// Without the column: all 6 of it. What is open goes first.
		const whole = [{ ...set, line: 1, quantity: '4.5' }];
		expect((await t.preview(whole)).rows).toMatchObject([
			{ stockNow: '6', stockAfter: '4.5' },
		]);
		expect(await t.run(whole)).toMatchObject([{ booked: '-1.5' }]);
		expect(await t.stock('Kleber')).toEqual(['L1 4.5', 'L2 6']);
	});

	it('leaves goods without a batch beside it and says so', async () => {
		const t = await filled();
		await t.book('receive', t.glue, '3');
		const lines = [
			{
				line: 1,
				name: 'Kleber',
				quantity: '5',
				batch: 'L1',
				mode: 'set',
			},
			{
				line: 2,
				name: 'Kleber',
				quantity: '6',
				batch: 'L2',
				mode: 'set',
			},
			{ line: 3, name: 'Kleber', quantity: '2', batch: '', mode: 'set' },
		];
		expect((await t.preview(lines)).rows).toMatchObject([
			{ otherStock: '3', stockAfter: '5' },
			{ otherStock: '3', stockAfter: '6' },
			{ stockNow: '3', stockAfter: '2', otherStock: '10' },
		]);
		await t.run(lines);
		expect(await t.stock('Kleber')).toEqual(['- 2', 'L1 5', 'L2 6']);
	});

	it('says which lines name the batches an empty cell needs', async () => {
		const t = await filled();
		const line = (line: number, batch: string) => ({
			line,
			name: 'Kleber',
			quantity: '3',
			batch,
			mode: null,
		});
		const needs = async (...lines: ReturnType<typeof line>[]) => {
			const seen = await t.preview(lines);
			expect(seen.rows.at(-1)).toMatchObject({
				reason: null,
				needs: seen.needs[0]!.key,
			});
			return seen.needs;
		};
		const need = {
			key: expect.any(String) as string,
			reason: 'LOT_NEEDED',
			field: 'batch',
			leftover: null,
		};
		expect(await needs(line(9, ''))).toEqual([{ ...need, named: [[]] }]);
		expect(
			await needs(
				line(1, 'L1'),
				line(2, 'l1'),
				line(3, 'L2'),
				line(9, '')
			)
		).toEqual([{ ...need, named: [[1, 2], [3]] }]);
		// Named by a line that is skipped, or that collides: not named.
		const set = (l: ReturnType<typeof line>, mode = 'set') => ({
			...l,
			mode,
		});
		const rest = [set(line(3, 'L2')), set(line(9, ''))];
		const last = async (...lines: ReturnType<typeof set>[]) =>
			reasons(await t.preview([...lines, ...rest])).at(-1);
		expect(await last(set(line(1, 'L1')))).toBe(null);
		expect(await last(set(line(1, 'L1')), set(line(2, 'L1'), 'skip'))).toBe(
			null
		);
		expect(await last(set(line(1, 'L1'), 'skip'))).toBe('LOT_NEEDED batch');
		expect(await last(set(line(1, 'L1')), set(line(2, 'L1')))).toBe(
			'LOT_NEEDED batch'
		);
	});

	it('takes devices that are booked out as named', async () => {
		const t = await filled();
		const lines = [
			{ line: 1, name: 'Bohrer', quantity: '1', serials: 'A1' },
			{ line: 2, name: 'Bohrer', quantity: '1', serials: '' },
		];
		const seen = await t.preview(lines.map((l) => ({ ...l, mode: null })));
		expect(seen.needs).toMatchObject([
			{ named: [[1]], leftover: seen.leftover[0]!.stockKey },
		]);
		const set = lines.map((l) => ({ ...l, mode: 'set' }));
		expect(await t.run(set)).toMatchObject([
			{ booked: '0' },
			{ reason: 'LOT_NEEDED' },
		]);
		expect(
			await t.run([{ ...set[0]!, removes: ['A2'] }, set[1]!])
		).toMatchObject([{ booked: '-1' }, { booked: '1' }]);
		expect(await t.stock('Bohrer')).toEqual(['- 1', 'A1 1']);
	});
});

describe('setting devices', () => {
	const set = { name: 'Bohrer', mode: 'set' };

	it('takes the numbers of the file as those that are there', async () => {
		const t = await filled();
		const lines = [
			{ ...set, line: 1, quantity: '2', serials: 'a1\nB1' },
			{ ...set, line: 2, quantity: '1', serials: 'B2' },
		];
		const seen = await t.preview(lines);
		expect(seen.rows).toMatchObject([
			{ devicesHere: 1, stockNow: '2', stockAfter: '3' },
			{ devicesHere: 0, stockNow: '3', stockAfter: '4' },
		]);
		expect(seen.leftover).toEqual([
			{ stockKey: seen.rows[0]!.stockKey, serials: ['A2'], total: 1 },
		]);
		// Not decided: the others stay.
		await t.run(lines);
		expect(await t.stock('Bohrer')).toEqual([
			'A1 1',
			'A2 1',
			'B1 1',
			'B2 1',
		]);
	});

	it('books out what the person decided, and only what is there', async () => {
		const t = await filled();
		const other = await t.place('Keller');
		await t.book('receive', t.drill, '1', {
			lotCodes: ['C1'],
			locationId: other,
		});
		const line = {
			...set,
			line: 1,
			quantity: '2',
			serials: 'B1,A1',
			removes: ['A2', 'C1', 'nowhere', 'B1', 'a1'],
		};
		expect((await t.preview([line])).rows).toMatchObject([
			{ stockNow: '2', stockAfter: '2' },
		]);
		const importId = randomUUID();
		const [done] = await t.run([line], {}, importId);
		expect(done).toMatchObject({ outcome: 'set', booked: '0' });
		expect(await t.run([line], {}, importId)).toEqual([done]);
		expect(await t.stock('Bohrer', t.shelf)).toEqual(['A1 1', 'B1 1']);
		expect(await t.stock('Bohrer', other)).toEqual(['C1 1']);
	});

	it('names as left over what no line has, also not a wrong or skipped one', async () => {
		const t = await filled();
		await t.book('receive', t.drill, '2', { lotCodes: ['A3', 'A4'] });
		const seen = await t.preview([
			{ ...set, line: 1, quantity: '1', serials: 'A1' },
			{ ...set, line: 2, quantity: '7', serials: 'A2' },
			{ ...set, line: 3, quantity: '1', serials: 'A3', mode: 'skip' },
		]);
		expect(reasons(seen)).toEqual([null, 'SERIAL_COUNT serials', null]);
		expect(seen.leftover).toMatchObject([{ serials: ['A4'], total: 1 }]);
	});

	it('with 0 are not there any more; one that never was stays away', async () => {
		const t = await filled();
		expect(
			await t.run([
				{ ...set, line: 1, quantity: '0', serials: 'A1' },
				{ ...set, line: 2, quantity: '0', serials: 'Z9' },
			])
		).toMatchObject([
			{ outcome: 'set', booked: '-1' },
			{ outcome: 'skipped' },
		]);
		expect(await t.stock('Bohrer')).toEqual(['A2 1']);
		expect(await prisma.lot.count({ where: { code: 'Z9' } })).toBe(0);
	});

	it('may set one that is there, but not receive it again', async () => {
		const t = await filled();
		const line = { line: 1, name: 'Bohrer', quantity: '1', serials: 'A1' };
		expect((await t.preview([{ ...line, mode: null }])).rows).toMatchObject(
			[{ reason: null, addReason: 'SERIAL_IN_STOCK', setReason: null }]
		);
		expect(await t.run([line])).toMatchObject([
			{ reason: 'SERIAL_IN_STOCK', field: 'serials' },
		]);
		expect(await t.run([{ ...line, mode: 'set' }])).toMatchObject([
			{ outcome: 'set', booked: '0' },
		]);
		expect(await t.stock('Bohrer')).toEqual(['A1 1', 'A2 1']);
	});
});

describe('checking batches and serial numbers', () => {
	it('names every problem with its line before anything is booked', async () => {
		const t = await filled();
		await t.product('Kabel');
		await t.book('receive', t.drill, '1', {
			lotCodes: ['C1'],
			locationId: await t.place('Keller'),
		});
		await t.book('receive', t.drill, '1', { lotCodes: ['OUT'] });
		const { id: lotId } = await prisma.lot.findFirstOrThrow({
			where: { code: 'OUT' },
		});
		await ok(t.owner, ISSUE, {
			input: {
				id: uuidv7(),
				spaceId: t.spaceId,
				lotId,
				personName: 'Karl',
			},
		});
		const drill = { name: 'Bohrer', quantity: '1' };
		const glue = { name: 'Kleber', quantity: '1' };
		const cases: [object, string | null][] = [
			[{ ...drill, serials: 'N1' }, null],
			[{ ...drill, quantity: '2', serials: 'N2, N3' }, null],
			[
				{ ...drill, quantity: '2', serials: 'N4' },
				'SERIAL_COUNT serials',
			],
			[
				{ ...drill, quantity: '2', serials: 'N5;n5' },
				'SERIAL_TWICE serials',
			],
			[{ ...drill, serials: 'n1' }, 'SERIAL_TWICE serials'],
			[{ ...drill, serials: 'A1' }, 'SERIAL_IN_STOCK serials'],
			[{ ...drill, serials: 'C1' }, 'SERIAL_IN_STOCK serials'],
			[{ ...drill, serials: 'OUT' }, 'SERIAL_ISSUED serials'],
			[
				{ ...drill, serials: 'C1', mode: 'set' },
				'SERIAL_IN_STOCK serials',
			],
			[{ ...drill, batch: 'L1' }, 'NOT_TRACKED batch'],
			[
				{ ...drill, quantity: '', serials: 'N6' },
				'QUANTITY_MISSING quantity',
			],
			[
				{
					...drill,
					quantity: '201',
					serials: Array.from(
						{ length: 201 },
						(_, i) => `M${i}`
					).join(),
				},
				'SERIALS_MANY serials',
			],
			[{ ...drill, serials: 'x'.repeat(65) }, 'TOO_LONG serials'],
			[{ ...glue, batch: 'x'.repeat(65) }, 'TOO_LONG batch'],
			[{ ...glue, serials: 'N7' }, 'NOT_TRACKED serials'],
			[{ ...glue, batch: 'L1', serials: 'N8' }, 'LOT_BOTH serials'],
			[{ ...glue, batch: 'L1', expiresOn: '2099-03-01' }, null],
			[
				{ ...glue, batch: 'L1', expiresOn: '2099-03-02' },
				'LOT_DATE expiresOn',
			],
			// The first line of a new batch dates it.
			[{ ...glue, batch: 'NEW', expiresOn: '2099-01-01' }, null],
			[
				{ ...glue, batch: 'new', expiresOn: '2099-01-02' },
				'LOT_DATE expiresOn',
			],
			[{ ...glue, name: 'Kabel', batch: 'L1' }, 'NOT_TRACKED batch'],
			[{ ...glue, price: 'cheap' }, 'PRICE price'],
			[{ ...glue, price: '1.23456' }, 'PRICE price'],
			[{ ...glue, price: '-1' }, 'PRICE price'],
		];
		// Only then: a product nothing was booked of may still get a tracking.
		await t.book(
			'receive',
			(
				await prisma.product.findFirstOrThrow({
					where: { name: 'Kabel' },
				})
			).id,
			'1'
		);
		const lines = cases.map(([row], line) => ({
			line,
			mode: 'add',
			...row,
		}));
		const before = await prisma.movement.count();
		expect(reasons(await t.preview(lines))).toEqual(
			cases.map(([, r]) => r)
		);
		expect(await prisma.movement.count()).toBe(before);
		expect(await prisma.lot.count({ where: { code: 'N1' } })).toBe(0);
		// The import refuses the same.
		const wrong = lines.filter((_, i) => cases[i]![1]);
		// `n1` and `new` are wrong only after their first line.
		const alone = wrong.filter(
			(l) =>
				!['n1', 'new'].includes(
					String('serials' in l ? l.serials : 'batch' in l && l.batch)
				)
		);
		for (const r of await t.run(alone)) expect(r.outcome).toBe('failed');
		expect(await prisma.movement.count()).toBe(before);
	});

	it('refuses new numbers while the module is off; known ones stay bookable', async () => {
		const t = await filled();
		await prisma.space.update({
			where: { id: t.spaceId },
			data: { modules: [] },
		});
		const lines = [
			{ line: 1, name: 'Kleber', quantity: '1', batch: 'L1' },
			{ line: 2, name: 'Kleber', quantity: '1', batch: 'L9' },
			{ line: 3, name: 'Bohrer', quantity: '1', serials: 'N1' },
			{ line: 4, name: 'Neu', quantity: '1', batch: 'L1' },
		];
		const options = { trackNew: true };
		expect(reasons(await t.preview(lines, options))).toEqual([
			null,
			'MODULE_OFF batch',
			'MODULE_OFF serials',
			'MODULE_OFF batch',
		]);
		expect(
			(await t.run(lines, options)).map((r) => r.reason ?? r.outcome)
		).toEqual(['added', 'MODULE_OFF', 'MODULE_OFF', 'MODULE_OFF']);
		expect(await prisma.product.count({ where: { name: 'Neu' } })).toBe(0);
	});

	it('a member books known and new numbers, and learns nothing of prices', async () => {
		const t = await filled({ org: true });
		const member = await t.member('member');
		const lines = [
			{
				line: 1,
				name: 'Kleber',
				quantity: '1',
				batch: 'L9',
				price: '7.12',
			},
			// Not read at all, so not wrong either.
			{ line: 2, name: 'Kleber', quantity: '1', batch: 'L9', price: '?' },
			{ line: 3, name: 'Neu', quantity: '1', batch: 'L1' },
		];
		const seen = await t.preview(lines, { trackNew: true }, member);
		expect(reasons(seen)).toEqual([null, null, 'MANAGER name']);
		expect(seen.pricesIgnored).toBe('RIGHT');
		expect(seen.rows.map((r) => [r.price, r.startsPrice, r.kept])).toEqual([
			[null, false, []],
			[null, false, []],
			[null, null, []],
		]);
		await t.run(lines, {}, randomUUID(), member);
		expect(await t.stock('Kleber')).toEqual(['L1 4', 'L2 6', 'L9 2']);
		expect(
			await prisma.movement.count({ where: { unitPrice: { not: null } } })
		).toBe(0);
		expect(await t.prices(t.glue)).toEqual([null]);
	});
});

describe('new products with numbers', () => {
	const lines = [
		{ line: 1, name: 'Leim', quantity: '2', batch: '' },
		{ line: 2, name: 'Leim', quantity: '3', batch: 'L1' },
		{ line: 3, name: 'Säge', quantity: '2', serials: 'S1, S2' },
		{ line: 4, name: 'Seil', quantity: '5', batch: '', serials: '' },
	];

	it('are tracked only when the person says so', async () => {
		const t = await setup();
		expect(reasons(await t.preview(lines))).toEqual([
			null,
			'TRACK_NEW batch',
			'TRACK_NEW serials',
			null,
		]);
		const seen = await t.preview(lines, { trackNew: true });
		expect(seen.rows.map((r) => r.tracking)).toEqual([
			null,
			'batch',
			'serial',
			null,
		]);
		// Line by line, as in batches of their own.
		const importId = randomUUID();
		for (const line of lines)
			expect(
				(await t.run([line], { trackNew: true }, importId))[0]!.reason
			).toBeNull();
		expect(
			(await prisma.product.findMany({ orderBy: { name: 'asc' } })).map(
				(p) => [p.name, p.tracking]
			)
		).toEqual([
			['Leim', 'batch'],
			['Säge', 'serial'],
			['Seil', 'none'],
		]);
		expect(await t.stock('Leim')).toEqual(['- 2', 'L1 3']);
		expect(await t.stock('Säge')).toEqual(['S1 1', 'S2 1']);
	});

	it('are also those nothing was ever booked of', async () => {
		const t = await setup();
		const glue = await t.product('Leim');
		const line = { line: 1, name: 'Leim', quantity: '3', batch: 'L1' };
		const see = async () =>
			reasons(await t.preview([line], { trackNew: true }));
		expect(await see()).toEqual([null]);
		await t.book('receive', glue, '1');
		expect(await see()).toEqual(['NOT_TRACKED batch']);
	});
});

describe('the price of a line', () => {
	it('is that of a receipt', async () => {
		const t = await setup();
		const cable = await t.product('Kabel');
		await t.book('receive', cable, '10', { unitPrice: '2' });
		expect(
			await t.run(
				[
					{
						line: 1,
						name: 'Kabel',
						quantity: '30',
						price: '1.234,5678',
					},
				],
				{ numberFormat: 'comma' }
			)
		).toMatchObject([{ outcome: 'added' }]);
		// (10 × 2 + 30 × 1234.5678) / 40
		expect(await t.prices(cable)).toEqual([
			'926.4259',
			'receive 1234.5678',
			'receive 2',
		]);
	});

	it('is per base unit, whatever unit the quantity is in', async () => {
		const t = await setup();
		const cable = await t.product('Kabel', 'none', {
			units: { create: [{ name: 'Karton', factor: 12 }] },
		});
		await t.run([
			{
				line: 1,
				name: 'Kabel',
				quantity: '2',
				unit: 'Karton',
				price: '0.5',
			},
		]);
		expect(await t.stock('Kabel')).toEqual(['- 24']);
		expect(await t.prices(cable)).toEqual(['0.5', 'receive 0.5']);
	});

	it('of a count starts a price where there is none, and changes none', async () => {
		const t = await filled();
		const line = {
			line: 1,
			name: 'Kleber',
			quantity: '5',
			batch: 'L1',
			price: '3.5',
			mode: 'set',
		};
		const second = { ...line, line: 2, batch: 'L2', price: '9' };
		expect((await t.preview([line, second])).rows).toMatchObject([
			{ startsPrice: true, kept: [] },
			{ startsPrice: false, kept: ['price'] },
		]);
		const importId = randomUUID();
		await t.run([line, second], {}, importId);
		await t.run([line, second], {}, importId);
		expect(await t.prices(t.glue)).toEqual(['3.5', 'start 3.5']);
		// The same price again is nothing to say.
		expect((await t.preview([line])).rows[0]!.kept).toEqual([]);
		// Nothing there: nothing to price.
		await t.run([
			{
				line: 1,
				name: 'Bohrer',
				quantity: '0',
				serials: 'A1',
				price: '1',
				mode: 'set',
			},
		]);
		expect(await t.prices(t.drill)).toEqual([null]);
		// Nor in all: less than nothing elsewhere.
		const cable = await t.product('Kabel');
		await t.book('consume', cable, '10', {
			locationId: await t.place('Keller'),
		});
		await t.run([
			{ line: 1, name: 'Kabel', quantity: '5', price: '1', mode: 'set' },
		]);
		expect(await t.prices(cable)).toEqual([null]);
	});

	it('stays unread without the module, and that is said', async () => {
		const t = await setup({ modules: ['batches'] });
		await t.product('Kabel');
		const line = { line: 1, name: 'Kabel', quantity: '3', price: '5' };
		expect((await t.preview([line])).pricesIgnored).toBe('MODULE');
		expect(await t.run([line])).toMatchObject([{ outcome: 'added' }]);
		expect((await t.preview([{ ...line, price: '' }])).pricesIgnored).toBe(
			null
		);
		expect(await prisma.priceChange.count()).toBe(0);
	});
});

it('answers a repeated line from memory and refuses it with other numbers', async () => {
	const t = await filled();
	const importId = randomUUID();
	const lines = [
		{ line: 1, name: 'Bohrer', quantity: '2', serials: 'N1,N2' },
		{ line: 2, name: 'Kleber', quantity: '2', batch: 'L1', price: '4' },
	];
	const first = await t.run(lines, {}, importId);
	expect(first).toMatchObject([{ booked: '2' }, { booked: '2' }]);
	expect(await t.run(lines, {}, importId)).toEqual(first);
	expect(
		await t.run([{ ...lines[1]!, batch: 'L2' }], {}, importId)
	).toMatchObject([{ reason: 'LINE_USED' }]);
	expect(await t.stock('Kleber')).toEqual(['L1 6', 'L2 6']);
	expect(await t.prices(t.glue)).toEqual(['4', 'receive 4']);
});

it('takes back our own file of the stock, with its prices, to an empty catalog too', async () => {
	const t = await filled();
	await t.book('receive', t.glue, '3');
	await t.book('adjust', t.glue, '2', {
		lotCode: undefined,
		lotId: (await prisma.lot.findFirstOrThrow({ where: { code: 'L2' } }))
			.id,
	});
	await t.run([
		{
			line: 1,
			name: 'Kleber',
			quantity: '1',
			batch: 'L1',
			openedOn: '2026-01-31',
			expiresOn: '2026-02-28',
			price: '4.1234',
		},
	]);
	const [head, ...cells] = await t.file('stock');
	expect(head!.at(-1)).toBe('Average net price in EUR');
	const at = (title: string) => head!.indexOf(title);
	const lines = cells.map((c, line) => ({
		line,
		name: c[at('Product')],
		location: c[at('Location')],
		quantity: c[at('Quantity')],
		unit: c[at('Unit')],
		expiresOn: c[at('Best before')],
		openedOn: c[at('Opened on')],
		batch: c[at('Batch')],
		serials: c[at('Serial number')],
		price: c.at(-1),
		mode: 'set',
	}));
	const seen = await t.preview(lines);
	expect(reasons(seen)).toEqual(lines.map(() => null));
	expect(seen.leftover).toEqual([]);
	for (const r of seen.rows) {
		expect(r.stockAfter).toBe(r.stockNow);
		expect(r.kept).toEqual([]);
	}
	const all = [await t.stock('Kleber'), await t.stock('Bohrer')];
	expect(all[0]).toEqual(['- 3', 'L1 1 opened 2026-01-31', 'L1 4', 'L2 2']);

	await prisma.priceChange.deleteMany();
	await prisma.movement.deleteMany();
	await prisma.stockItem.deleteMany();
	await prisma.product.deleteMany();
	const options = { trackNew: true };
	expect(reasons(await t.preview(lines, options))).toEqual(
		lines.map(() => null)
	);
	for (const r of await t.run(lines, options)) expect(r.reason).toBeNull();
	expect([await t.stock('Kleber'), await t.stock('Bohrer')]).toEqual(all);
	const again = (await t.file('stock')).slice(1);
	// Counted, so there is nothing to review.
	for (const c of [...cells, ...again]) c[at('Needs review')] = '';
	expect(again.map((c) => c.join()).sort()).toEqual(
		cells.map((c) => c.join()).sort()
	);
});

it('the file of the stock has prices only for those who see values', async () => {
	const t = await filled({ org: true });
	await t.book('receive', t.glue, '1', {
		lotCode: 'L1',
		unitPrice: '7.1234',
	});
	const head = async (auth: Auth) => (await t.file('stock', auth))[0]!.join();
	const member = await t.member('member');
	expect(await head(t.owner)).toContain('price');
	expect(await head(member)).not.toContain('price');
	expect(JSON.stringify(await t.file('stock', member))).not.toContain('7.12');
	await prisma.space.update({
		where: { id: t.spaceId },
		data: { modules: ['batches', 'serials'] },
	});
	expect(await head(t.owner)).not.toContain('price');
});

/// Rows of the stock as a booking, a merge or an older version may leave them.
async function rows(
	t: Awaited<ReturnType<typeof setup>>,
	productId: string,
	all: {
		code?: string;
		kind?: 'batch' | 'serial';
		lotDate?: string | null;
		quantity: number;
		expiresOn?: string | null;
		openedOn?: string | null;
		locationId?: string;
	}[],
	/// The file is in the order of the ids.
	id: () => string = randomUUID
) {
	const date = (d?: string | null) => (d ? new Date(d) : null);
	for (const r of all) {
		const key = { productId, code: r.code ?? '' };
		const lot = r.code
			? await prisma.lot.upsert({
					where: { productId_code: key },
					create: {
						...key,
						kind: r.kind ?? 'batch',
						expiresOn: date(r.lotDate),
					},
					update: {},
				})
			: null;
		await prisma.stockItem.create({
			data: {
				id: id(),
				spaceId: t.spaceId,
				productId,
				locationId: r.locationId ?? t.shelf,
				lotId: lot?.id,
				quantity: r.quantity,
				expiresOn: date(r.expiresOn),
				openedOn: date(r.openedOn),
			},
		});
	}
}
/// The stock by what the file tells apart: product, place, number, opening day
/// and shown date.
async function groups(spaceId: string) {
	const sums = new Map<string, number>();
	const text = (d: Date | null | undefined) =>
		d?.toISOString().slice(0, 10) ?? '';
	for (const s of await prisma.stockItem.findMany({
		where: { spaceId },
		include: { lot: true, product: true, location: true },
	})) {
		const key = [
			s.product.name,
			s.location.name,
			s.lot?.code ?? '-',
			`opened ${text(s.openedOn)}`,
			`until ${text(s.expiresOn ?? s.lot?.expiresOn)}`,
		].join(' ');
		sums.set(key, (sums.get(key) ?? 0) + s.quantity.toNumber());
	}
	return Object.fromEntries([...sums].filter(([, n]) => n).sort());
}
/// The lines of the file as the web sends them: what names less comes later.
async function exported(
	t: Awaited<ReturnType<typeof setup>>,
	locale: 'de' | 'en' = 'en'
) {
	const res = await app.inject({
		url: `/api/v1/spaces/${t.spaceId}/export/stock.csv?locale=${locale}`,
		headers: { authorization: `Bearer ${t.owner.token}` },
	});
	const [head = [], ...cells] = res.body
		.replace(/^\uFEFF/, '')
		.trim()
		.split('\r\n')
		.map((l) => l.split(locale === 'de' ? ';' : ','));
	const FIELDS: Record<string, string[]> = {
		name: ['Product', 'Produkt'],
		location: ['Location', 'Lagerort'],
		quantity: ['Quantity', 'Menge'],
		unit: ['Unit', 'Einheit'],
		expiresOn: ['Best before', 'Mindestens haltbar bis'],
		openedOn: ['Opened on', 'Geöffnet am'],
		batch: ['Batch', 'Charge'],
		serials: ['Serial number', 'Seriennummer'],
	};
	const vague = (r: Row) =>
		!r.batch && !r.serials ? 2 : r.expiresOn ? 0 : 1;
	return cells
		.map((c, i): Row => ({
			line: i + 2,
			mode: 'set',
			...Object.fromEntries(
				Object.entries(FIELDS).flatMap(([field, titles]) => {
					const at = head.findIndex((h) => titles.includes(h));
					return at < 0 ? [] : [[field, c.at(at)]];
				})
			),
		}))
		.sort((a, b) => vague(a) - vague(b));
}
/// Imports them in requests as the web does; what was announced is booked.
async function unchanged(
	t: Awaited<ReturnType<typeof setup>>,
	locale: 'de' | 'en' = 'en'
) {
	const before = await groups(t.spaceId);
	const lines = await exported(t, locale);
	const options = { numberFormat: locale === 'de' ? 'comma' : 'point' };
	const seen = await t.preview(lines, options);
	expect(reasons(seen)).toEqual(lines.map(() => null));
	expect(seen.leftover).toEqual([]);
	// The web asks without a mode and follows the choices by itself.
	const asked = await t.preview(
		lines.map((l) => ({ ...l, mode: null })),
		options
	);
	expect(asked.rows.filter((r) => r.setReason)).toEqual([]);
	expect(asked.needs.filter((n) => n.named.some((by) => !by.length))).toEqual(
		[]
	);
	const keys = asked.rows.flatMap((r) =>
		r.stockKey && r.devicesHere == null ? r.stockKey : []
	);
	expect(new Set(keys).size).toBe(keys.length);
	const importId = randomUUID();
	const done: Done[] = [];
	for (let i = 0; i < lines.length; i += 50)
		done.push(...(await t.run(lines.slice(i, i + 50), options, importId)));
	for (const [i, d] of done.entries()) {
		const row = seen.rows[i]!;
		expect([d.reason, row.stockAfter]).toEqual([null, row.stockNow]);
		expect(Number(d.booked)).toBe(0);
	}
	expect(await groups(t.spaceId)).toEqual(before);
}

describe('our own file changes nothing', () => {
	const cases: Record<string, Parameters<typeof rows>[2]> = {
		'a batch that got its date later': [
			{ code: 'L1', lotDate: '2099-03-01', quantity: 5 },
			{ code: 'L1', expiresOn: '2099-03-01', quantity: 3 },
		],
		'packs opened the same day with different dates': [
			{
				code: 'L1',
				lotDate: '2099-03-01',
				quantity: 1,
				openedOn: '2026-01-31',
				expiresOn: '2026-02-05',
			},
			{
				code: 'L1',
				quantity: 1,
				openedOn: '2026-01-31',
				expiresOn: '2026-02-09',
			},
		],
		'a pack that is used up beside one that is not': [
			{
				code: 'L1',
				quantity: 0,
				openedOn: '2026-01-31',
				expiresOn: '2026-02-05',
			},
			{
				code: 'L1',
				quantity: 1,
				openedOn: '2026-01-31',
				expiresOn: '2026-02-09',
			},
			{ code: 'L1', quantity: 2, openedOn: '2026-01-31' },
		],
		'goods without a batch beside batches': [
			{ quantity: 3 },
			{ quantity: 2, expiresOn: '2099-01-01' },
			{ code: 'L1', quantity: 4 },
			{ code: 'L2', quantity: 6 },
		],
	};
	for (const [name, all] of Object.entries(cases))
		it.each(['de', 'en'] as const)(`${name} (%s)`, async (locale) => {
			const t = await setup();
			await rows(t, await t.product('Leim', 'batch'), all);
			await unchanged(t, locale);
		});

	it('also when the product is not tracked any more', async () => {
		const t = await filled();
		await t.book('receive', t.glue, '3');
		await prisma.product.updateMany({ data: { tracking: 'none' } });
		await unchanged(t);
		// 10 without a batch would come on top of the two.
		const line = { line: 1, name: 'Kleber', quantity: '10', mode: 'set' };
		for (const more of [{}, { batch: '', serials: '' }])
			expect(await t.run([{ ...line, ...more }])).toMatchObject([
				{ reason: 'LOT_NEEDED' },
			]);
		// Counted, but no new ones.
		const batch = (batch: string, mode = 'set') =>
			t.run([{ ...line, quantity: '1', batch, mode }]);
		expect(await batch('L1')).toMatchObject([{ booked: '-3' }]);
		for (const done of [await batch('L9'), await batch('L1', 'add')])
			expect(done).toMatchObject([{ reason: 'NOT_TRACKED' }]);
	});

	it('for any stock', async () => {
		for (let seed = 1; seed <= SEEDS; seed++) {
			await resetDb();
			const random = randomOf(seed);
			const pick = <T>(all: T[]) =>
				all[Math.floor(random() * all.length)]!;
			const t = await setup();
			const places = [t.shelf, await t.place('Keller')];
			const dates = [null, '2099-01-01', '2099-02-02', '2099-03-03'];
			const days = [null, null, '2026-01-01', '2026-01-02'];
			for (const kind of ['batch', 'batch', 'serial', 'none'] as const) {
				const product = await t.product(
					`${kind} ${randomUUID()}`,
					kind
				);
				const codes = Array.from({ length: 5 }, (_, i) => `N${i}`);
				const lotDates = new Map(codes.map((c) => [c, pick(dates)]));
				const seen = new Set<string>();
				const all: Parameters<typeof rows>[2] = [];
				for (let i = 0; i < 25; i++) {
					const code =
						kind === 'none' || random() < 0.2
							? undefined
							: kind === 'serial'
								? `S${i}`
								: pick(codes);
					const row = {
						code,
						kind: kind === 'serial' ? kind : ('batch' as const),
						lotDate: code && lotDates.get(code),
						expiresOn: pick(dates),
						openedOn: pick(days),
						locationId: pick(places),
					};
					const key = JSON.stringify(row);
					if (seen.has(key)) continue;
					seen.add(key);
					all.push({
						...row,
						quantity:
							code && kind === 'serial'
								? 1
								: // Devices are whole, also without a number.
									pick([
										0,
										1,
										kind === 'serial' ? 2 : 2.5,
										7,
									]),
					});
				}
				await rows(t, product, all, () => `${random()}`.slice(0, 36));
				if (random() < 0.3)
					await prisma.product.update({
						where: { id: product },
						data: { tracking: 'none' },
					});
			}
			try {
				await unchanged(t, pick(['de', 'en']));
			} catch (e) {
				throw new Error(`seed ${seed}`, { cause: e });
			}
		}
	}, 600_000);
});
/// What the web does with a file, from its own code.
type Web = {
	inOrder: (rows: Row[]) => Row[];
	nextBatch: (rows: Row[], from: number) => Row[];
	refusedOf: (shown: Shown[]) => Map<number, Shown>;
	review: (
		seen: Seen[],
		rows: ReadonlyMap<number, Row>,
		modes: ReadonlyMap<number, string>,
		leftover: Preview['leftover'],
		stays: ReadonlySet<number>,
		needs: Preview['needs'],
		refused: ReadonlyMap<number, Shown>
	) => Shown[];
};
type Shown = Seen & {
	row: Row;
	mode: string;
	now: number | null;
	after: number | null;
	leftover?: { serials: string[]; out: boolean };
};
const webImports = () => vi.importActual<Web>('../../web/src/lib/imports.ts');

/// Imports a file as the web does: what the overview shows is what is booked.
async function asShown(
	t: Awaited<ReturnType<typeof setup>>,
	file: Row[],
	modes: Map<number, string>,
	/// Whether the other devices of a place stay.
	keep = false,
	size = 50
) {
	const { inOrder, nextBatch, refusedOf, review } = await webImports();
	const sent = inOrder(file);
	const look = async (refused: ReadonlyMap<number, Shown> = new Map()) => {
		const seen = await t.preview(
			sent.map((r) => ({
				...r,
				mode:
					refused.has(r.line) || modes.get(r.line) === 'skip'
						? 'skip'
						: null,
			}))
		);
		return review(
			seen.rows,
			new Map(sent.map((r) => [r.line, r])),
			modes,
			seen.leftover,
			new Set(keep ? sent.map((r) => r.line) : []),
			seen.needs,
			refused
		);
	};
	let shown = await look();
	// "Start" asks again until the overview stays as it is.
	const text = () => JSON.stringify(shown.map((r) => [r.reason, r.after]));
	for (let before = '', n = 0; before !== text(); n++) {
		expect(n).toBeLessThan(5);
		before = text();
		shown = await look(refusedOf(shown));
	}
	const taken = shown.filter(
		(r) => r.action !== 'error' && r.mode !== 'skip'
	);
	const rows = taken.map(({ row, mode, leftover }) => ({
		...row,
		mode,
		...(leftover?.out && { removes: leftover.serials }),
	}));
	const importId = randomUUID();
	const done: Done[] = [];
	while (done.length < rows.length)
		done.push(
			...(await t.run(
				nextBatch(rows, done.length).slice(0, size),
				{},
				importId
			))
		);
	expect(done.map((d) => [d.line, d.reason, Number(d.booked ?? 0)])).toEqual(
		taken.map((r) => [
			r.line,
			null,
			Math.round(((r.after ?? 0) - (r.now ?? 0)) * 1000) / 1000,
		])
	);
	return shown;
}

describe('a file with changes books what the overview shows', () => {
	const LATE = '2099-02-02';
	const line = (line: number, quantity: string, more: object) => ({
		line,
		name: 'Kleber',
		batch: 'L1',
		quantity,
		openedOn: '',
		expiresOn: '',
		...more,
	});
	/// A batch without a date, and packs of it with one of their own.
	async function partly(openedOn: string | null) {
		const t = await setup();
		await rows(t, await t.product('Kleber', 'batch'), [
			{ code: 'L1', quantity: 1, openedOn },
			{ code: 'L1', quantity: 3, openedOn, expiresOn: LATE },
		]);
		return t;
	}
	it.each([
		['opened', '2026-01-31'],
		['unopened', null],
	])('a receipt with the date of %s packs', async (_, day) => {
		const openedOn = day ?? '';
		const file = [
			line(1, '1', { expiresOn: LATE }),
			...(day ? [line(2, '3', { openedOn, expiresOn: LATE })] : []),
			line(3, '1', { openedOn }),
		];
		for (const size of [50, 1]) {
			await resetDb();
			const t = await partly(day);
			await asShown(
				t,
				file,
				new Map(
					file.map((r) => [r.line, r.line === 1 ? 'add' : 'set'])
				),
				false,
				size
			);
			expect(
				(await t.stock('Kleber')).reduce(
					(sum, s) => sum + Number(s.split(' ')[1]),
					0
				)
			).toBe(5);
		}
		// Also in an order the web does not send.
		for (const order of [
			[1, 0],
			[file.length - 1, 0, 1],
		]) {
			await resetDb();
			const t = await partly(day);
			const before = await groups(t.spaceId);
			const importId = randomUUID();
			let booked = 0;
			for (const i of order) {
				const [done] = await t.run(
					[{ ...file[i]!, mode: i ? 'set' : 'add' }],
					{},
					importId
				);
				booked += Number(done!.booked ?? 0);
				if (i) expect(Number(done!.booked ?? 0)).toBe(0);
			}
			const sum = (all: Record<string, number>) =>
				Object.values(all).reduce((a, b) => a + b, 0);
			expect(booked).toBe(1);
			expect(sum(await groups(t.spaceId))).toBe(sum(before) + 1);
		}
	});

	it('a date of some packs stays theirs when a request before took them out', async () => {
		const file = [
			line(1, '0', { expiresOn: LATE }),
			line(2, '1', { expiresOn: LATE }),
			line(3, '1', {}),
		];
		const modes = new Map([
			[1, 'set'],
			[2, 'add'],
			[3, 'set'],
		]);
		for (const size of [50, 1]) {
			await resetDb();
			const t = await partly(null);
			await asShown(t, file, modes, false, size);
			expect((await t.stock('Kleber')).sort()).toEqual(['L1 1', 'L1 1']);
		}
	});

	it('a receipt with another date than the batch is an error of the overview', async () => {
		const t = await setup();
		await rows(t, await t.product('Kleber', 'batch'), [
			{
				code: 'L1',
				lotDate: '2099-01-01',
				quantity: 1,
				expiresOn: LATE,
			},
		]);
		const row = line(1, '1', { expiresOn: LATE });
		expect((await t.preview([{ ...row, mode: null }])).rows).toMatchObject([
			{ reason: null, addReason: 'LOT_DATE', setReason: null },
		]);
		expect(reasons(await t.preview([{ ...row, mode: 'add' }]))).toEqual([
			'LOT_DATE expiresOn',
		]);
		await asShown(t, [row], new Map([[1, 'set']]));
	});

	it('a line that is refused does not count for the next one', async () => {
		const t = await filled();
		await prisma.product.updateMany({ data: { tracking: 'none' } });
		const file = [line(1, '1', {}), line(2, '3', {})];
		expect(
			(await t.preview(file.map((r) => ({ ...r, mode: null })))).rows.map(
				(r) => r.stockNow
			)
		).toEqual(['4', '4']);
		const shown = await asShown(t, file, new Map([[2, 'set']]));
		expect(shown).toMatchObject([
			{ reason: 'NOT_TRACKED' },
			{ now: 4, after: 3 },
		]);
	});

	it.each([
		[
			'a receipt with the date of a pack',
			[
				line(1, '1', { openedOn: '2026-01-31', expiresOn: LATE }),
				line(2, '2', { openedOn: '2026-01-31', expiresOn: LATE }),
				line(3, '1', { expiresOn: LATE }),
				line(4, '3', {}),
			],
			'set set add set',
		],
		[
			'a pack with the date of a count',
			[
				line(1, '1', { expiresOn: LATE }),
				line(2, '2', { expiresOn: LATE }),
				line(3, '1', { openedOn: '2026-01-31', expiresOn: LATE }),
				line(4, '3', { openedOn: '2026-01-31' }),
			],
			'set set add set',
		],
	])('without the lines that collide: %s', async (_, file, modes) => {
		const t = await setup();
		await rows(t, await t.product('Kleber', 'batch'), [
			{ code: 'L1', quantity: 3 },
			{ code: 'L1', quantity: 3, openedOn: '2026-01-31' },
		]);
		const shown = await asShown(
			t,
			file,
			new Map(modes.split(' ').map((m, i) => [i + 1, m]))
		);
		expect(
			shown.filter((r) => r.reason === 'SET_TWICE').map((r) => r.line)
		).toEqual([1, 2]);
	});

	it('for any stock and choices', async () => {
		for (let seed = 1; seed <= SEEDS; seed++) {
			await resetDb();
			const random = randomOf(seed);
			const pick = <T>(all: T[]) =>
				all[Math.floor(random() * all.length)]!;
			const id = () => `${random()}`.slice(0, 36);
			const t = await setup();
			const places = [t.shelf, await t.place('Keller')];
			// Half of them with little to choose from, so that lines meet.
			const few = random() < 0.5;
			const dates = few ? [null, LATE] : [null, null, '2099-01-01', LATE];
			const days = [null, '2026-01-01', ...(few ? [] : ['2026-01-02'])];
			for (const [i, kind] of (
				['batch', 'batch', 'serial'] as const
			).entries()) {
				const product = await t.product(`Artikel ${i}`, kind);
				const lotDates = [0, 1, 2].map(() =>
					few ? null : pick(dates)
				);
				const seen = new Set<string>();
				const all: Parameters<typeof rows>[2] = [];
				for (let n = 0; n < 9; n++) {
					const lot = kind === 'serial' ? n : few ? 0 : n % 3;
					const loose = random() < 0.15;
					const row = {
						kind,
						...(!loose && {
							code: `${kind === 'serial' ? 'S' : 'N'}${lot}`,
							lotDate:
								kind === 'serial' ? pick(dates) : lotDates[lot],
						}),
						expiresOn: pick(dates),
						openedOn: pick(days),
						locationId: pick(places),
					};
					const key = JSON.stringify({ ...row, lotDate: null });
					if (seen.has(key)) continue;
					seen.add(key);
					all.push({
						...row,
						quantity:
							kind === 'serial' && !loose ? 1 : pick([1, 2, 5]),
					});
				}
				await rows(t, product, all, id);
				if (random() < 0.15)
					await prisma.product.update({
						where: { id: product },
						data: { tracking: 'none' },
					});
			}
			const change = (r: Row): Row => {
				const number = r.serials ? 'serials' : 'batch';
				switch (pick(['quantity', 'date', 'day', 'number', 'place'])) {
					case 'quantity':
						return {
							...r,
							quantity: r.serials ? '0' : pick(['0', '1', '4']),
						};
					case 'date':
						return { ...r, expiresOn: pick(dates) ?? '' };
					case 'day':
						return { ...r, openedOn: pick(days) ?? '' };
					case 'number':
						return {
							...r,
							[number]: r.serials
								? pick(['', 'S1', 'X1'])
								: pick(['', few ? 'N0' : 'N1', 'X1']),
						};
					default:
						return { ...r, location: pick(['Regal', 'Keller']) };
				}
			};
			let file = (await exported(t)).flatMap((r) => {
				if (random() < 0.15) return [];
				const changed = random() < 0.35 ? change(r) : r;
				return random() < 0.15 ? [changed, change(r)] : [changed];
			});
			for (const column of ['openedOn', 'expiresOn'])
				if (random() < 0.15)
					file = file.map((r) => ({ ...r, [column]: undefined }));
			file = file
				.map((r) => ({ r, at: random() }))
				.sort((a, b) => a.at - b.at)
				.map(({ r }, i) => ({ ...r, line: i + 2 }));
			if (!file.length) continue;
			const modes = new Map(
				file.map((r) => [
					r.line,
					pick(['set', 'set', 'set', 'add', 'skip']),
				])
			);
			/// Product, place and number, without the dates.
			const sums = async () => {
				const all = new Map<string, number>();
				for (const [key, n] of Object.entries(
					await groups(t.spaceId)
				)) {
					const of = key.split(' opened ')[0]!;
					all.set(of, (all.get(of) ?? 0) + n);
				}
				return all;
			};
			const before = await sums();
			const keep = random() < 0.5;
			try {
				const shown = await asShown(
					t,
					file,
					modes,
					keep,
					pick([1, 2, 50])
				);
				const after = await sums();
				const named = new Set(
					shown
						.filter(
							(r) => r.action !== 'error' && r.mode !== 'skip'
						)
						.flatMap((r) =>
							[
								...(r.row.serials || r.row.batch || '-').split(
									','
								),
								...(r.leftover?.out ? r.leftover.serials : []),
							].map(
								(code) =>
									`${r.row.name} ${r.row.location} ${code}`
							)
						)
				);
				for (const key of new Set([...before.keys(), ...after.keys()]))
					if (!named.has(key))
						expect([key, after.get(key)]).toEqual([
							key,
							before.get(key),
						]);
			} catch (e) {
				throw new Error(`seed ${seed}`, { cause: e });
			}
		}
	}, 900_000);
});
/// More of them by hand: IMPORT_SEEDS=200.
const SEEDS = Number(process.env.IMPORT_SEEDS ?? 5);
/// mulberry32
const randomOf = (seed: number) => () => {
	seed = (seed + 0x6d2b79f5) | 0;
	let n = Math.imul(seed ^ (seed >>> 15), 1 | seed);
	n = (n + Math.imul(n ^ (n >>> 7), 61 | n)) ^ n;
	return ((n ^ (n >>> 14)) >>> 0) / 4294967296;
};

describe('lines that mean the same amount', () => {
	const set = { name: 'Kleber', mode: 'set' };
	it.each([
		['one batch', { batch: 'L1' }, { batch: 'l1' }],
		[
			'all of a batch, and a part of it',
			{ batch: 'L1' },
			{ batch: 'L1', openedOn: '' },
		],
		[
			'packs of a day, and those of a date',
			{ batch: 'L1', openedOn: '2026-01-31' },
			{ batch: 'L1', openedOn: '2026-01-31', expiresOn: '2026-02-28' },
		],
	])('are all marked: %s', async (_, a, b) => {
		const t = await filled();
		const lines = [
			{ ...set, line: 1, quantity: '3', ...a },
			{ ...set, line: 2, quantity: '1', ...b },
			{ ...set, line: 3, quantity: '6', batch: 'L2' },
		];
		for (const all of [lines, [...lines].reverse()])
			expect(
				(await t.preview(all)).rows
					.filter((r) => r.reason === 'SET_TWICE')
					.map((r) => r.line)
					.sort()
			).toEqual([1, 2]);
	});

	it('a device in two lines is no count in either', async () => {
		const t = await filled();
		for (const quantities of [
			['1', '0'],
			['0', '1'],
		]) {
			const lines = quantities.map((quantity, line) => ({
				line,
				name: 'Bohrer',
				quantity,
				serials: 'A1',
				mode: 'set',
			}));
			expect(reasons(await t.preview(lines))).toEqual([
				'SERIAL_TWICE serials',
				'SERIAL_TWICE serials',
			]);
		}
	});
});

describe('goods without a number, set beside batches', () => {
	const line = (line: number, batch: string, quantity: string) => ({
		line,
		name: 'Kleber',
		quantity,
		batch,
		mode: 'set',
	});
	it('need every batch there in the file, in any order', async () => {
		const t = await filled();
		const [one, two, rest] = [
			line(1, 'L1', '4'),
			line(2, 'L2', '6'),
			line(3, '', '6'),
		];
		for (const lines of [
			[one, rest],
			[rest, one],
		]) {
			const seen = await t.preview(lines);
			expect(seen.rows.find((r) => r.line === 3)).toMatchObject({
				action: 'error',
				reason: 'LOT_NEEDED',
			});
			const done = await t.run(lines);
			expect(done.find((r) => r.line === 3)).toMatchObject({
				reason: 'LOT_NEEDED',
			});
			expect(await t.stock('Kleber')).toEqual(['L1 4', 'L2 6']);
		}
		expect(reasons(await t.preview([rest, one, two]))).toEqual([
			null,
			null,
			null,
		]);
		// The batches first, over several requests; again gives the same.
		const importId = randomUUID();
		for (let i = 0; i < 2; i++)
			for (const l of [one, two, rest])
				expect(await t.run([l], {}, importId)).toMatchObject([
					{ outcome: 'set', booked: l === rest ? '6' : '0' },
				]);
		expect(await t.stock('Kleber')).toEqual(['- 6', 'L1 4', 'L2 6']);
	});

	it('of 0 say only that none is there', async () => {
		const t = await filled();
		await t.book('receive', t.glue, '3');
		expect(await t.run([line(1, '', '5')])).toMatchObject([
			{ reason: 'LOT_NEEDED' },
		]);
		expect(await t.run([line(1, '', '0')])).toMatchObject([
			{ outcome: 'set', booked: '-3' },
		]);
	});

	it('a new pack with another date does not come on top of one of that day', async () => {
		const t = await setup();
		await rows(t, await t.product('Kleber', 'batch'), [
			{
				code: 'L1',
				quantity: 1,
				openedOn: '2026-01-31',
				expiresOn: '2026-02-05',
			},
		]);
		const pack = (n: number, expiresOn: string) => ({
			...line(n, 'L1', '1'),
			openedOn: '2026-01-31',
			expiresOn,
		});
		for (const date of ['2026-02-09', '']) {
			expect(reasons(await t.preview([pack(1, date)]))).toEqual([
				'LOT_DATE expiresOn',
			]);
			expect(await t.run([pack(1, date)])).toMatchObject([
				{ reason: 'LOT_DATE' },
			]);
		}
		const both = [pack(1, '2026-02-05'), pack(2, '2026-02-09')];
		expect(await t.run(both)).toMatchObject([
			{ booked: '0' },
			{ booked: '1' },
		]);
	});
});

describe('opened devices', () => {
	async function opened() {
		const t = await filled();
		await prisma.stockItem.updateMany({
			where: { lot: { code: 'A1' } },
			data: {
				openedOn: new Date('2026-01-31'),
				expiresOn: new Date('2026-02-28'),
			},
		});
		return t;
	}
	const set = { name: 'Bohrer', line: 1, mode: 'set' };
	it.each([
		['without the column', {}],
		['with an empty day', { openedOn: '' }],
		['with another day', { openedOn: '2026-02-01' }],
	])('are booked out, %s', async (_, more) => {
		for (const row of [
			{ quantity: '1', serials: 'A2', removes: ['A1'] },
			{ quantity: '0', serials: 'A1' },
		]) {
			await resetDb();
			const t = await opened();
			const line = { ...set, ...row, ...more };
			expect((await t.preview([line])).rows).toMatchObject([
				{ stockNow: '2', stockAfter: '1' },
			]);
			expect(await t.run([line])).toMatchObject([
				{ outcome: 'set', booked: '-1' },
			]);
			expect((await t.stock('Bohrer')).map((s) => s.slice(0, 4))).toEqual(
				['A2 1']
			);
		}
	});
	it('are booked out by a line of another opened one', async () => {
		const t = await opened();
		expect(
			await t.run([
				{
					...set,
					quantity: '1',
					serials: 'A1',
					openedOn: '2026-01-31',
					removes: ['A2'],
				},
			])
		).toMatchObject([{ booked: '-1' }]);
		expect(await t.stock('Bohrer')).toEqual(['A1 1 opened 2026-01-31']);
	});
	it('keep their day unless the file names another', async () => {
		const t = await opened();
		const both = { ...set, quantity: '2', serials: 'A1,A2' };
		for (const more of [
			{},
			{ openedOn: '' },
			{ openedOn: '', expiresOn: '' },
		]) {
			expect(await t.run([{ ...both, ...more }])).toMatchObject([
				{ outcome: 'set', booked: '0' },
			]);
			expect(await t.stock('Bohrer')).toEqual([
				'A1 1 opened 2026-01-31',
				'A2 1',
			]);
		}
		await t.run([{ ...both, openedOn: '2026-02-01' }]);
		expect(await t.stock('Bohrer')).toEqual([
			'A1 1 opened 2026-02-01',
			'A2 1 opened 2026-02-01',
		]);
	});
});

it('the tracking a product gets is in the change log', async () => {
	const t = await setup();
	const id = await t.product('Leim');
	await t.run([{ line: 1, name: 'Leim', quantity: '2', batch: 'L1' }], {
		trackNew: true,
	});
	expect(
		await prisma.auditEvent.findMany({
			where: { targetId: id, action: 'update' },
		})
	).toMatchObject([
		{ before: { tracking: 'none' }, after: { tracking: 'batch' } },
	]);
});

it('devices to book out count for the size of a request', async () => {
	const t = await filled();
	const removes = Array.from({ length: 200 }, (_, i) => `X${i}`);
	const input = (n: number) => ({
		importId: randomUUID(),
		spaceId: t.spaceId,
		rows: Array.from({ length: n }, (_, line) => ({
			line,
			name: 'Bohrer',
			quantity: '1',
			serials: `Y${line}`,
			removes,
			mode: 'skip',
		})),
	});
	expect((await gql(t.owner, IMPORT, { input: input(4) })).errors).toBe(
		undefined
	);
	expect(
		(await gql(t.owner, IMPORT, { input: input(5) })).errors
	).toHaveLength(1);
});
