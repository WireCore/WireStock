import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import prisma from '../src/database.js';
import { buildServer } from '../src/server.js';
import { MOVEMENT_KINDS } from '../src/services/HistoryService.js';
import { resetDb } from './helpers/db.js';
import { signUpAndSignIn } from './helpers/session.js';
import { uuidv7 } from './helpers/uuid.js';

vi.setConfig({ testTimeout: 30_000 });

const app = buildServer();
beforeEach(resetDb);

type Auth = { token: string; userId: string };
type Res = {
	data?: Record<string, unknown> | null;
	errors?: {
		message: string;
		extensions: { code: string; reason?: string };
	}[];
};
type Filter = Partial<{
	productId: string;
	locationId: string;
	userId: string;
	projectId: string;
	kinds: string[];
	reference: string;
	from: string;
	to: string;
}>;
type Choices = { items: { id: string; name: string }[]; hasMore: boolean };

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
const codeOf = (res: Res) => res.errors?.[0]?.extensions.code;

const HISTORY = `query ($spaceId: ID!, $productId: ID, $locationId: ID, $userId: ID, $projectId: ID,
	$kinds: [MovementKind!], $reference: String, $from: Date, $to: Date, $take: Int, $before: ID) {
	movements(spaceId: $spaceId, productId: $productId, locationId: $locationId, userId: $userId,
		projectId: $projectId, kinds: $kinds, reference: $reference, from: $from, to: $to,
		take: $take, before: $before) { id note } }`;
const choices = (field: string) =>
	`query ($spaceId: ID!, $search: String, $ids: [ID!], $take: Int! = 50, $skip: Int! = 0) {
	${field}(spaceId: $spaceId, search: $search, ids: $ids, take: $take, skip: $skip) { items { id name } hasMore } }`;
const PRODUCTS = choices('movementProducts');
const PROJECTS = choices('movementProjects');
const BOOK = `mutation ($input: BookingInput!) { book(input: $input) { movement { id } } }`;
const ISSUE = `mutation ($input: IssueDeviceInput!) { issueDevice(input: $input) { id } }`;
const RETURN = `mutation ($input: ReturnDeviceInput!) { returnDevice(input: $input) { id } }`;
const PROJECT = `mutation ($spaceId: ID!, $input: CreateProjectInput!) { createProject(spaceId: $spaceId, input: $input) { id } }`;
const ORDER = `mutation ($spaceId: ID!, $input: CreateOrderInput!) {
	createOrder(spaceId: $spaceId, input: $input, place: true) { id number lines { id open } } }`;
const RECEIVE = `mutation ($spaceId: ID!, $id: ID!, $input: ReceiveOrderInput!) {
	receiveOrder(spaceId: $spaceId, id: $id, input: $input) { receipt { id } } }`;

const MODULES = ['projects', 'batches', 'serials', 'assignments', 'orders'];

/// Every booking carries a note that names it: that is what the tests read.
async function setup() {
	const owner = await signUpAndSignIn(app, { email: 'owner@example.com' });
	const catalog = { ownerUserId: owner.userId };
	const space = async (name: string, more: object = {}) => {
		const { id } = await prisma.space.create({
			data: {
				...catalog,
				name,
				mode: 'business',
				modules: MODULES,
				...more,
			},
		});
		const shelf = await prisma.location.create({
			data: { spaceId: id, name: `Regal ${name}`, type: 'shelf' },
		});
		return { id, shelf: shelf.id };
	};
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
	const { id: spaceId, shelf } = await space('Lager');
	const book = async (
		type: string,
		productId: string,
		quantity: string,
		note: string,
		input: object = {}
	) => {
		const movementId = uuidv7();
		await ok(owner, BOOK, {
			input: {
				movementId,
				spaceId,
				locationId: shelf,
				type,
				productId,
				quantity,
				note,
				...input,
			},
		});
		return movementId;
	};
	const project = async (name: string, number?: string, of = spaceId) =>
		(
			await ok<{ id: string }>(owner, PROJECT, {
				spaceId: of,
				input: { id: uuidv7(), name, number },
			})
		).id;
	const lotOf = async (code: string) =>
		(await prisma.lot.findFirstOrThrow({ where: { code } })).id;
	const issue = async (code: string, note: string, input: object = {}) => {
		const id = uuidv7();
		await ok(owner, ISSUE, {
			input: { id, spaceId, lotId: await lotOf(code), note, ...input },
		});
		return id;
	};
	const giveBack = (assignmentId: string, note: string) =>
		ok(owner, RETURN, {
			input: {
				movementId: uuidv7(),
				spaceId,
				assignmentId,
				locationId: shelf,
				note,
			},
		});
	/// What the history finds, newest first, by the notes.
	const found = async (filter: Filter, auth: Auth = owner, of = spaceId) =>
		(
			await ok<{ note: string | null }[]>(auth, HISTORY, {
				spaceId: of,
				...filter,
			})
		).map((m) => m.note);
	const csv = (filter: Filter, auth: Auth = owner, of = spaceId) =>
		app.inject({
			url: `/api/v1/spaces/${of}/export/movements.csv?${new URLSearchParams(
				Object.entries({ locale: 'en', ...filter }).map(([k, v]) => [
					k,
					String(v),
				])
			)}`,
			headers: { authorization: `Bearer ${auth.token}` },
		});
	const rows = async (...args: Parameters<typeof csv>) => {
		const res = await csv(...args);
		expect(res.statusCode).toBe(200);
		return res.body.trim().split('\r\n').slice(1);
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
		catalog,
		space,
		product,
		spaceId,
		shelf,
		book,
		project,
		issue,
		giveBack,
		found,
		csv,
		rows,
		guest,
	};
}

