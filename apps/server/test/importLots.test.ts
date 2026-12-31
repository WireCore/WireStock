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
type Row = { line: number } & Record<string, unknown>;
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
		rows { line action reason field quantity stockNow stockAfter stockKey otherStock kept
			batch tracking devicesHere addReason setReason price startsPrice }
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
			null,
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
			{ line: 2, name: 'Kleber', quantity: '2', batch: '', mode: 'set' },
		];
		expect((await t.preview(lines)).rows).toMatchObject([
			{ otherStock: '3', stockAfter: '5' },
			{ stockNow: '3', stockAfter: '2', otherStock: '10' },
		]);
		await t.run(lines);
		expect(await t.stock('Kleber')).toEqual(['- 2', 'L1 5', 'L2 6']);
	});

	it('refuses an empty batch where nothing lies without one, unless the file named the batches', async () => {
		const t = await filled();
		const loose = {
			line: 9,
			name: 'Kleber',
			quantity: '3',
			batch: '',
			mode: 'set',
		};
		expect(
			(await t.preview([{ ...loose, mode: null }])).rows
		).toMatchObject([
			{ reason: null, setReason: 'LOT_NEEDED', addReason: null },
		]);
		expect(await t.run([loose])).toMatchObject([{ reason: 'LOT_NEEDED' }]);
		const importId = randomUUID();
		const named = {
			line: 1,
			name: 'Kleber',
			quantity: '4',
			batch: 'L1',
			mode: 'set',
		};
		expect(reasons(await t.preview([named, loose]))).toEqual([null, null]);
		// Also in a later batch of the same import.
		await t.run([named], {}, importId);
		expect(await t.run([loose], {}, importId)).toMatchObject([
			{ outcome: 'set' },
		]);
		expect(await t.stock('Kleber')).toEqual(['- 3', 'L1 4', 'L2 6']);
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
