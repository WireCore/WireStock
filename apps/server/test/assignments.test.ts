import { randomUUID } from 'node:crypto';
import * as mupdf from 'mupdf';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import prisma from '../src/database.js';
import { buildServer } from '../src/server.js';
import { toolsFor } from '../src/mcp/tools.js';
import { forgetGoneAccounts } from '../src/services/AuditService.js';
import { dayIn } from '../src/services/StockService.js';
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
		extensions: { code: string; reason?: string; codes?: string[] };
	}[];
};
type Assignment = {
	id: string;
	spaceId: string;
	lot: { id: string; code: string };
	product: { id: string };
	person: { userId: string | null; name: string };
	dueOn: string | null;
	overdueDays: number;
	note: string | null;
	issuedAt: string;
	returnedAt: string | null;
	from: { id: string } | null;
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

const OUT = `{ id spaceId lot { id code } product { id } person { userId name } dueOn overdueDays
	note issuedAt returnedAt from { id } }`;
const ISSUE = `mutation ($input: IssueDeviceInput!) { issueDevice(input: $input) ${OUT} }`;
const RETURN = `mutation ($input: ReturnDeviceInput!) { returnDevice(input: $input) ${OUT} }`;
const LIST = `query ($spaceId: ID!, $search: String, $take: Int) {
	assignments(spaceId: $spaceId, search: $search, take: $take) { assignments ${OUT} hasMore open overdue } }`;
const PERSONS = `query ($spaceId: ID!, $search: String, $take: Int) {
	assignmentPersons(spaceId: $spaceId, search: $search, take: $take) {
		persons { key person { userId name } assignments { lot { code } } } hasMore } }`;
const ASSIGNEES = `query ($spaceId: ID!) { assignees(spaceId: $spaceId) { userId name } }`;
const DEVICES = `query ($spaceId: ID!, $productId: ID, $codes: [String!]) {
	devices(spaceId: $spaceId, productId: $productId, codes: $codes) {
		devices { lot { code expiresOn } status stockItem { id } assignment { person { name } note } }
		total available elsewhere } }`;
const DEVICE = `query ($spaceId: ID!, $lotId: ID!) { device(spaceId: $spaceId, lotId: $lotId) {
	status assignment { person { name } } } }`;
const LOOKUP = `query ($spaceId: ID!, $code: String!) { lookupCode(spaceId: $spaceId, code: $code) {
	device { status assignment { person { name } } } } }`;
const BOOK = `mutation ($input: BookingInput!) { book(input: $input) { movement { id } } }`;
const TRACE = `query ($spaceId: ID!, $lotId: ID!) { lotTrace(spaceId: $spaceId, lotId: $lotId) {
	received corrected used inStock handedOut uses { quantity }
	steps { quantity movement { type assignment { person { name } dueOn } } } } }`;
const HISTORY = `query ($spaceId: ID!) { movements(spaceId: $spaceId) {
	type quantity assignment { person { name } } parts { quantity } fromLocation { id } toLocation { id } } }`;
const CHANGES = `query ($spaceId: ID!) { changes(spaceId: $spaceId) { movements { type } stockItems { quantity } } }`;
const START = `mutation ($id: ID!, $spaceId: ID!, $locationIds: [ID!]!) {
	startCount(id: $id, spaceId: $spaceId, locationIds: $locationIds) { id } }`;
const COUNT = `mutation ($input: CountLineInput!) { countLine(input: $input) { expected counted correction skipped } }`;
const SESSION = `query ($id: ID!) { countSession(id: $id) { revision lines { expected counted correction skipped } } }`;
const step = (name: string) =>
	`mutation ($id: ID!, $revision: Int!) { ${name}Count(id: $id, revision: $revision) { id } }`;

/// Minutes from now (negative: ago).
const at = (minutes: number) =>
	new Date(Date.now() + minutes * 60_000).toISOString();
const day = (days: number) =>
	dayIn('Europe/Berlin', new Date(), days).toISOString().slice(0, 10);

type Role = 'viewer' | 'member' | 'manager';

async function setup(
	modules = ['serials', 'assignments', 'inventory', 'minStock', 'shopping']
) {
	const owner = await signUpAndSignIn(app, { email: 'owner@example.com' });
	const space = async (name: string) =>
		(
			await prisma.space.create({
				data: {
					ownerUserId: owner.userId,
					name,
					mode: 'business',
					modules,
				},
			})
		).id;
	const place = async (spaceId: string, name: string) =>
		(
			await prisma.location.create({
				data: { spaceId, name, type: 'shelf' },
			})
		).id;
	const product = async (name: string) =>
		(
			await prisma.product.create({
				data: {
					ownerUserId: owner.userId,
					name,
					searchText: name.toLowerCase(),
					tracking: 'serial',
				},
			})
		).id;
	const spaceId = await space('Lager');
	const shelf = await place(spaceId, 'Regal 1');
	const other = await place(spaceId, 'Regal 2');
	const drill = await product('Akkuschrauber');
	const booking = (type: string, quantity?: string, input: object = {}) => ({
		movementId: uuidv7(),
		spaceId,
		locationId: shelf,
		productId: drill,
		type,
		quantity,
		...input,
	});
	type Args = Parameters<typeof booking>;
	const book = (...args: Args) =>
		ok(owner, BOOK, { input: booking(...args) });
	const refused = async (...args: Args) => {
		const res = await gql(owner, BOOK, { input: booking(...args) });
		return res.errors?.[0]?.extensions;
	};
	await book('receive', '3', {
		lotCodes: ['A', 'B', 'C'],
		occurredAt: at(-600),
	});
	const lotId = async (code: string) =>
		(await prisma.lot.findFirstOrThrow({ where: { code } })).id;
	const issueInput = async (code: string, input: object = {}) => ({
		id: uuidv7(),
		spaceId,
		lotId: await lotId(code),
		personName: 'Sophie Lange',
		...input,
	});
	const tryIssue = async (
		code: string,
		input: object = {},
		auth: Auth = owner
	) => gql(auth, ISSUE, { input: await issueInput(code, input) });
	const issue = async (code: string, input: object = {}) =>
		ok<Assignment>(owner, ISSUE, { input: await issueInput(code, input) });
	const returnInput = (assignmentId: string, input: object = {}) => ({
		movementId: uuidv7(),
		spaceId,
		assignmentId,
		locationId: shelf,
		...input,
	});
	const giveBack = (assignmentId: string, input: object = {}) =>
		ok<Assignment>(owner, RETURN, {
			input: returnInput(assignmentId, input),
		});
	const tryReturn = (
		assignmentId: string,
		input: object = {},
		auth: Auth = owner
	) => gql(auth, RETURN, { input: returnInput(assignmentId, input) });
	/// The numbers in stock at a place.
	const stock = async (locationId = shelf) =>
		(
			await prisma.stockItem.findMany({
				where: { locationId, quantity: { not: 0 } },
				include: { lot: true },
			})
		)
			.map((r) => `${r.lot?.code ?? '-'} ${r.quantity.toString()}`)
			.sort();
	const guest = async (role?: Role, name: string = role ?? 'stranger') => {
		const user = await signUpAndSignIn(app, {
			email: `${name.replace(' ', '.').replace('ß', 'ss')}@example.com`,
		});
		await prisma.user.update({
			where: { id: user.userId },
			data: { name },
		});
		if (role)
			await prisma.spaceGrant.create({
				data: { spaceId, userId: user.userId, role },
			});
		return user;
	};
	const devices = (auth: Auth = owner, args: object = { productId: drill }) =>
		ok<{
			devices: {
				lot: { code: string; expiresOn: string | null };
				status: string;
				assignment: {
					person: { name: string };
					note: string | null;
				} | null;
			}[];
			total: string;
			available: string;
			elsewhere: boolean;
		}>(auth, DEVICES, { spaceId, ...args });
	return {
		owner,
		spaceId,
		space,
		place,
		product,
		shelf,
		other,
		drill,
		booking,
		book,
		refused,
		lotId,
		issueInput,
		tryIssue,
		issue,
		returnInput,
		giveBack,
		tryReturn,
		stock,
		guest,
		devices,
	};
}
type T = Awaited<ReturnType<typeof setup>>;
const names = (l: Awaited<ReturnType<T['devices']>>) =>
	l.devices.map((d) => `${d.lot.code} ${d.status}`);

async function counting(t: T) {
	const id = randomUUID();
	await ok(t.owner, START, {
		id,
		spaceId: t.spaceId,
		locationIds: [t.shelf],
	});
	await prisma.countSession.update({
		where: { id },
		data: { startedAt: new Date(at(-60)) },
	});
	/// By number, or as a sum: of the product, or (`-`) as an app that knows
	/// no lots sends it.
	const count = async (
		codes: Record<string, string> | string,
		when = at(-30)
	) => {
		const rows =
			typeof codes === 'string'
				? undefined
				: await Promise.all(
						Object.entries(codes).map(async ([code, quantity]) => ({
							...(code !== '-' && {
								lotId: await t.lotId(code),
							}),
							expiresOn: null,
							openedOn: null,
							quantity,
						}))
					);
		return ok<object>(t.owner, COUNT, {
			input: {
				id: uuidv7(),
				countId: id,
				productId: t.drill,
				locationId: t.shelf,
				countedAt: when,
				...(rows ? { rows } : { quantity: codes }),
			},
		});
	};
	const read = () =>
		ok<{ revision: number; lines: object[] }>(t.owner, SESSION, { id });
	const close = async () => {
		for (const name of ['submit', 'close'])
			await ok(t.owner, step(name), {
				id,
				revision: (await read()).revision,
			});
	};
	return { count, close, read };
}

const all = { A: '1', B: '1', C: '1' };

describe('handing out and returning', () => {
	it('takes the device out of its place and puts it back into one', async () => {
		const t = await setup();
		const out = await t.issue('A', {
			personName: '  Sophie Lange ',
			dueOn: day(3),
			note: ' Baustelle ',
		});
		expect(out).toMatchObject({
			spaceId: t.spaceId,
			lot: { code: 'A' },
			product: { id: t.drill },
			person: { userId: null, name: 'Sophie Lange' },
			overdueDays: 0,
			note: 'Baustelle',
			returnedAt: null,
			from: { id: t.shelf },
		});
		expect(out.dueOn).toContain(day(3));
		expect(await t.stock()).toEqual(['B 1', 'C 1']);
		const back = await t.giveBack(out.id, {
			locationId: t.other,
			note: 'Akku lädt langsam',
		});
		expect(back.id).toBe(out.id);
		expect(back.returnedAt).not.toBeNull();
		// The note of the return belongs to its booking.
		expect(back.note).toBe('Baustelle');
		expect([await t.stock(), await t.stock(t.other)]).toEqual([
			['B 1', 'C 1'],
			['A 1'],
		]);
		expect(await ok(t.owner, HISTORY, { spaceId: t.spaceId })).toEqual([
			{
				type: 'return',
				quantity: '1',
				assignment: { person: { name: 'Sophie Lange' } },
				parts: [{ quantity: '1' }],
				fromLocation: null,
				toLocation: { id: t.other },
			},
			{
				type: 'issue',
				quantity: '-1',
				assignment: { person: { name: 'Sophie Lange' } },
				parts: [{ quantity: '1' }],
				fromLocation: { id: t.shelf },
				toLocation: null,
			},
			expect.objectContaining({ type: 'receive', assignment: null }),
		]);
		expect(
			await prisma.movement.findMany({
				where: { type: { in: ['issue', 'return'] } },
				orderBy: { seq: 'asc' },
				select: { rowChanges: true, note: true },
			})
		).toMatchObject([
			{
				note: 'Baustelle',
				rowChanges: [{ locationId: t.shelf, delta: '-1' }],
			},
			{
				note: 'Akku lädt langsam',
				rowChanges: [{ locationId: t.other, delta: '1' }],
			},
		]);
		// It can go out again.
		await t.issue('A');
		expect(await t.stock(t.other)).toEqual([]);
	});

	it('books once by the client id', async () => {
		const t = await setup();
		const input = await t.issueInput('A');
		const first = await ok<Assignment>(t.owner, ISSUE, { input });
		expect(await ok(t.owner, ISSUE, { input })).toEqual(first);
		const other = { ...input, personName: 'Milan Ott' };
		expect(reasonOf(await gql(t.owner, ISSUE, { input: other }))).toBe(
			'VALIDATION'
		);
		const back = t.returnInput(first.id);
		const done = await ok<Assignment>(t.owner, RETURN, { input: back });
		expect(await ok(t.owner, RETURN, { input: back })).toEqual(done);
		expect(
			reasonOf(
				await gql(t.owner, RETURN, {
					input: { ...back, locationId: t.other },
				})
			)
		).toBe('VALIDATION');
		// The retry of the issue does not hand it out again.
		expect(await ok(t.owner, ISSUE, { input })).toMatchObject({
			id: first.id,
			returnedAt: done.returnedAt,
		});
		expect(await t.stock()).toEqual(['A 1', 'B 1', 'C 1']);
		expect(await prisma.movement.count()).toBe(3);
		expect(reasonOf(await t.tryIssue('B', { id: 'x' }))).toBe('VALIDATION');
	});

	it('two at once: one gets the device', async () => {
		const t = await setup();
		const results = await Promise.all([
			t.tryIssue('A', { personName: 'Sophie Lange' }),
			t.tryIssue('A', { personName: 'Milan Ott' }),
		]);
		expect(results.map(reasonOf).filter(Boolean)).toEqual([
			'SERIAL_ISSUED',
		]);
		expect(
			await prisma.assignment.count({ where: { returnedAt: null } })
		).toBe(1);
		expect(await t.stock()).toEqual(['B 1', 'C 1']);
	});

	it('the database keeps a second open one out', async () => {
		const t = await setup();
		const { id } = await t.issue('A');
		const { id: second } = await t.issue('B');
		const { openLotId } = await prisma.assignment.findUniqueOrThrow({
			where: { id },
		});
		await expect(
			prisma.assignment.update({
				where: { id: second },
				data: { openLotId },
			})
		).rejects.toMatchObject({ code: 'P2002' });
	});

	it('gives an opened device with a date of its own back as it was', async () => {
		const t = await setup();
		const { id: stockItemId } = await prisma.stockItem.findFirstOrThrow({
			where: { lot: { code: 'A' } },
		});
		await t.book('open', '1', { stockItemId, expiresOn: day(20) });
		const out = await t.issue('A');
		await t.giveBack(out.id);
		const [row, ...more] = await prisma.stockItem.findMany({
			where: { lot: { code: 'A' }, quantity: { not: 0 } },
		});
		expect(more).toEqual([]);
		expect(row!.openedOn).not.toBeNull();
		expect(row!.expiresOn?.toISOString()).toContain(day(20));
	});

	it('a place can go while its device is out', async () => {
		const t = await setup();
		await t.book('move', '1', {
			lotId: await t.lotId('A'),
			toLocationId: t.other,
		});
		const out = await t.issue('A');
		await ok(
			t.owner,
			`mutation ($id: ID!) { deleteLocation(id: $id, revision: 1) }`,
			{ id: t.other }
		);
		const { assignments } = await ok<{ assignments: Assignment[] }>(
			t.owner,
			LIST,
			{ spaceId: t.spaceId }
		);
		expect(assignments).toMatchObject([{ id: out.id, from: null }]);
		expect(
			reasonOf(await t.tryReturn(out.id, { locationId: t.other }))
		).toBe('LOCATION_GONE');
		await t.giveBack(out.id);
		expect(await t.stock()).toEqual(['A 1', 'B 1', 'C 1']);
	});
});

describe('refusals', () => {
	it('of an issue say why', async () => {
		const t = await setup();
		const van = await t.space('Transporter');
		const box = await t.place(van, 'Kiste');
		await t.issue('A');
		const again = await t.tryIssue('A');
		expect(again.errors![0]!.extensions).toMatchObject({
			reason: 'SERIAL_ISSUED',
			codes: ['A'],
		});
		await t.book('consume', '1', { lotIds: [await t.lotId('B')] });
		expect((await t.tryIssue('B')).errors![0]!.extensions).toMatchObject({
			reason: 'SERIAL_NOT_IN_STOCK',
			codes: ['B'],
		});
		await t.book('receive', '1', {
			spaceId: van,
			locationId: box,
			lotCode: 'B',
		});
		expect((await t.tryIssue('B')).errors![0]!.extensions).toMatchObject({
			reason: 'SERIAL_IN_OTHER_SPACE',
			codes: ['B'],
		});
		expect(reasonOf(await t.tryIssue('C', { dueOn: day(-1) }))).toBe(
			'DUE_PAST'
		);
		for (const input of [
			{ personName: null },
			{ personName: '  ' },
			{ personName: 'x'.repeat(101) },
			{ userId: t.owner.userId },
			{ note: 'x'.repeat(1001) },
		])
			expect(reasonOf(await t.tryIssue('C', input))).toBe('VALIDATION');
		expect(await t.stock()).toEqual(['C 1']);
		await t.issue('C', { dueOn: day(0), personName: 'x'.repeat(100) });
	});

	it('today is the day of the space', async () => {
		const t = await setup();
		const timezone = 'Pacific/Kiritimati';
		await prisma.space.updateMany({ data: { timezone } });
		const today = (n: number) =>
			dayIn(timezone, new Date(), n).toISOString().slice(0, 10);
		expect(reasonOf(await t.tryIssue('A', { dueOn: today(-1) }))).toBe(
			'DUE_PAST'
		);
		const out = await t.issue('A', { dueOn: today(0) });
		expect(out.overdueDays).toBe(0);
		await prisma.assignment.updateMany({
			data: { dueOn: dayIn(timezone, new Date(), -2) },
		});
		expect(await ok(t.owner, LIST, { spaceId: t.spaceId })).toMatchObject({
			assignments: [{ overdueDays: 2 }],
			overdue: 1,
		});
	});

	it('of an account without access, and of a second return', async () => {
		const t = await setup();
		const member = await t.guest('viewer', 'Milan Ott');
		const stranger = await t.guest();
		const to = (userId: string) => ({ personName: null, userId });
		expect(reasonOf(await t.tryIssue('A', to(stranger.userId)))).toBe(
			'NOT_A_MEMBER'
		);
		const out = await t.issue('A', to(member.userId));
		expect(out.person).toEqual({
			userId: member.userId,
			name: 'Milan Ott',
		});
		await prisma.spaceGrant.deleteMany();
		expect(reasonOf(await t.tryIssue('B', to(member.userId)))).toBe(
			'NOT_A_MEMBER'
		);
		await t.giveBack(out.id);
		expect(reasonOf(await t.tryReturn(out.id))).toBe('ALREADY_RETURNED');
		expect(reasonOf(await t.tryReturn(uuidv7()))).toBe('NOT_FOUND');
	});

	it('nothing else books a device that is out', async () => {
		const t = await setup();
		const van = await t.space('Transporter');
		const box = await t.place(van, 'Kiste');
		await t.issue('A');
		const lotId = await t.lotId('A');
		const stockItemId = (
			await prisma.stockItem.findFirstOrThrow({ where: { lotId } })
		).id;
		const issued = { reason: 'SERIAL_ISSUED', codes: ['A'] };
		for (const [type, quantity, input] of [
			['receive', '1', { lotCode: 'a' }],
			['receive', '2', { lotCodes: ['A', 'X'] }],
			['receive', '1', { lotCode: 'A', spaceId: van, locationId: box }],
			['consume', '1', { lotId }],
			['consume', '2', { lotIds: [lotId, await t.lotId('B')] }],
			['move', '1', { lotIds: [lotId], toLocationId: t.other }],
			['adjust', '1', { stockItemId }],
		] as const)
			expect(await t.refused(type, quantity, input), type).toMatchObject(
				issued
			);
		expect(await t.stock()).toEqual(['B 1', 'C 1']);
		// Counting it as not there changes nothing, emptying the place neither.
		await t.book('adjust', '0', { stockItemId });
		await t.book('empty');
		expect((await t.devices()).total).toBe('1');
		expect(names(await t.devices())[0]).toBe('A issued');
	});
});

describe('stock counts', () => {
	/// Handed out two hours ago.
	async function longOut(t: T) {
		const out = await t.issue('A');
		const when = new Date(at(-120));
		await prisma.assignment.updateMany({ data: { issuedAt: when } });
		await prisma.movement.updateMany({
			where: { id: out.id },
			data: { occurredAt: when, createdAt: when },
		});
		return out;
	}

	it('a device that is out but there is skipped with its own reason', async () => {
		const t = await setup();
		const out = await longOut(t);
		const c = await counting(t);
		expect(await c.count(all)).toMatchObject({
			expected: '2',
			counted: '3',
			correction: '0',
			skipped: 'SERIAL_ISSUED',
		});
		await c.close();
		expect(await t.stock()).toEqual(['B 1', 'C 1']);
		// Its return, made before the count, is not taken back by it.
		await t.giveBack(out.id, { occurredAt: at(-40) });
		expect(await t.stock()).toEqual(['A 1', 'B 1', 'C 1']);
	});

	it('the return booked as of the count settles the line', async () => {
		const t = await setup();
		const out = await longOut(t);
		const c = await counting(t);
		const when = at(-30);
		await c.count(all, when);
		await t.giveBack(out.id, { occurredAt: when });
		expect((await c.read()).lines).toEqual([
			{ expected: '3', counted: '3', correction: '0', skipped: null },
		]);
		await c.close();
		expect(await t.stock()).toEqual(['A 1', 'B 1', 'C 1']);
	});

	it('handing out and returning after the count change nothing about it', async () => {
		const t = await setup();
		const c = await counting(t);
		await c.count(all);
		const out = await t.issue('A');
		const right = {
			expected: '3',
			counted: '3',
			correction: '0',
			skipped: null,
		};
		expect((await c.read()).lines).toEqual([right]);
		await c.close();
		expect(await t.stock()).toEqual(['B 1', 'C 1']);
		await t.giveBack(out.id);
		expect(await t.stock()).toEqual(['A 1', 'B 1', 'C 1']);
	});

	it('a late return from before a count that did not find it is taken back', async () => {
		const t = await setup();
		const out = await longOut(t);
		const c = await counting(t);
		await c.count({ A: '0', B: '1', C: '1' });
		await c.close();
		await t.giveBack(out.id, { occurredAt: at(-40) });
		expect(await t.stock()).toEqual(['B 1', 'C 1']);
		expect(names(await t.devices())).toContain('A gone');
	});

	it('a return booked later into the counted place is no other place', async () => {
		const t = await setup();
		const out = await longOut(t);
		const c = await counting(t);
		await c.count(all);
		await t.giveBack(out.id);
		expect((await c.read()).lines).toEqual([
			{ expected: '2', counted: '3', correction: '0', skipped: null },
		]);
		await c.close();
		expect(await t.stock()).toEqual(['A 1', 'B 1', 'C 1']);
	});

	it.each([['2'], [{ '-': '2' }]])(
		'a late withdrawal of another device leaves one that is out where it is (%j)',
		async (found) => {
			const t = await setup();
			const c = await counting(t);
			await c.count(found);
			await c.close();
			const left = await t.stock();
			const [gone] = ['A', 'B', 'C'].filter(
				(code) => !left.includes(`${code} 1`)
			);
			const [used, stays] = left.map((r) => r.split(' ')[0]!);
			await t.book('receive', '1', { lotCodes: [gone] });
			const out = await t.issue(gone!);
			await t.book('consume', '1', {
				lotIds: [await t.lotId(used!)],
				occurredAt: at(-40),
			});
			// One more was counted than is known, and the sum did not say which
			// device is there: somebody has to look.
			expect(await t.stock()).toEqual(['- 1', `${stays} 1`]);
			expect(
				await prisma.stockItem.findMany({
					where: { needsReview: true },
					orderBy: { lotId: 'asc' },
				})
			).toMatchObject([
				{ lotId: null, locationId: t.shelf },
				{ lotId: await t.lotId(stays!), locationId: t.shelf },
			]);
			expect(names(await t.devices())).toContain(`${gone} issued`);
			await t.giveBack(out.id);
			expect(await t.stock()).toEqual(
				['- 1', `${gone} 1`, `${stays} 1`].sort()
			);
		}
	);

	it('a return is never before the issue', async () => {
		const t = await setup();
		const out = await t.issue('A');
		const back = await t.giveBack(out.id, { occurredAt: at(-300) });
		expect(back.returnedAt).toBe(back.issuedAt);
		const ahead = await t.issue('A');
		const { returnedAt } = await t.giveBack(ahead.id, {
			occurredAt: at(300),
		});
		expect(Date.parse(returnedAt!)).toBeLessThanOrEqual(Date.now());
	});
});

describe('handed out offline, booked later', () => {
	const ago = (iso: string) =>
		Math.round((Date.now() - Date.parse(iso)) / 60_000);

	it('counts from when it was handed out, by the clock of the server', async () => {
		const t = await setup();
		const input = await t.issueInput('A', {
			occurredAt: at(-60),
			sentAt: at(0),
		});
		const out = await ok<Assignment>(t.owner, ISSUE, { input });
		expect(ago(out.issuedAt)).toBe(60);
		const again = { ...input, sentAt: at(5) };
		expect(await ok(t.owner, ISSUE, { input: again })).toEqual(out);
		// A clock that is ten minutes ahead.
		const ahead = { occurredAt: at(-10), sentAt: at(10) };
		expect(ago((await t.issue('B', ahead)).issuedAt)).toBe(20);
		const never = await t.issue('C', { occurredAt: at(300) });
		expect(Date.parse(never.issuedAt)).toBeLessThanOrEqual(Date.now());
	});

	it('is after the last return, and after the device came to where it lies', async () => {
		const t = await setup();
		const first = await t.issue('A', { occurredAt: at(-90) });
		const back = await t.giveBack(first.id, { occurredAt: at(-50) });
		const second = await t.issue('A', { occurredAt: at(-70) });
		expect(second.issuedAt).toBe(back.returnedAt);
		await t.book('move', '1', {
			lotIds: [await t.lotId('B')],
			toLocationId: t.other,
			occurredAt: at(-30),
		});
		const moved = await t.issue('B', { occurredAt: at(-60) });
		expect(ago(moved.issuedAt)).toBe(30);
		expect(moved.from).toEqual({ id: t.other });
		const early = await t.issue('C', { occurredAt: at(-900) });
		expect(ago(early.issuedAt)).toBe(600);
	});

	it('is refused while somebody else has it', async () => {
		const t = await setup();
		await t.issue('A');
		const late = await t.tryIssue('A', { occurredAt: at(-30) });
		expect(late.errors![0]!.extensions).toMatchObject({
			reason: 'SERIAL_ISSUED',
			codes: ['A'],
		});
		await t.book('consume', '1', { lotIds: [await t.lotId('B')] });
		expect(reasonOf(await t.tryIssue('B', { occurredAt: at(-30) }))).toBe(
			'SERIAL_NOT_IN_STOCK'
		);
	});

	it('has a return date from the day it was handed out', async () => {
		const t = await setup();
		await prisma.movement.updateMany({
			data: { occurredAt: new Date(at(-9000)) },
		});
		const when = at(-3 * 24 * 60);
		const out = await t.issue('A', { occurredAt: when, dueOn: day(-1) });
		expect(out.overdueDays).toBe(1);
		const early = { occurredAt: when, dueOn: day(-4) };
		expect(reasonOf(await t.tryIssue('B', early))).toBe('DUE_PAST');
	});

	// Handed out 40 minutes ago, counted 30 minutes ago.
	const finds: (string | Record<string, string>)[] = [
		{ ...all },
		{ A: '0', B: '1', C: '1' },
		'3',
		'2',
		{ '-': '3' },
		{ '-': '2' },
	];
	const orders = [
		'close issue return',
		'issue close return',
		'issue return close',
	];
	const cases = finds.flatMap((found) =>
		orders.flatMap((order) =>
			[-35, -20].map((back) => ({ found, order, back }))
		)
	);
	it.each(cases)(
		'leaves the right stock: %j',
		async ({ found, order, back }) => {
			const t = await setup();
			const c = await counting(t);
			await c.count(found);
			let id = '';
			for (const step of order.split(' ')) {
				if (step === 'close') await c.close();
				if (step === 'issue')
					id = (await t.issue('A', { occurredAt: at(-40) })).id;
				if (step === 'return')
					await t.giveBack(id, { occurredAt: at(back) });
				const { devices } = await t.devices();
				const a = devices.find((d) => d.lot.code === 'A');
				if (step === 'issue') expect(a?.status).toBe('issued');
				if (id && !order.slice(order.indexOf(step)).includes('return'))
					expect(a?.assignment).toBeNull();
				// Out, or in stock, never both.
				expect((await t.stock()).includes('A 1')).toBe(
					a?.status === 'available'
				);
			}
			const counted =
				typeof found === 'string'
					? Number(found)
					: Object.values(found).reduce((n, q) => n + Number(q), 0);
			const total = (await t.stock())
				.map((r) => Number(r.split(' ')[1]))
				.reduce((n, q) => n + q, 0);
			// Who named the number did not see it: it cannot have been another one.
			const named = typeof found !== 'string' && found.A === '1';
			expect(total).toBe(back > -30 && !named ? counted + 1 : counted);
		}
	);

	it('takes back what a count closed since had missed, whenever that was', async () => {
		const t = await setup();
		const c = await counting(t);
		// Not found, handed out ten minutes later.
		await c.count({ A: '0', B: '1', C: '1' });
		await c.close();
		const gone = await t.tryIssue('A');
		expect(reasonOf(gone)).toBe('SERIAL_NOT_IN_STOCK');
		const out = await t.issue('A', { occurredAt: at(-20) });
		expect(out.from).toEqual({ id: t.shelf });
		expect(await t.stock()).toEqual(['B 1', 'C 1']);
		await t.giveBack(out.id);
		expect(await t.stock()).toEqual(['A 1', 'B 1', 'C 1']);
	});

	it('not once it was in another space after the count that missed it', async () => {
		const t = await setup();
		const van = await t.space('Transporter');
		const there = {
			spaceId: van,
			locationId: await t.place(van, 'Kiste'),
		};
		const c = await counting(t);
		await c.count({ A: '0', B: '1', C: '1' });
		await c.close();
		await t.book('receive', '1', { ...there, lotCode: 'A' });
		const late = { occurredAt: at(-20) };
		expect(reasonOf(await t.tryIssue('A', late))).toBe(
			'SERIAL_IN_OTHER_SPACE'
		);
		await t.book('consume', '1', {
			...there,
			lotIds: [await t.lotId('A')],
		});
		// As if it had been used up here: nothing about the other space.
		const { errors } = await t.tryIssue('A', late);
		expect(errors![0]!.extensions).toEqual({
			code: 'VALIDATION',
			reason: 'SERIAL_NOT_IN_STOCK',
			codes: ['A'],
		});
		expect(await t.stock()).toEqual(['B 1', 'C 1']);
	});

	it('to a person who has left since, by their name', async () => {
		const t = await setup();
		const milan = await t.guest('member', 'Milan Ott');
		const stranger = await t.guest();
		const grant = await prisma.spaceGrant.findFirstOrThrow();
		const late = { personName: null, occurredAt: at(-30) };
		await ok(t.owner, `mutation ($id: ID!) { revokeSpaceGrant(id: $id) }`, {
			id: grant.id,
		});
		const to = { ...late, userId: milan.userId };
		expect(
			reasonOf(await t.tryIssue('A', { ...to, occurredAt: null }))
		).toBe('NOT_A_MEMBER');
		expect((await t.issue('A', to)).person).toEqual({
			userId: milan.userId,
			name: 'Milan Ott',
		});
		const never = { ...late, userId: stranger.userId };
		expect(reasonOf(await t.tryIssue('B', never))).toBe('NOT_A_MEMBER');
		// Had left before.
		await prisma.auditEvent.updateMany({
			data: { at: new Date(at(-45)) },
		});
		expect(reasonOf(await t.tryIssue('B', to))).toBe('NOT_A_MEMBER');
	});

	it('with the module off since, not with it off before', async () => {
		const t = await setup();
		const set = (modules: string[]) =>
			ok(
				t.owner,
				`mutation ($id: ID!, $input: UpdateSpaceInput!) {
					updateSpace(id: $id, input: $input) { id } }`,
				{ id: t.spaceId, input: { modules } }
			);
		const late = { occurredAt: at(-30) };
		await set(['serials']);
		await set([]);
		expect(reasonOf(await t.tryIssue('A'))).toBe('MODULE_OFF');
		await t.issue('A', late);
		await prisma.auditEvent.updateMany({
			data: { at: new Date(at(-45)) },
		});
		expect(reasonOf(await t.tryIssue('B', late))).toBe('MODULE_OFF');
	});
});

describe('what it counts as', () => {
	it('owned, not available', async () => {
		const t = await setup();
		await t.issue('B', { note: 'Dach' });
		await t.book('consume', '1', { lotIds: [await t.lotId('A')] });
		const list = await t.devices();
		expect(names(list)).toEqual(['C available', 'B issued', 'A gone']);
		expect(list).toMatchObject({ total: '2', available: '1' });
		expect(list.devices[1]).toMatchObject({
			stockItem: null,
			assignment: { person: { name: 'Sophie Lange' }, note: 'Dach' },
		});
		expect(
			await ok(t.owner, LOOKUP, { spaceId: t.spaceId, code: 'B' })
		).toMatchObject({
			device: {
				status: 'issued',
				assignment: { person: { name: 'Sophie Lange' } },
			},
		});
	});

	it('is still there for the minimum stock and the shopping list', async () => {
		const t = await setup();
		await ok(
			t.owner,
			`mutation ($spaceId: ID!, $productId: ID!, $input: ProductSettingInput!) {
				setProductSetting(spaceId: $spaceId, productId: $productId, input: $input) { revision } }`,
			{
				spaceId: t.spaceId,
				productId: t.drill,
				input: { minQuantity: '3', revision: 0 },
			}
		);
		const open = () =>
			prisma.shoppingItem.findMany({
				where: { removedAt: null },
				select: { source: true, quantity: true },
			});
		const low = () =>
			ok(
				t.owner,
				`query ($spaceId: ID!) { lowStock(spaceId: $spaceId) { onHand } }`,
				{ spaceId: t.spaceId }
			);
		const out = await t.issue('A');
		expect([await open(), await low()]).toEqual([[], []]);
		await t.book('consume', '1', { lotIds: [await t.lotId('B')] });
		expect(await low()).toEqual([{ onHand: '2' }]);
		const [line] = await open();
		expect(line!.source).toBe('minStock');
		expect(line!.quantity!.toString()).toBe('1');
		await t.giveBack(out.id);
		expect(await low()).toEqual([{ onHand: '2' }]);
		expect(await open()).toHaveLength(1);
		// "Almost empty" is what a person says, a return does not end it.
		await prisma.shoppingItem.updateMany({
			data: { source: 'almostEmpty' },
		});
		await t.giveBack((await t.issue('A')).id);
		expect(await open()).toMatchObject([{ source: 'almostEmpty' }]);
	});

	it('chat clients see what is in stock', async () => {
		const t = await setup();
		await t.issue('A');
		const user = await prisma.user.findUniqueOrThrow({
			where: { id: t.owner.userId },
		});
		const found = await toolsFor(user).search_products({
			query: 'Akkuschrauber',
		});
		expect(found.products[0]!.stock).toMatchObject([{ quantity: 2 }]);
	});
});

describe('persons', () => {
	type Persons = {
		persons: {
			key: string;
			person: { userId: string | null; name: string };
			assignments: { lot: { code: string } }[];
		}[];
		hasMore: boolean;
	};
	const persons = (t: T, args: object = {}) =>
		ok<Persons>(t.owner, PERSONS, { spaceId: t.spaceId, ...args });
	const text = (l: Persons) =>
		l.persons.map(
			(p) =>
				`${p.person.name}${p.person.userId ? '*' : ''}: ${p.assignments.map((a) => a.lot.code).join(' ')}`
		);

	it('a free name is one person, a member with the same name another', async () => {
		const t = await setup();
		const member = await t.guest('member', 'Anton Weiß');
		await t.issue('A', { personName: 'Anton Weiß' });
		await t.issue('B', { personName: ' anton   weiß' });
		await t.issue('C', { personName: null, userId: member.userId });
		const list = await persons(t);
		expect(text(list).sort()).toEqual(
			[
				'Anton Weiß*: C',
				expect.stringMatching(/^anton +weiß: (A B|B A)$/i),
			].sort()
		);
		expect(new Set(list.persons.map((p) => p.key)).size).toBe(2);
	});

	it('an account name of any length', async () => {
		const t = await setup();
		await prisma.user.update({
			where: { id: t.owner.userId },
			data: { name: 'x'.repeat(300) },
		});
		const to = { personName: null, userId: t.owner.userId };
		const { person } = await t.issue('A', to);
		expect(person.name).toBe('x'.repeat(255));
	});

	it('stay with their name when they leave or their account goes', async () => {
		const t = await setup();
		const milan = await t.guest('member', 'Milan Ott');
		const to = { personName: null, userId: milan.userId };
		const first = await t.issue('A', to);
		await t.giveBack(first.id);
		const out = await t.issue('B', to);
		await prisma.spaceGrant.deleteMany();
		expect(text(await persons(t))).toEqual(['Milan Ott*: B']);
		await prisma.user.delete({ where: { id: milan.userId } });
		expect(text(await persons(t))).toEqual(['Milan Ott*: B']);
		await forgetGoneAccounts();
		expect(text(await persons(t))).toEqual(['Milan Ott*: B']);
		// What is over follows the history, which knows no name any more.
		const steps = async (code: string) =>
			(
				await ok<{
					steps: {
						movement: {
							assignment: { person: { name: string } } | null;
						};
					}[];
				}>(t.owner, TRACE, {
					spaceId: t.spaceId,
					lotId: await t.lotId(code),
				})
			).steps.map((s) => s.movement.assignment?.person.name);
		expect(await steps('A')).toEqual([undefined, '', '']);
		await t.giveBack(out.id);
		expect(await steps('B')).toEqual([undefined, '', '']);
		await forgetGoneAccounts();
		expect(await prisma.assignment.findMany()).toMatchObject([
			{ personName: '' },
			{ personName: '' },
		]);
		expect(await t.stock()).toEqual(['A 1', 'B 1', 'C 1']);
	});

	it('are found by device, number and name, and paged', async () => {
		const t = await setup();
		await t.issue('A', { personName: 'Sophie Lange', dueOn: day(5) });
		await t.issue('B', { personName: 'Milan Ott' });
		await t.book('receive', '1', { lotCode: 'SN-77' });
		await t.issue('SN-77', { personName: 'Tarek Kaya', dueOn: day(2) });
		await prisma.assignment.updateMany({
			where: { lot: { code: 'A' } },
			data: { dueOn: dayIn('Europe/Berlin', new Date(), -1) },
		});
		type List = {
			assignments: Assignment[];
			hasMore: boolean;
			open: number;
			overdue: number;
		};
		const list = async (args: object = {}) => {
			const l = await ok<List>(t.owner, LIST, {
				spaceId: t.spaceId,
				...args,
			});
			return [
				l.assignments.map((a) => a.lot.code).join(' '),
				l.hasMore,
				l.open,
				l.overdue,
			];
		};
		expect(await list()).toEqual(['A SN-77 B', false, 3, 1]);
		expect(await list({ take: 2 })).toEqual(['A SN-77', true, 3, 1]);
		expect(await list({ search: ' ott ' })).toEqual(['B', false, 3, 1]);
		expect(await list({ search: 'sn-7' })).toEqual(['SN-77', false, 3, 1]);
		expect(await list({ search: 'schrauber' })).toEqual([
			'A SN-77 B',
			false,
			3,
			1,
		]);
		expect(text(await persons(t))).toEqual([
			'Milan Ott: B',
			'Sophie Lange: A',
			'Tarek Kaya: SN-77',
		]);
		const page = await persons(t, { take: 2 });
		expect([text(page).length, page.hasMore]).toEqual([2, true]);
		expect(text(await persons(t, { search: 'tarek' }))).toEqual([
			'Tarek Kaya: SN-77',
		]);
		for (const take of [0, 1001])
			for (const query of [LIST, PERSONS])
				expect(
					reasonOf(
						await gql(t.owner, query, { spaceId: t.spaceId, take })
					)
				).toBe('VALIDATION');
	});
});

describe('access', () => {
	it('viewers read, members book, strangers learn nothing', async () => {
		const t = await setup();
		const out = await t.issue('A');
		const reads = (auth: Auth) =>
			Promise.all([
				gql(auth, LIST, { spaceId: t.spaceId }),
				gql(auth, PERSONS, { spaceId: t.spaceId }),
			]);
		const assignees = (auth: Auth) =>
			gql(auth, ASSIGNEES, { spaceId: t.spaceId });
		const csv = async (auth: Auth) =>
			(
				await app.inject({
					url: `/api/v1/spaces/${t.spaceId}/export/assignments.csv`,
					headers: { authorization: `Bearer ${auth.token}` },
				})
			).statusCode;
		const books = async (auth: Auth) => [
			reasonOf(await t.tryIssue('B', {}, auth)),
			reasonOf(await t.tryReturn(out.id, {}, auth)),
		];
		const no = 'A-FORBIDDEN';
		const viewer = await t.guest('viewer');
		expect((await reads(viewer)).map(reasonOf)).toEqual([
			undefined,
			undefined,
		]);
		expect(reasonOf(await assignees(viewer))).toBe(no);
		expect(await csv(viewer)).toBe(200);
		expect(await books(viewer)).toEqual([no, no]);
		const stranger = await t.guest();
		for (const res of [
			...(await reads(stranger)),
			await assignees(stranger),
		])
			expect(reasonOf(res)).toBe('NOT_FOUND');
		expect(await csv(stranger)).toBe(404);
		expect(await books(stranger)).toEqual(['NOT_FOUND', 'NOT_FOUND']);
		const nobody = { token: 'none', userId: '' };
		for (const res of [...(await reads(nobody)), await assignees(nobody)])
			expect(reasonOf(res)).toBe('A-AUTH');
		expect(await books(nobody)).toEqual(['A-AUTH', 'A-AUTH']);
		const member = await t.guest('member');
		expect(
			((await assignees(member)).data!.assignees as { name: string }[])
				.map((p) => p.name)
				.filter((name) => name.includes('e'))
		).toEqual(expect.arrayContaining(['member', 'viewer']));
		expect(await books(member)).toEqual([undefined, undefined]);
		const manager = await t.guest('manager');
		await prisma.assignment.deleteMany();
		expect(reasonOf(await t.tryIssue('A', {}, manager))).toBeUndefined();
	});

	it('of a space they may not read people learn that a device is out, no more', async () => {
		const t = await setup();
		const van = await t.space('Transporter');
		const box = await t.place(van, 'Kiste');
		await t.book('receive', '1', {
			spaceId: van,
			locationId: box,
			lotCode: 'V',
			expiresOn: day(90),
		});
		// One that was here once, one that never was.
		await t.book('consume', '1', { lotIds: [await t.lotId('A')] });
		await t.book('receive', '1', {
			spaceId: van,
			locationId: box,
			lotCode: 'A',
		});
		const secret = {
			spaceId: van,
			personName: 'Geheim Person',
			note: 'Geheime Notiz',
		};
		const hidden = await t.issue('A', secret);
		await t.issue('V', secret);
		for (const role of ['viewer', 'member', 'manager'] as const) {
			const guest = await t.guest(role);
			const known = await t.devices(guest, { codes: ['A', 'V'] });
			expect(known.devices).toMatchObject([
				{ status: 'issued', assignment: null },
				{
					status: 'issued',
					assignment: null,
					lot: { expiresOn: null },
				},
			]);
			const list = await t.devices(guest);
			expect(names(list)).toEqual([
				'B available',
				'C available',
				'A issued',
			]);
			expect(list).toMatchObject({
				total: '3',
				available: '2',
				elsewhere: true,
			});
			const device = await ok(guest, DEVICE, {
				spaceId: t.spaceId,
				lotId: await t.lotId('A'),
			});
			expect(device).toEqual({ status: 'issued', assignment: null });
			const trace = await ok(guest, TRACE, {
				spaceId: t.spaceId,
				lotId: await t.lotId('A'),
			});
			const lists = await gql(guest, LIST, { spaceId: t.spaceId });
			expect(JSON.stringify([known, list, trace, lists])).not.toContain(
				'Geheim'
			);
			expect(reasonOf(await gql(guest, LIST, { spaceId: van }))).toBe(
				'NOT_FOUND'
			);
		}
		// Nor does its id open it from the other space, or the refusal tell.
		expect(reasonOf(await t.tryReturn(hidden.id))).toBe('NOT_FOUND');
		const refusal = await gql(await t.guest('member', 'neu'), BOOK, {
			input: t.booking('receive', '1', { lotCode: 'V' }),
		});
		expect(reasonOf(refusal)).toBe('SERIAL_ISSUED');
		expect(JSON.stringify(refusal)).not.toContain('Geheim');
	});

	it('people of the space are its owner, grants, teams and admins', async () => {
		await signUpAndSignIn(app, { email: 'first@example.com' });
		const people = await Promise.all(
			['admin', 'team', 'grant', 'member', 'former'].map(async (name) => {
				const user = await signUpAndSignIn(app, {
					email: `${name}@example.com`,
				});
				await prisma.user.update({
					where: { id: user.userId },
					data: { name },
				});
				return [name, user] as const;
			})
		);
		const id = new Map(people.map(([name, u]) => [name, u.userId]));
		const organizationId = randomUUID();
		await prisma.organization.create({
			data: {
				id: organizationId,
				name: 'Org',
				slug: 'org',
				createdAt: new Date(),
				members: {
					create: ['admin', 'team', 'grant', 'member'].map(
						(name) => ({
							id: randomUUID(),
							userId: id.get(name)!,
							role: name === 'admin' ? 'admin' : 'member',
							createdAt: new Date(),
						})
					),
				},
			},
		});
		const teamId = randomUUID();
		await prisma.team.create({
			data: {
				id: teamId,
				name: 'Team',
				organizationId,
				createdAt: new Date(),
				members: {
					create: { id: randomUUID(), userId: id.get('team')! },
				},
			},
		});
		const { id: spaceId } = await prisma.space.create({
			data: {
				organizationId,
				name: 'Org-Lager',
				mode: 'business',
				modules: [],
				grants: {
					create: [
						{ teamId, role: 'viewer' },
						{ userId: id.get('grant')!, role: 'member' },
						// Not in the organization any more: counts for nothing.
						{ userId: id.get('former')!, role: 'manager' },
					],
				},
			},
		});
		expect(await ok(people[0]![1], ASSIGNEES, { spaceId })).toMatchObject([
			{ name: 'admin' },
			{ name: 'grant' },
			{ name: 'team' },
		]);
	});
});

describe('module off, or lost with the plan', () => {
	it('nothing new goes out, what is out comes back', async () => {
		const t = await setup();
		const out = await t.issue('A');
		for (const modules of [['serials'], ['assignments'], []]) {
			await prisma.space.updateMany({ data: { modules } });
			expect(reasonOf(await t.tryIssue('B'))).toBe('MODULE_OFF');
		}
		expect(await ok(t.owner, LIST, { spaceId: t.spaceId })).toMatchObject({
			assignments: [{ id: out.id }],
			open: 1,
		});
		expect(
			(
				await ok<{ persons: unknown[] }>(t.owner, PERSONS, {
					spaceId: t.spaceId,
				})
			).persons
		).toHaveLength(1);
		await ok(t.owner, ASSIGNEES, { spaceId: t.spaceId });
		await t.giveBack(out.id);
		expect(await t.stock()).toEqual(['A 1', 'B 1', 'C 1']);
	});

	it('the settings speak of devices only to people who have to do with them', async () => {
		const t = await setup();
		await prisma.space.updateMany({ data: { modules: [] } });
		const milan = await t.guest('viewer', 'Milan Ott');
		const stranger = await t.guest();
		const says = async () => {
			const answers = [];
			for (const auth of [t.owner, milan, stranger])
				answers.push(
					(
						await ok<{ overdueDevices: boolean }>(
							auth,
							'{ mySettings { overdueDevices } }'
						)
					).overdueDevices
				);
			return answers;
		};
		expect(await says()).toEqual([false, false, false]);
		const modules = ['serials', 'assignments'];
		await prisma.space.updateMany({ data: { modules } });
		expect(await says()).toEqual([true, true, false]);
		const out = await t.issue('A');
		await prisma.space.updateMany({ data: { modules: [] } });
		expect(await says()).toEqual([true, true, false]);
		// Has a device of a space that is not theirs.
		await prisma.spaceGrant.deleteMany();
		await prisma.assignment.updateMany({ data: { userId: milan.userId } });
		expect(await says()).toEqual([true, true, false]);
		await t.giveBack(out.id);
		expect(await says()).toEqual([false, false, false]);
	});

	it('a product stays with its serial numbers while one is out', async () => {
		const t = await setup();
		const out = await t.issue('A');
		await t.book('consume', '2', {
			lotIds: [await t.lotId('B'), await t.lotId('C')],
		});
		const UPDATE = `mutation ($spaceId: ID!, $id: ID!, $input: UpdateProductInput!) {
			updateProduct(spaceId: $spaceId, id: $id, input: $input) { tracking } }`;
		const DELETE = `mutation ($spaceId: ID!, $id: ID!) {
			deleteProduct(spaceId: $spaceId, id: $id, revision: 1) }`;
		const args = { spaceId: t.spaceId, id: t.drill };
		const input = { tracking: 'none', revision: 1 };
		expect(reasonOf(await gql(t.owner, UPDATE, { ...args, input }))).toBe(
			'DEVICES_OUT'
		);
		expect(reasonOf(await gql(t.owner, DELETE, args))).toBe('DEVICES_OUT');
		await t.giveBack(out.id);
		await t.book('consume', '1', { lotIds: [await t.lotId('A')] });
		await ok(t.owner, UPDATE, { ...args, input });
	});

	it('a merge takes the assignment along', async () => {
		const t = await setup();
		const keep = await t.product('Schrauber');
		const out = await t.issue('A');
		await ok(
			t.owner,
			`mutation ($spaceId: ID!, $keepId: ID!, $dropId: ID!) {
				mergeProducts(spaceId: $spaceId, keepId: $keepId, dropId: $dropId) { id } }`,
			{ spaceId: t.spaceId, keepId: keep, dropId: t.drill }
		);
		expect(await ok(t.owner, LIST, { spaceId: t.spaceId })).toMatchObject({
			assignments: [{ id: out.id, product: { id: keep } }],
		});
		expect(await t.devices(t.owner, { productId: keep })).toMatchObject({
			total: '3',
			available: '2',
		});
		await t.giveBack(out.id);
		expect(await t.stock()).toEqual(['A 1', 'B 1', 'C 1']);
	});

	it('goes with its space', async () => {
		const t = await setup();
		const out = await t.issue('A');
		await t.giveBack(out.id);
		await t.issue('A');
		await ok(t.owner, `mutation ($id: ID!) { deleteSpace(id: $id) }`, {
			id: t.spaceId,
		});
		expect(await prisma.assignment.count()).toBe(0);
	});
});

describe('history, files and tracing', () => {
	async function twice() {
		const t = await setup();
		const first = await t.issue('A', { note: 'Dach' });
		await t.giveBack(first.id, { locationId: t.other });
		await t.issue('A', { personName: '=Milan', dueOn: day(4) });
		return t;
	}
	const file = async (t: T, path: string) =>
		app.inject({
			url: `/api/v1/spaces/${t.spaceId}/${path}`,
			headers: { authorization: `Bearer ${t.owner.token}` },
		});

	it('the figures add up, and nothing was used', async () => {
		const t = await twice();
		const trace = await ok<{ steps: object[] }>(t.owner, TRACE, {
			spaceId: t.spaceId,
			lotId: await t.lotId('A'),
		});
		expect(trace).toMatchObject({
			received: '1',
			corrected: '0',
			used: '0',
			inStock: '0',
			handedOut: '1',
			uses: [],
		});
		expect(trace.steps).toMatchObject([
			{ quantity: '1', movement: { type: 'receive', assignment: null } },
			{
				quantity: '-1',
				movement: {
					type: 'issue',
					assignment: { person: { name: 'Sophie Lange' } },
				},
			},
			{ quantity: '1', movement: { type: 'return' } },
			{
				quantity: '-1',
				movement: {
					type: 'issue',
					assignment: { person: { name: '=Milan' } },
				},
			},
		]);
	});

	it('changes sends the bookings and the emptied row', async () => {
		const t = await twice();
		const { movements, stockItems } = await ok<{
			movements: { type: string }[];
			stockItems: { quantity: string }[];
		}>(t.owner, CHANGES, { spaceId: t.spaceId });
		expect(movements.map((m) => m.type)).toEqual([
			'receive',
			'issue',
			'return',
			'issue',
		]);
		expect(stockItems.map((r) => r.quantity).sort()).toEqual([
			'0',
			'0',
			'1',
			'1',
		]);
	});

	it('the files name the person and what happened', async () => {
		const t = await twice();
		const lines = async (path: string) =>
			(await file(t, path)).body.replace('﻿', '').trim().split('\r\n');
		const [head, ...rows] = await lines('export/assignments.csv?locale=de');
		expect(head).toBe(
			'Gerät;Seriennummer;Person;WireStock-Konto;Ausgegeben am;Rückgabe bis;Zurück am;Von;Zurück nach;Notiz'
		);
		expect(rows).toHaveLength(2);
		expect(rows.join('\n')).toMatch(
			/Akkuschrauber;A;Sophie Lange;nein;[^;]+;;[^;]+;Regal 1;Regal 2;Dach/
		);
		expect(rows.join('\n')).toMatch(
			/Akkuschrauber;A;'=Milan;nein;[^;]+;\d\d\.\d\d\.\d{4};;Regal 2;;$/m
		);
		expect((await lines('export/assignments.csv?locale=en'))[0]).toBe(
			'Device,Serial number,Person,WireStock account,Issued on,Return by,Returned on,From,Returned to,Note'
		);
		const moves = (await lines('export/movements.csv?locale=de')).join(
			'\n'
		);
		expect(moves).toMatch(
			/;Ausgabe;Akkuschrauber;-1;Regal 1;Sophie Lange;/
		);
		expect(moves).toMatch(
			/;Rückgabe;Akkuschrauber;1;Sophie Lange;Regal 2;/
		);
		const lot = await t.lotId('A');
		const trace = (await lines(`lots/${lot}/trace.csv?locale=en`)).join(
			'\n'
		);
		expect(trace).toMatch(/,Issue,.*,Regal 1,Sophie Lange,/);
		expect(trace).toMatch(/,Return,.*,Sophie Lange,Regal 2,/);
		const pdf = mupdf.Document.openDocument(
			(await file(t, `lots/${lot}/trace.pdf?locale=de`)).rawPayload,
			'application/pdf'
		)
			.loadPage(0)
			.toStructuredText('')
			.asText();
		for (const text of [
			'Ausgegeben',
			'Rückgabe',
			'=Milan',
			'Regal 1 → Sophie',
		])
			expect(pdf).toContain(text);
	});
});