/// One of everything that has a reference.
async function filled() {
	const t = await setup();
	const cable = await t.product('Kabel');
	const glue = await t.product('Kleber', { tracking: 'batch' });
	const drill = await t.product('Bohrer', { tracking: 'serial' });
	const { id: supplierId } = await prisma.supplier.create({
		data: { ...t.catalog, name: 'Nordfisch' },
	});
	await prisma.supplierProduct.create({
		data: { supplierId, productId: cable, preferred: true },
	});
	const site = await t.project('Neubau Süd', 'P-2041');
	await t.book('receive', cable, '100', 'start');
	await t.book('receive', glue, '4', 'glue one', {
		lotCode: 'L26-041',
		expiresOn: '2099-03-01',
	});
	await t.book('receive', glue, '6', 'glue two', {
		lotCode: 'L26-042',
		expiresOn: '2099-06-01',
	});
	await t.book('receive', drill, '2', 'drills', {
		lotCodes: ['HX_881', 'HXA882'],
	});
	await t.book('consume', cable, '30', 'cable to site', { projectId: site });
	await t.book('receive', cable, '5', 'cable back', {
		projectId: site,
		takenFromSpaceId: t.spaceId,
	});
	const lent = await t.issue('HX_881', 'lent', {
		personName: 'Karl Weber',
		projectId: site,
	});
	await t.giveBack(lent, 'came back');
	const order = await ok<{
		id: string;
		number: string;
		lines: { id: string; open: string }[];
	}>(t.owner, ORDER, {
		spaceId: t.spaceId,
		input: {
			id: uuidv7(),
			supplierId,
			lines: [{ productId: cable, quantity: '10' }],
		},
	});
	const receiptId = uuidv7();
	await ok(t.owner, RECEIVE, {
		spaceId: t.spaceId,
		id: order.id,
		input: {
			id: receiptId,
			deliveryNote: 'LS 88213',
			lines: order.lines.map(({ id: lineId, open }) => ({
				lineId,
				open,
				quantity: '10',
				locationId: t.shelf,
			})),
		},
	});
	await prisma.movement.updateMany({
		where: { receiptId },
		data: { note: 'delivered' },
	});
	return { ...t, cable, glue, drill, site, order };
}

describe('the filters of the history', () => {
	it('find by every reference, a part of it and in any case', async () => {
		const t = await filled();
		for (const [reference, notes] of Object.entries({
			[t.order.number]: ['delivered'],
			'88213': ['delivered'],
			nordFISCH: ['delivered'],
			'p-2041': ['came back', 'lent', 'cable back', 'cable to site'],
			' neubau ': ['came back', 'lent', 'cable back', 'cable to site'],
			'karl web': ['came back', 'lent'],
			'l26-042': ['glue two'],
			'L26-04': ['glue two', 'glue one'],
			hxa882: ['drills'],
			hx_881: ['came back', 'lent', 'drills'],
			// These are no wildcards.
			HX_8: ['came back', 'lent', 'drills'],
			'HX%1': [],
			'\\': [],
			'L26-043': [],
			// Neither the note, nor the product, nor who booked.
			glue: [],
			Kabel: [],
			owner: [],
			// Nothing but blanks is no filter.
			'  ': await t.found({}),
		}))
			expect([reference, await t.found({ reference })]).toEqual([
				reference,
				notes,
			]);
	});

	it('find a batch that is not the first one of the booking', async () => {
		const t = await filled();
		await t.book('consume', t.glue, '5', 'over two batches');
		expect(await t.found({ reference: 'L26-042' })).toEqual([
			'over two batches',
			'glue two',
		]);
	});

	it('by project: what went there, what came back and what was lent', async () => {
		const t = await filled();
		expect(await t.found({ projectId: t.site })).toEqual([
			'came back',
			'lent',
			'cable back',
			'cable to site',
		]);
		expect(await t.found({ projectId: randomUUID() })).toEqual([]);
	});

	it('by kinds, where a correction, a count and new numbers are three', async () => {
		const t = await filled();
		await t.book('adjust', t.cable, '50', 'by hand');
		const { id: countSessionId } = await prisma.countSession.create({
			data: {
				id: uuidv7(),
				spaceId: t.spaceId,
				wholeSpace: true,
				startedById: t.owner.userId,
			},
		});
		await t.book('adjust', t.cable, '49', 'counted');
		await prisma.movement.updateMany({
			where: { note: 'counted' },
			data: { countSessionId },
		});
		const saw = await t.product('Säge');
		await t.book('receive', saw, '2', 'saws');
		await prisma.product.update({
			where: { id: saw },
			data: { tracking: 'serial' },
		});
		const row = await prisma.stockItem.findFirstOrThrow({
			where: { productId: saw },
		});
		await t.book('identify', saw, '2', 'numbered', {
			stockItemId: row.id,
			lotCodes: ['S1', 'S2'],
		});
		// Sets a stock that was right already: a correction by nothing.
		await t.book('adjust', t.cable, '49', 'same');
		expect(await t.found({ kinds: ['adjust'] })).toEqual([
			'same',
			'by hand',
		]);
		expect(await t.found({ kinds: ['count'] })).toEqual(['counted']);
		expect(await t.found({ kinds: ['identify'] })).toEqual(['numbered']);
		expect(await t.found({ kinds: ['issue', 'return'] })).toEqual([
			'came back',
			'lent',
		]);
		expect(await t.found({ kinds: [] })).toHaveLength(14);
		// Each booking is of exactly one kind, and the file names it.
		const each = await Promise.all(
			MOVEMENT_KINDS.map((kind) => t.found({ kinds: [kind] }))
		);
		expect(each.flat().sort()).toEqual((await t.found({})).sort());
		expect((await t.rows({ kinds: ['identify'] }))[0]).toContain(
			',Number given,'
		);
		expect((await t.rows({ kinds: ['count'] }))[0]).toContain(
			',Stock count,'
		);
	});

	it('by day of the space, also when the clocks change', async () => {
		const t = await setup();
		const cable = await t.product('Kabel');
		// Berlin: 2026-03-29 has 23 hours, 2026-10-25 has 25.
		for (const at of [
			'2026-03-28T22:59:59Z',
			'2026-03-28T23:00:00Z',
			'2026-03-29T21:59:59Z',
			'2026-03-29T22:00:00Z',
			'2026-10-24T21:59:59Z',
			'2026-10-24T22:00:00Z',
			'2026-10-25T22:59:59Z',
			'2026-10-25T23:00:00Z',
		])
			await prisma.movement.create({
				data: {
					id: uuidv7(),
					spaceId: t.spaceId,
					productId: cable,
					type: 'receive',
					quantity: 1,
					userId: t.owner.userId,
					occurredAt: new Date(at),
					payloadHash: '',
					note: at,
				},
			});
		const day = (from: string, to = from) => t.found({ from, to });
		expect(await day('2026-03-29')).toEqual([
			'2026-03-29T21:59:59Z',
			'2026-03-28T23:00:00Z',
		]);
		expect(await day('2026-10-25')).toEqual([
			'2026-10-25T22:59:59Z',
			'2026-10-24T22:00:00Z',
		]);
		expect(await t.found({ to: '2026-03-28' })).toEqual([
			'2026-03-28T22:59:59Z',
		]);
		expect(await t.found({ from: '2026-10-26' })).toEqual([
			'2026-10-25T23:00:00Z',
		]);
		expect(await day('2026-10-26', '2026-10-25')).toEqual([]);
		await prisma.space.update({
			where: { id: t.spaceId },
			data: { timezone: 'UTC' },
		});
		expect(await day('2026-03-28')).toEqual([
			'2026-03-28T23:00:00Z',
			'2026-03-28T22:59:59Z',
		]);
	});

	it('hold together, page by page', async () => {
		const t = await filled();
		expect(
			await t.found({
				reference: 'neubau',
				productId: t.cable,
				locationId: t.shelf,
				userId: t.owner.userId,
				kinds: ['receive'],
				projectId: t.site,
			})
		).toEqual(['cable back']);
		const page = (before?: string) =>
			ok<{ id: string; note: string }[]>(t.owner, HISTORY, {
				spaceId: t.spaceId,
				reference: 'neubau',
				take: 3,
				before,
			});
		const first = await page();
		const second = await page(first.at(-1)!.id);
		expect([...first, ...second].map((m) => m.note)).toEqual(
			await t.found({ reference: 'neubau' })
		);
	});

	it('refuse a text longer than anything it could be in', async () => {
		const t = await setup();
		const args = { spaceId: t.spaceId, reference: 'x'.repeat(256) };
		expect(codeOf(await gql(t.owner, HISTORY, args))).toBe('VALIDATION');
		expect((await t.csv({ reference: args.reference })).statusCode).toBe(
			400
		);
	});
});

describe('the file of the history', () => {
	it('has what the filters show, however much that is', async () => {
		const t = await filled();
		for (const filter of [
			{},
			{ reference: 'neubau' },
			{ reference: 'L26-04', kinds: ['receive', 'consume'] },
			{ projectId: t.site, kinds: ['issue'] },
			{ productId: t.glue },
			{ userId: randomUUID() },
			{ from: '2000-01-01', to: '2000-01-02' },
		]) {
			const notes = await t.found(filter);
			const lines = await t.rows(filter);
			expect(lines).toHaveLength(notes.length);
			// Oldest first.
			lines.forEach((line, i) =>
				expect(line).toContain(notes.at(-1 - i))
			);
		}
		await prisma.movement.createMany({
			data: Array.from({ length: 1201 }, (_, i) => ({
				id: uuidv7(),
				spaceId: t.spaceId,
				productId: t.cable,
				type: 'consume' as const,
				quantity: -1,
				userId: t.owner.userId,
				occurredAt: new Date(),
				payloadHash: '',
				note: `many ${i}`,
				projectId: t.site,
			})),
		});
		const lines = await t.rows({ projectId: t.site, kinds: ['consume'] });
		expect(lines).toHaveLength(1202);
		expect(new Set(lines).size).toBe(1202);
	});

	it('takes no filter it does not know', async () => {
		const t = await setup();
		for (const filter of [
			{ kinds: ['receive', 'nonsense'] },
			{ kinds: [] },
			{ from: 'yesterday' },
			{ to: '2026-02-30' },
		])
			expect((await t.csv(filter)).statusCode).toBe(400);
	});
});

describe('who may filter the history', () => {
	it('whoever sees the space, nobody else', async () => {
		const t = await filled();
		const args = { spaceId: t.spaceId };
		for (const role of ['viewer', 'member', 'manager'] as const) {
			const user = await t.guest(role);
			expect(await t.found({ reference: '88213' }, user)).toEqual([
				'delivered',
			]);
			expect(await t.rows({ reference: '88213' }, user)).toHaveLength(1);
			for (const query of [PRODUCTS, PROJECTS])
				expect(
					(await ok<Choices>(user, query, args)).items
				).not.toEqual([]);
		}
		const stranger = await t.guest();
		for (const query of [HISTORY, PRODUCTS, PROJECTS])
			expect(codeOf(await gql(stranger, query, args))).toBe('NOT_FOUND');
		expect((await t.csv({}, stranger)).statusCode).toBe(404);
	});

	it('finds nothing by what happened in another space', async () => {
		const t = await filled();
		const other = await t.space('Werkstatt');
		const elsewhere = await t.project('Umbau', 'P-7', other.id);
		await t.book('receive', t.glue, '1', 'other glue', {
			spaceId: other.id,
			locationId: other.shelf,
			lotCode: 'GEHEIM-1',
		});
		await t.book('receive', t.cable, '9', 'other cable', {
			spaceId: other.id,
			locationId: other.shelf,
		});
		await t.book('consume', t.cable, '1', 'other site', {
			spaceId: other.id,
			locationId: other.shelf,
			projectId: elsewhere,
		});
		for (const filter of [
			{ reference: 'GEHEIM' },
			{ reference: 'Umbau' },
			{ projectId: elsewhere },
			{ locationId: other.shelf },
		]) {
			expect(await t.found(filter)).toEqual([]);
			expect(await t.rows(filter)).toEqual([]);
		}
		// Neither the choices nor the names of chosen ones tell of it.
		const args = { spaceId: t.spaceId };
		const names = async (query: string, more: object) =>
			(await ok<Choices>(t.owner, query, { ...args, ...more })).items.map(
				(i) => i.name
			);
		expect(await names(PROJECTS, {})).toEqual(['Neubau Süd, P-2041']);
		expect(await names(PROJECTS, { ids: [elsewhere] })).toEqual([]);
		const pump = await t.product('Pumpe');
		await t.book('receive', pump, '1', 'pump', {
			spaceId: other.id,
			locationId: other.shelf,
		});
		expect(await names(PRODUCTS, { ids: [pump] })).toEqual([]);
		expect(await names(PRODUCTS, { search: 'pumpe' })).toEqual([]);
	});

	it('does not find a deleted account by its name once the device is back', async () => {
		const t = await setup();
		const drill = await t.product('Bohrer', { tracking: 'serial' });
		const mia = await t.guest('member');
		await t.book('receive', drill, '2', 'drills', {
			lotCodes: ['A1', 'A2'],
		});
		const [back, out] = [
			await t.issue('A1', 'was lent', { userId: mia.userId }),
			await t.issue('A2', 'is lent', { userId: mia.userId }),
		];
		await t.giveBack(back, 'came back');
		const { personName } = await prisma.assignment.findUniqueOrThrow({
			where: { id: out },
		});
		expect(await t.found({ reference: personName })).toEqual([
			'came back',
			'is lent',
			'was lent',
		]);
		await prisma.user.delete({ where: { id: mia.userId } });
		await prisma.assignment.updateMany({ data: { personName } });
		expect(await t.found({ reference: personName })).toEqual(['is lent']);
	});

	it('still finds what was booked while a module was on', async () => {
		const t = await filled();
		await prisma.space.update({
			where: { id: t.spaceId },
			data: { modules: [] },
		});
		expect(await t.found({ reference: 'L26-042' })).toEqual(['glue two']);
		expect(await t.found({ projectId: t.site })).toHaveLength(4);
		expect(
			(await ok<Choices>(t.owner, PROJECTS, { spaceId: t.spaceId })).items
		).toEqual([{ id: t.site, name: 'Neubau Süd, P-2041' }]);
	});
});

describe('the choices of the filters', () => {
	it('page through, search and name what is chosen, also what is gone', async () => {
		const t = await setup();
		const ids = [];
		for (const name of ['C', 'A', 'B']) {
			ids.push(await t.product(name));
			await t.book('receive', ids.at(-1)!, '1', name);
		}
		await t.product('never booked');
		await prisma.product.update({
			where: { id: ids[1] },
			data: { deletedAt: new Date() },
		});
		const names = async (more: object) => {
			const { items, hasMore } = await ok<Choices>(t.owner, PRODUCTS, {
				spaceId: t.spaceId,
				...more,
			});
			return [items.map((i) => i.name).join(''), hasMore];
		};
		expect(await names({})).toEqual(['ABC', false]);
		expect(await names({ take: 2 })).toEqual(['AB', true]);
		expect(await names({ take: 2, skip: 2 })).toEqual(['C', false]);
		expect(await names({ search: ' b ' })).toEqual(['B', false]);
		expect(await names({ ids: [ids[0]] })).toEqual(['C', false]);
		for (const more of [
			{ take: 0 },
			{ take: 201 },
			{ skip: -1 },
			{ ids: Array.from({ length: 201 }, () => randomUUID()) },
		])
			expect(
				codeOf(
					await gql(t.owner, PRODUCTS, {
						spaceId: t.spaceId,
						...more,
					})
				)
			).toBe('VALIDATION');
	});

	it('find a project by name and number', async () => {
		const t = await filled();
		const find = async (search: string) =>
			(
				await ok<Choices>(t.owner, PROJECTS, {
					spaceId: t.spaceId,
					search,
				})
			).items.length;
		expect(await find('2041')).toBe(1);
		expect(await find('süd')).toBe(1);
		expect(await find('nord')).toBe(0);
	});
});
