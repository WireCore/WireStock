import { randomUUID } from 'node:crypto';
import * as mupdf from 'mupdf';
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
type Res = {
	data?: Record<string, unknown> | null;
	errors?: {
		message: string;
		extensions: { code: string; reason?: string; current?: object };
	}[];
};
type Project = {
	id: string;
	name: string;
	number: string | null;
	customer: string | null;
	note: string | null;
	status: string;
	revision: number;
	lastWithdrawalAt: string | null;
};
type Material = {
	material: {
		product: { id: string; name: string };
		quantity: string;
		lastWithdrawal: { at: string; user: { id: string; name: string } };
	}[];
	hasMore: boolean;
	elsewhere: boolean;
};
type Part = {
	space: { id: string };
	lot: { id: string; code: string } | null;
	expiresOn: string | null;
	openedOn: string | null;
	quantity: string;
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

const ALL = `{ id name number customer note status revision lastWithdrawalAt }`;
const CREATE = `mutation ($spaceId: ID!, $input: CreateProjectInput!) { createProject(spaceId: $spaceId, input: $input) ${ALL} }`;
const UPDATE = `mutation ($spaceId: ID!, $id: ID!, $input: UpdateProjectInput!) { updateProject(spaceId: $spaceId, id: $id, input: $input) ${ALL} }`;
const CLOSE = `mutation ($spaceId: ID!, $id: ID!, $closed: Boolean!, $revision: Int!) {
	setProjectClosed(spaceId: $spaceId, id: $id, closed: $closed, revision: $revision) ${ALL} }`;
const DELETE = `mutation ($spaceId: ID!, $id: ID!, $revision: Int!) { deleteProject(spaceId: $spaceId, id: $id, revision: $revision) }`;
const LIST = `query ($spaceId: ID!, $search: String, $status: [ProjectStatus!], $take: Int, $skip: Int) {
	projects(spaceId: $spaceId, search: $search, status: $status, take: $take, skip: $skip) { projects ${ALL} hasMore lastUsed { id } } }`;
const ONE = `query ($spaceId: ID!, $id: ID!) { project(spaceId: $spaceId, id: $id) ${ALL} }`;
const MATERIAL = `query ($spaceId: ID!, $id: ID!, $take: Int, $skip: Int) {
	projectMaterial(spaceId: $spaceId, id: $id, take: $take, skip: $skip) {
		material { product { id name } quantity lastWithdrawal { at user { id name } } } hasMore elsewhere } }`;
const PARTS = `query ($spaceId: ID!, $id: ID!, $productId: ID!) { projectParts(spaceId: $spaceId, id: $id, productId: $productId) {
	space { id } lot { id code } expiresOn openedOn quantity } }`;
const DEVICES = `query ($spaceId: ID!, $id: ID!) { projectDevices(spaceId: $spaceId, id: $id) {
	assignments { lot { code } person { name } project { name } } hasMore elsewhere } }`;
const BOOK = `mutation ($input: BookingInput!) { book(input: $input) { movement { id type unitPrice receipt { id } project { id name number } } } }`;
const ISSUE = `mutation ($input: IssueDeviceInput!) { issueDevice(input: $input) { id project { id } } }`;
const RETURN = `mutation ($input: ReturnDeviceInput!) { returnDevice(input: $input) { id } }`;
const HAS = `query ($id: ID!) { space(id: $id) { hasProjects } }`;
const TRACE = `query ($spaceId: ID!, $lotId: ID!) { lotTrace(spaceId: $spaceId, lotId: $lotId) {
	received corrected used inStock handedOut uses { project { name } note quantity } } }`;
const MERGE = `mutation ($spaceId: ID!, $keepId: ID!, $dropId: ID!) { mergeProducts(spaceId: $spaceId, keepId: $keepId, dropId: $dropId) { id } }`;

/// Minutes from now (negative: ago).
const at = (minutes: number) =>
	new Date(Date.now() + minutes * 60_000).toISOString();

type Role = 'viewer' | 'member' | 'manager';

async function setup({
	org = false,
	modules = ['projects', 'batches', 'serials', 'assignments'],
} = {}) {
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
	const space = async (name: string, on = modules) => {
		const { id } = await prisma.space.create({
			data: { ...catalog, name, mode: 'business', modules: on },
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
	const booking = (
		type: string,
		productId: string,
		quantity: string,
		input: object = {}
	) => ({
		movementId: uuidv7(),
		spaceId,
		locationId: shelf,
		type,
		productId,
		quantity,
		...input,
	});
	const book = async (
		...[type, productId, quantity, input]: Parameters<typeof booking>
	) => {
		const sent = booking(type, productId, quantity, input);
		await ok(owner, BOOK, { input: sent });
		return sent;
	};
	const refused = async (
		...[type, productId, quantity, input]: Parameters<typeof booking>
	) =>
		reasonOf(
			await gql(owner, BOOK, {
				input: booking(type, productId, quantity, input),
			})
		);
	const project = (name: string, input: object = {}, auth: Auth = owner) =>
		ok<Project>(auth, CREATE, {
			spaceId,
			input: { id: uuidv7(), name, ...input },
		});
	const get = (id: string) => ok<Project>(owner, ONE, { spaceId, id });
	const setClosed = async (id: string, closed: boolean) =>
		ok<Project>(owner, CLOSE, {
			spaceId,
			id,
			closed,
			revision: (await get(id)).revision,
		});
	const materialOf = async (id: string, auth: Auth = owner, of = spaceId) => {
		const list = await ok<Material>(auth, MATERIAL, { spaceId: of, id });
		return {
			...list,
			material: list.material.map((m) => [m.product.name, m.quantity]),
		};
	};
	const partsOf = (id: string, productId: string, auth: Auth = owner) =>
		ok<Part[]>(auth, PARTS, { spaceId, id, productId });
	/// What the return dialog sends for a part.
	const back = (projectId: string, part: Part) => ({
		projectId,
		takenFromSpaceId: part.space.id,
		lotId: part.lot?.id,
		expiresOn: part.expiresOn,
		openedOn: part.openedOn,
	});
	const guest = async (role?: Role, { to = spaceId, name = '' } = {}) => {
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
	const file = (path: string, auth: Auth = owner, of = spaceId) =>
		app.inject({
			method: 'GET',
			url: `/api/v1/spaces/${of}/${path}`,
			headers: { authorization: `Bearer ${auth.token}` },
		});
	const lines = async (...args: Parameters<typeof file>) => {
		const res = await file(...args);
		expect(res.statusCode).toBe(200);
		return res.body
			.replace(/^\uFEFF/, '')
			.trim()
			.split('\r\n');
	};
	const stock = async (productId: string) =>
		(
			await prisma.stockItem.findMany({
				where: { productId, quantity: { not: 0 } },
				include: { lot: true },
				orderBy: [{ expiresOn: 'asc' }, { openedOn: 'asc' }],
			})
		).map((r) => ({
			at: r.locationId,
			lot: r.lot?.code ?? null,
			expiresOn: r.expiresOn?.toISOString().slice(0, 10) ?? null,
			openedOn: r.openedOn?.toISOString().slice(0, 10) ?? null,
			quantity: r.quantity.toString(),
		}));
	return {
		owner,
		organizationId,
		spaceId,
		shelf,
		space,
		product,
		booking,
		book,
		refused,
		project,
		get,
		setClosed,
		materialOf,
		partsOf,
		back,
		guest,
		file,
		lines,
		stock,
	};
}

describe('withdrawing on a project', () => {
	it('puts the material on its list and starts it', async () => {
		const t = await setup();
		const cable = await t.product('Kabel', { baseUnit: 'm' });
		await t.book('receive', cable, '100');
		const { id } = await t.project('Neubau', { number: 'P-1' });
		expect(await t.get(id)).toMatchObject({
			status: 'planned',
			lastWithdrawalAt: null,
		});
		await t.book('consume', cable, '30', { projectId: id });
		await t.book('consume', cable, '5', { projectId: id });
		await t.book('consume', cable, '7');
		expect(await t.materialOf(id)).toEqual({
			material: [['Kabel', '35']],
			hasMore: false,
			elsewhere: false,
		});
		const now = await t.get(id);
		// Whoever has the form open is not stopped by a withdrawal.
		expect(now).toMatchObject({ status: 'running', revision: 1 });
		expect(now.lastWithdrawalAt).not.toBeNull();
	});

	it('counts once however often it is sent, and only with the same project', async () => {
		const t = await setup();
		const cable = await t.product('Kabel');
		await t.book('receive', cable, '100');
		const [a, b] = [await t.project('A'), await t.project('B')];
		const input = await t.book('consume', cable, '30', { projectId: a.id });
		const again = await ok<{ movement: { project: object } }>(
			t.owner,
			BOOK,
			{ input }
		);
		expect(again.movement.project).toEqual({
			id: a.id,
			name: 'A',
			number: null,
		});
		for (const projectId of [b.id, null])
			expect(
				reasonOf(
					await gql(t.owner, BOOK, { input: { ...input, projectId } })
				)
			).toBe('VALIDATION');
		expect((await t.materialOf(a.id)).material).toEqual([['Kabel', '30']]);
		expect((await t.materialOf(b.id)).material).toEqual([]);
	});

	it('works over several batches and by device', async () => {
		const t = await setup();
		const glue = await t.product('Kleber', { tracking: 'batch' });
		const drill = await t.product('Bohrer', { tracking: 'serial' });
		await t.book('receive', glue, '4', {
			lotCode: 'L1',
			expiresOn: '2099-03-01',
		});
		await t.book('receive', glue, '6', {
			lotCode: 'L2',
			expiresOn: '2099-06-01',
		});
		await t.book('receive', drill, '3', { lotCodes: ['S1', 'S2', 'S3'] });
		const { id } = await t.project('Neubau');
		await t.book('consume', glue, '7', { projectId: id });
		const lots = await prisma.lot.findMany({
			where: { code: { in: ['S1', 'S3'] } },
		});
		await t.book('consume', drill, '2', {
			projectId: id,
			lotIds: lots.map((l) => l.id),
		});
		expect((await t.materialOf(id)).material).toEqual([
			['Bohrer', '2'],
			['Kleber', '7'],
		]);
		expect(
			(await t.partsOf(id, glue)).map((p) => [
				p.lot?.code,
				p.expiresOn,
				p.quantity,
			])
		).toEqual([
			['L1', '2099-03-01', '4'],
			['L2', '2099-06-01', '3'],
		]);
		expect(
			(await t.partsOf(id, drill)).map((p) => p.lot?.code).sort()
		).toEqual(['S1', 'S3']);
	});

	it('is refused once the project is closed, unless it was made before', async () => {
		const t = await setup();
		const cable = await t.product('Kabel');
		await t.book('receive', cable, '100', { occurredAt: at(-120) });
		const { id } = await t.project('Neubau');
		await t.setClosed(id, true);
		const on = { projectId: id };
		expect(await t.refused('consume', cable, '1', on)).toBe(
			'PROJECT_CLOSED'
		);
		expect(
			await t.refused('consume', cable, '1', {
				...on,
				occurredAt: at(1),
			})
		).toBe('PROJECT_CLOSED');
		await t.book('consume', cable, '3', { ...on, occurredAt: at(-60) });
		expect((await t.materialOf(id)).material).toEqual([['Kabel', '3']]);
		expect(await t.get(id)).toMatchObject({ status: 'closed' });
		// Opened again it goes on where it was.
		expect(await t.setClosed(id, false)).toMatchObject({
			status: 'running',
		});
		await t.book('consume', cable, '1', on);
	});

	it('uses the clock of the phone as other late bookings do', async () => {
		const t = await setup();
		const cable = await t.product('Kabel');
		await t.book('receive', cable, '100', { occurredAt: at(-300) });
		const { id } = await t.project('Neubau');
		await t.setClosed(id, true);
		// The clock is two hours late: it was booked a moment ago.
		expect(
			await t.refused('consume', cable, '1', {
				projectId: id,
				occurredAt: at(-120),
				sentAt: at(-120),
			})
		).toBe('PROJECT_CLOSED');
	});

	it.each(['consume', 'receive'])(
		'%s refuses an empty project',
		async (type) => {
			const t = await setup();
			const cable = await t.product('Kabel');
			await t.book('receive', cable, '5');
			expect(await t.refused(type, cable, '1', { projectId: '' })).toBe(
				'VALIDATION'
			);
			expect(await t.stock(cable)).toMatchObject([{ quantity: '5' }]);
		}
	);

	it('needs a project of the catalog and one of the types', async () => {
		const t = await setup();
		const cable = await t.product('Kabel');
		await t.book('receive', cable, '100');
		const { id } = await t.project('Neubau');
		const stranger = await t.guest();
		const theirs = await prisma.space.create({
			data: {
				ownerUserId: stranger.userId,
				name: 'Fremd',
				mode: 'business',
				modules: ['projects'],
			},
		});
		const foreign = await ok<Project>(stranger, CREATE, {
			spaceId: theirs.id,
			input: { id: uuidv7(), name: 'Fremd' },
		});
		for (const projectId of [foreign.id, uuidv7()])
			expect(await t.refused('consume', cable, '1', { projectId })).toBe(
				'PROJECT_GONE'
			);
		for (const type of ['adjust', 'empty'])
			expect(await t.refused(type, cable, '1', { projectId: id })).toBe(
				'VALIDATION'
			);
		expect(
			await t.refused('consume', cable, '1', {
				projectId: id,
				takenFromSpaceId: t.spaceId,
			})
		).toBe('VALIDATION');
	});
});

describe('bringing back what is left over', () => {
	it('takes it off the list and is no goods receipt', async () => {
		const t = await setup();
		const cable = await t.product('Kabel');
		await t.book('receive', cable, '100');
		const { id } = await t.project('Neubau');
		await t.book('consume', cable, '30', { projectId: id });
		const input = t.booking('receive', cable, '12.5', { projectId: id });
		for (let i = 0; i < 2; i++)
			expect(await ok(t.owner, BOOK, { input })).toEqual({
				movement: {
					id: input.movementId,
					type: 'receive',
					unitPrice: null,
					receipt: null,
					project: { id, name: 'Neubau', number: null },
				},
			});
		expect((await t.materialOf(id)).material).toEqual([['Kabel', '17.5']]);
		expect(await t.stock(cable)).toMatchObject([{ quantity: '82.5' }]);
		expect(
			await t.refused('receive', cable, '17.6', { projectId: id })
		).toBe('NOT_ON_PROJECT');
		await t.book('receive', cable, '17.5', { projectId: id });
		expect((await t.materialOf(id)).material).toEqual([]);
		expect(await t.partsOf(id, cable)).toEqual([]);
	});

	it('never brings back more than is out, also at the same time', async () => {
		const t = await setup();
		const van = await t.space('Transporter');
		const cable = await t.product('Kabel');
		await t.book('receive', cable, '10');
		const { id } = await t.project('Neubau');
		await t.book('consume', cable, '6', { projectId: id });
		const back = { projectId: id, takenFromSpaceId: t.spaceId };
		const answers = await Promise.all([
			t.refused('receive', cable, '4', back),
			t.refused('receive', cable, '4', {
				...back,
				spaceId: van.id,
				locationId: van.shelf,
			}),
		]);
		expect(answers.filter(Boolean)).toEqual(['NOT_ON_PROJECT']);
		expect((await t.materialOf(id)).material).toEqual([['Kabel', '2']]);
	});

	it.each(['a return into another space', 'deleting that space'])(
		'%s does not fail a withdrawal beside it',
		async (what) => {
			const t = await setup();
			const cable = await t.product('Kabel');
			await t.book('receive', cable, '1000');
			const { id: projectId } = await t.project('Neubau');
			await t.book('consume', cable, '100', { projectId });
			const errors: unknown[] = [];
			for (let round = 0; round < 20; round++) {
				const van = await t.space(`Transporter ${round}`);
				const back = t.booking('receive', cable, '1', {
					projectId,
					takenFromSpaceId: t.spaceId,
					spaceId: van.id,
					locationId: van.shelf,
				});
				const deleting = what.startsWith('deleting');
				if (deleting) await ok(t.owner, BOOK, { input: back });
				const answers = await Promise.all([
					deleting
						? gql(
								t.owner,
								`mutation ($id: ID!) { deleteSpace(id: $id) }`,
								{ id: van.id }
							)
						: gql(t.owner, BOOK, { input: back }),
					...[1, 2, 3].map(() =>
						gql(t.owner, BOOK, {
							input: t.booking('consume', cable, '1'),
						})
					),
				]);
				errors.push(...answers.map(reasonOf).filter(Boolean));
			}
			expect(errors).toEqual([]);
			expect((await t.materialOf(projectId)).material).toEqual([
				['Kabel', '80'],
			]);
		},
		120_000
	);

	it('keeps batch, best-before date and opening day', async () => {
		const t = await setup();
		const glue = await t.product('Kleber', { tracking: 'batch' });
		await t.book('receive', glue, '4', {
			lotCode: 'L1',
			expiresOn: '2099-03-01',
		});
		await t.book('receive', glue, '6', {
			lotCode: 'L2',
			expiresOn: '2099-06-01',
		});
		const row = await prisma.stockItem.findFirstOrThrow({
			where: { lot: { code: 'L1' } },
		});
		await t.book('open', glue, '1', {
			stockItemId: row.id,
			openedOn: '2026-01-05',
			expiresOn: '2099-02-01',
		});
		const { id } = await t.project('Neubau');
		await t.book('consume', glue, '9', { projectId: id });
		const parts = await t.partsOf(id, glue);
		expect(
			parts.map((p) => [p.lot?.code, p.expiresOn, p.openedOn, p.quantity])
		).toEqual([
			['L1', '2099-02-01', '2026-01-05', '1'],
			['L1', '2099-03-01', null, '3'],
			['L2', '2099-06-01', null, '5'],
		]);
		for (const part of parts)
			await t.book('receive', glue, '1', t.back(id, part));
		expect(await t.stock(glue)).toMatchObject([
			{
				lot: 'L1',
				expiresOn: '2099-02-01',
				openedOn: '2026-01-05',
				quantity: '1',
			},
			{ lot: 'L1', expiresOn: '2099-03-01', quantity: '1' },
			{ lot: 'L2', expiresOn: '2099-06-01', quantity: '2' },
		]);
		// Of the opened pack nothing is out any more, and of no other day.
		for (const part of [
			parts[0]!,
			{ ...parts[1]!, expiresOn: '2099-04-01' },
			{ ...parts[1]!, lot: null },
		])
			expect(
				await t.refused('receive', glue, '1', t.back(id, part))
			).toBe('NOT_ON_PROJECT');
		expect((await t.materialOf(id)).material).toEqual([['Kleber', '6']]);
	});

	it('brings a device back once', async () => {
		const t = await setup();
		const drill = await t.product('Bohrer', { tracking: 'serial' });
		await t.book('receive', drill, '2', { lotCodes: ['S1', 'S2'] });
		const { id } = await t.project('Neubau');
		await t.book('consume', drill, '2', { projectId: id });
		const [first] = await t.partsOf(id, drill);
		await t.book('receive', drill, '1', t.back(id, first!));
		expect(await t.refused('receive', drill, '1', t.back(id, first!))).toBe(
			'NOT_ON_PROJECT'
		);
		expect(await t.stock(drill)).toMatchObject([
			{ lot: first!.lot!.code, quantity: '1' },
		]);
		expect(await t.partsOf(id, drill)).toHaveLength(1);
	});

	it('of a device received without the project meanwhile needs it out of stock', async () => {
		const t = await setup();
		const drill = await t.product('Bohrer', { tracking: 'serial' });
		await t.book('receive', drill, '1', { lotCodes: ['SN-1'] });
		const { id } = await t.project('Neubau');
		const [device] = await prisma.lot.findMany();
		const one = { lotIds: [device!.id] };
		await t.book('consume', drill, '1', { ...one, projectId: id });
		const [part] = await t.partsOf(id, drill);
		await t.book('receive', drill, '1', { lotCodes: ['SN-1'] });
		const back = () => t.booking('receive', drill, '1', t.back(id, part!));
		expect(reasonOf(await gql(t.owner, BOOK, { input: back() }))).toBe(
			'SERIAL_IN_STOCK'
		);
		await t.book('consume', drill, '1', one);
		await ok(t.owner, BOOK, { input: back() });
		expect((await t.materialOf(id)).material).toEqual([]);
		expect(await t.stock(drill)).toMatchObject([{ quantity: '1' }]);
	});

	it('goes into another space, also one that never had the batch', async () => {
		const t = await setup();
		const van = await t.space('Transporter', []);
		const glue = await t.product('Kleber', { tracking: 'batch' });
		await t.book('receive', glue, '10', { lotCode: 'L1' });
		const { id } = await t.project('Neubau');
		await t.book('consume', glue, '6', { projectId: id });
		const [part] = await t.partsOf(id, glue);
		// Without the space it was taken from, the van gave nothing.
		const there = { spaceId: van.id, locationId: van.shelf };
		expect(
			await t.refused('receive', glue, '2', {
				...t.back(id, part!),
				...there,
				takenFromSpaceId: undefined,
			})
		).toBe('NOT_ON_PROJECT');
		await t.book('receive', glue, '2', { ...t.back(id, part!), ...there });
		expect((await t.materialOf(id)).material).toEqual([['Kleber', '4']]);
		expect((await t.stock(glue)).map((r) => [r.at, r.quantity])).toEqual(
			expect.arrayContaining([
				[t.shelf, '4'],
				[van.shelf, '2'],
			])
		);
	});

	it('works on a closed project and after the module went', async () => {
		const t = await setup();
		const cable = await t.product('Kabel');
		await t.book('receive', cable, '10');
		const { id } = await t.project('Neubau');
		await t.book('consume', cable, '6', { projectId: id });
		await t.setClosed(id, true);
		await t.book('receive', cable, '1', { projectId: id });
		await prisma.space.update({
			where: { id: t.spaceId },
			data: { modules: [] },
		});
		await t.book('receive', cable, '1', { projectId: id });
		expect((await t.materialOf(id)).material).toEqual([['Kabel', '4']]);
		expect(await t.get(id)).toMatchObject({ status: 'closed' });
	});

	it('names a product and nothing of a goods receipt', async () => {
		const t = await setup();
		const glue = await t.product('Kleber', { tracking: 'batch' });
		await t.book('receive', glue, '10', { lotCode: 'L1' });
		const { id } = await t.project('Neubau');
		await t.book('consume', glue, '6', { projectId: id });
		for (const input of [
			{ lotCode: 'L1' },
			{ lotCodes: ['L1'] },
			{ productId: null, productName: 'Kleber' },
			{ productId: null, code: '4006381333931' },
			{ code: '4006381333931' },
			{ supplierId: uuidv7() },
		])
			expect(
				await t.refused('receive', glue, '1', {
					projectId: id,
					...input,
				})
			).toBe('VALIDATION');
		// As before for a receipt that is none of a project.
		expect(
			await t.refused('receive', glue, '1', { openedOn: '2026-01-05' })
		).toBe('VALIDATION');
	});
});

describe('the material list', () => {
	it('is over all spaces the reader sees and says when there is more', async () => {
		const t = await setup();
		const van = await t.space('Transporter');
		const [cable, box] = [
			await t.product('Kabel'),
			await t.product('Dose'),
		];
		const there = { spaceId: van.id, locationId: van.shelf };
		await t.book('receive', cable, '10');
		await t.book('receive', cable, '10', there);
		await t.book('receive', box, '10', there);
		const { id } = await t.project('Neubau');
		await t.book('consume', cable, '4', { projectId: id });
		await t.book('consume', cable, '3', { ...there, projectId: id });
		await t.book('consume', box, '2', { ...there, projectId: id });
		expect(await t.materialOf(id)).toMatchObject({
			material: [
				['Dose', '2'],
				['Kabel', '7'],
			],
			elsewhere: false,
		});
		const viewer = await t.guest('viewer');
		expect(await t.materialOf(id, viewer)).toEqual({
			material: [['Kabel', '4']],
			hasMore: false,
			elsewhere: true,
		});
		expect(await t.partsOf(id, cable, viewer)).toMatchObject([
			{ space: { id: t.spaceId }, quantity: '4' },
		]);
		// Everything from there came back, so there is nothing to tell.
		await t.book('receive', cable, '3', { ...there, projectId: id });
		await t.book('receive', box, '2', { ...there, projectId: id });
		expect((await t.materialOf(id, viewer)).elsewhere).toBe(false);
	});

	it('names the last withdrawal and comes in pages', async () => {
		const t = await setup();
		const member = await t.guest('member');
		const { id } = await t.project('Neubau');
		for (const name of ['A', 'B', 'C']) {
			const productId = await t.product(name);
			await t.book('receive', productId, '10', { occurredAt: at(-90) });
			await t.book('consume', productId, '1', {
				projectId: id,
				occurredAt: at(-10),
			});
			await ok(member, BOOK, {
				input: t.booking('consume', productId, '1', {
					projectId: id,
					occurredAt: at(-60),
				}),
			});
		}
		const page = (skip: number) =>
			ok<Material>(t.owner, MATERIAL, {
				spaceId: t.spaceId,
				id,
				take: 2,
				skip,
			});
		const first = await page(0);
		expect(first.material.map((m) => m.product.name)).toEqual(['A', 'B']);
		expect(first.hasMore).toBe(true);
		expect(first.material[0]!.lastWithdrawal.user.id).toBe(t.owner.userId);
		const last = await page(2);
		expect(last.material.map((m) => m.product.name)).toEqual(['C']);
		expect(last.hasMore).toBe(false);
		for (const wrong of [{ take: 0 }, { take: 201 }, { skip: -1 }])
			expect(
				reasonOf(
					await gql(t.owner, MATERIAL, {
						spaceId: t.spaceId,
						id,
						...wrong,
					})
				)
			).toBe('VALIDATION');
	});

	it('moves with a product that is merged into another', async () => {
		const t = await setup();
		const keep = await t.product('Kabel', { tracking: 'batch' });
		const drop = await t.product('Kabl', { tracking: 'batch' });
		await t.book('receive', keep, '10', { lotCode: 'L1' });
		await t.book('receive', drop, '10', { lotCode: 'L1' });
		const { id } = await t.project('Neubau');
		await t.book('consume', keep, '1', { projectId: id });
		await t.book('consume', drop, '2', { projectId: id });
		const [old] = await t.partsOf(id, drop);
		await ok(t.owner, MERGE, {
			spaceId: t.spaceId,
			keepId: keep,
			dropId: drop,
		});
		expect((await t.materialOf(id)).material).toEqual([['Kabel', '3']]);
		// Also what a phone queued before the merge.
		await t.book('receive', drop, '3', t.back(id, old!));
		expect((await t.materialOf(id)).material).toEqual([]);
	});

	const removeSpace = (auth: Auth, id: string) =>
		ok(auth, `mutation ($id: ID!) { deleteSpace(id: $id) }`, { id });
	/// 5 taken from the store, 2 of them brought back into the van.
	async function broughtElsewhere(org = false) {
		const t = await setup({ org });
		const van = await t.space('Transporter');
		const glue = await t.product('Kleber', { tracking: 'batch' });
		await t.book('receive', glue, '10', {
			lotCode: 'L1',
			expiresOn: '2099-03-01',
		});
		const { id } = await t.project('Neubau');
		await t.book('consume', glue, '5', { projectId: id });
		const [part] = await t.partsOf(id, glue);
		const back = (quantity: string, input: object = {}) =>
			t.booking('receive', glue, quantity, {
				...t.back(id, part!),
				...input,
			});
		const there = { spaceId: van.id, locationId: van.shelf };
		await ok(t.owner, BOOK, { input: back('2', there) });
		return { ...t, van, glue, id, back, there };
	}

	it('does not grow when the space goes that something came back to', async () => {
		const t = await broughtElsewhere();
		const inStore = () =>
			prisma.movement.findMany({
				where: { spaceId: t.spaceId },
				orderBy: { seq: 'asc' },
			});
		const before = await inStore();
		await removeSpace(t.owner, t.van.id);
		expect((await t.materialOf(t.id)).material).toEqual([['Kleber', '3']]);
		expect(await t.partsOf(t.id, t.glue)).toMatchObject([
			{ quantity: '3', expiresOn: '2099-03-01', lot: { code: 'L1' } },
		]);
		// The store never had it: no booking of its own, no stock.
		expect(await inStore()).toEqual(before);
		expect(await t.stock(t.glue)).toMatchObject([{ quantity: '5' }]);
		expect(reasonOf(await gql(t.owner, BOOK, { input: t.back('4') }))).toBe(
			'NOT_ON_PROJECT'
		);
		await ok(t.owner, BOOK, { input: t.back('3') });
		expect(await t.materialOf(t.id)).toEqual({
			material: [],
			hasMore: false,
			elsewhere: false,
		});
		expect(await t.stock(t.glue)).toMatchObject([{ quantity: '8' }]);
	});

	it('says nothing of other spaces when all of it came back to one that went', async () => {
		const t = await broughtElsewhere();
		await ok(t.owner, BOOK, { input: t.back('3', t.there) });
		await removeSpace(t.owner, t.van.id);
		const other = await t.space('Büro');
		const guest = await t.guest('viewer', { to: other.id });
		expect(await t.materialOf(t.id, guest, other.id)).toMatchObject({
			material: [],
			elsewhere: false,
		});
	});

	it('is kept once more when the same request goes to another space that is deleted, too', async () => {
		const t = await broughtElsewhere();
		const movementId = uuidv7();
		for (const name of ['Büro', 'Halle']) {
			const space = await t.space(name);
			const there = { spaceId: space.id, locationId: space.shelf };
			await ok(t.owner, BOOK, {
				input: { ...t.back('1', there), movementId },
			});
			await removeSpace(t.owner, space.id);
		}
		expect((await t.materialOf(t.id)).material).toEqual([['Kleber', '1']]);
	});

	it('stays off also when it came back in the moment before', async () => {
		const t = await broughtElsewhere();
		// What the deletion reads before it holds the lock.
		const read = vi
			.spyOn(prisma.movement, 'findMany')
			.mockResolvedValueOnce([]);
		await removeSpace(t.owner, t.van.id);
		expect(read).toHaveBeenCalled();
		read.mockRestore();
		expect((await t.materialOf(t.id)).material).toEqual([['Kleber', '3']]);
	});

	it('keeps what came back to a space that went when products are merged', async () => {
		const t = await broughtElsewhere();
		const keep = await t.product('Montagekleber', { tracking: 'batch' });
		await t.book('receive', keep, '1', { lotCode: 'L1' });
		await removeSpace(t.owner, t.van.id);
		await ok(t.owner, MERGE, {
			spaceId: t.spaceId,
			keepId: keep,
			dropId: t.glue,
		});
		expect((await t.materialOf(t.id)).material).toEqual([
			['Montagekleber', '3'],
		]);
		expect(await t.partsOf(t.id, keep)).toMatchObject([{ quantity: '3' }]);
	});

	it.each(['origin first', 'target first'])(
		'is empty when both spaces go, %s, and the organization can go, too',
		async (order) => {
			const t = await broughtElsewhere(true);
			const other = await t.space('Büro');
			const ids = [t.spaceId, t.van.id];
			if (order === 'target first') ids.reverse();
			for (const id of ids) await removeSpace(t.owner, id);
			expect(await t.materialOf(t.id, t.owner, other.id)).toEqual({
				material: [],
				hasMore: false,
				elsewhere: false,
			});
			await removeSpace(t.owner, other.id);
			const res = await app.inject({
				method: 'POST',
				url: '/api/auth/organization/delete',
				headers: { authorization: `Bearer ${t.owner.token}` },
				payload: { organizationId: t.organizationId },
			});
			expect(res.statusCode).toBe(200);
			expect(await prisma.project.count()).toBe(0);
		}
	);

	it('of a deleted product stays', async () => {
		const t = await setup();
		const cable = await t.product('Kabel');
		await t.book('receive', cable, '2');
		const { id } = await t.project('Neubau');
		await t.book('consume', cable, '2', { projectId: id });
		await prisma.product.update({
			where: { id: cable },
			data: { deletedAt: new Date() },
		});
		expect((await t.materialOf(id)).material).toEqual([['Kabel', '2']]);
	});

	it('goes with the space it came from', async () => {
		const t = await setup();
		const van = await t.space('Transporter');
		const cable = await t.product('Kabel');
		const there = { spaceId: van.id, locationId: van.shelf };
		await t.book('receive', cable, '10', there);
		const { id } = await t.project('Neubau');
		await t.book('consume', cable, '5', { ...there, projectId: id });
		await t.book('receive', cable, '2', {
			projectId: id,
			takenFromSpaceId: van.id,
		});
		await ok(t.owner, `mutation ($id: ID!) { deleteSpace(id: $id) }`, {
			id: van.id,
		});
		expect(await t.materialOf(id)).toEqual({
			material: [],
			hasMore: false,
			elsewhere: false,
		});
		expect(await t.stock(cable)).toMatchObject([{ quantity: '2' }]);
	});
});

describe('a device handed out for a project', () => {
	it('is shown there and is no material', async () => {
		const t = await setup();
		const drill = await t.product('Bohrer', { tracking: 'serial' });
		await t.book('receive', drill, '1', { lotCode: 'S1' });
		const lot = await prisma.lot.findFirstOrThrow();
		const { id } = await t.project('Neubau');
		const input = {
			id: uuidv7(),
			spaceId: t.spaceId,
			lotId: lot.id,
			personName: 'Milan',
			projectId: id,
		};
		for (let i = 0; i < 2; i++)
			expect(await ok(t.owner, ISSUE, { input })).toEqual({
				id: input.id,
				project: { id },
			});
		expect(
			reasonOf(
				await gql(t.owner, ISSUE, {
					input: { ...input, projectId: null },
				})
			)
		).toBe('VALIDATION');
		const of = { spaceId: t.spaceId, id };
		expect(await ok(t.owner, DEVICES, of)).toEqual({
			assignments: [
				{
					lot: { code: 'S1' },
					person: { name: 'Milan' },
					project: { name: 'Neubau' },
				},
			],
			hasMore: false,
			elsewhere: false,
		});
		expect((await t.materialOf(id)).material).toEqual([]);
		expect(await t.get(id)).toMatchObject({ status: 'planned' });
		expect((await t.lines('export/assignments.csv?locale=de'))[1]).toMatch(
			/;Neubau$/
		);
		await ok(t.owner, RETURN, {
			input: {
				movementId: uuidv7(),
				spaceId: t.spaceId,
				assignmentId: input.id,
				locationId: t.shelf,
			},
		});
		expect(await ok(t.owner, DEVICES, of)).toMatchObject({
			assignments: [],
		});
		expect((await t.materialOf(id)).material).toEqual([]);
	});

	it('is refused for a closed project, unless it was before', async () => {
		const t = await setup();
		const drill = await t.product('Bohrer', { tracking: 'serial' });
		await t.book('receive', drill, '1', {
			lotCode: 'S1',
			occurredAt: at(-60),
		});
		const lot = await prisma.lot.findFirstOrThrow();
		const { id } = await t.project('Neubau');
		await t.setClosed(id, true);
		const issue = (more: object) =>
			gql(t.owner, ISSUE, {
				input: {
					id: uuidv7(),
					spaceId: t.spaceId,
					lotId: lot.id,
					personName: 'Milan',
					projectId: id,
					...more,
				},
			});
		expect(reasonOf(await issue({}))).toBe('PROJECT_CLOSED');
		expect(reasonOf(await issue({ occurredAt: at(-30) }))).toBeUndefined();
	});
});

describe('projects', () => {
	it('are created once', async () => {
		const t = await setup();
		const input = {
			id: uuidv7(),
			name: ' Neubau ',
			number: 'P-1',
			customer: 'Bau Petersen',
			note: '',
		};
		const create = (more: object = {}) =>
			gql(t.owner, CREATE, {
				spaceId: t.spaceId,
				input: { ...input, ...more },
			});
		for (let i = 0; i < 2; i++)
			expect((await create()).data!.createProject).toMatchObject({
				id: input.id,
				name: 'Neubau',
				number: 'P-1',
				customer: 'Bau Petersen',
				note: null,
				status: 'planned',
			});
		expect(reasonOf(await create({ customer: null }))).toBe(
			'PROJECT_STORED'
		);
		expect(await prisma.auditEvent.count()).toBe(1);
		for (const wrong of [
			{ id: 'x' },
			{ id: uuidv7(), name: ' ' },
			{ id: uuidv7(), name: 'x'.repeat(256) },
			{ id: uuidv7(), number: 'x'.repeat(65) },
			{ id: uuidv7(), number: null, note: 'x'.repeat(1001) },
		])
			expect(reasonOf(await create(wrong))).toBe('VALIDATION');
	});

	it('are given again for the same request with the module off, too', async () => {
		const t = await setup();
		const member = await t.guest('member');
		const input = { id: uuidv7(), name: 'Neubau', note: 'x' };
		const create = (of: object = input, auth = member) =>
			gql(auth, CREATE, { spaceId: t.spaceId, input: of });
		const first = (await create()).data!.createProject;
		expect(first).toMatchObject(input);
		await prisma.space.updateMany({ data: { modules: [] } });
		expect((await create()).data!.createProject).toEqual(first);
		expect(reasonOf(await create({ ...input, id: uuidv7() }))).toBe(
			'MODULE_OFF'
		);
		// Nobody else gets it, nor its creator without the rights.
		expect(reasonOf(await create(input, t.owner))).toBe('PROJECT_STORED');
		await prisma.spaceGrant.updateMany({
			where: { userId: member.userId },
			data: { role: 'viewer' },
		});
		expect(reasonOf(await create())).toBe('A-FORBIDDEN');
		expect(await prisma.project.count()).toBe(1);
	});

	it('have a number of their own in the catalog', async () => {
		const t = await setup();
		const a = await t.project('A', { number: 'P-1' });
		const b = await t.project('B');
		await t.project('C');
		const taken = await gql(t.owner, CREATE, {
			spaceId: t.spaceId,
			input: { id: uuidv7(), name: 'D', number: 'p-1' },
		});
		expect(reasonOf(taken)).toBe('PROJECT_NUMBER_TAKEN');
		const update = (id: string, revision: number, input: object) =>
			gql(t.owner, UPDATE, {
				spaceId: t.spaceId,
				id,
				input: { revision, ...input },
			});
		expect(reasonOf(await update(b.id, 1, { number: 'P-1' }))).toBe(
			'PROJECT_NUMBER_TAKEN'
		);
		// Only the case of its own.
		expect(
			reasonOf(await update(a.id, 1, { number: 'p-1' }))
		).toBeUndefined();
	});

	it('are not overwritten by who saw an older state', async () => {
		const t = await setup();
		const { id } = await t.project('A', { customer: 'Meier' });
		const update = (revision: number, input: object) =>
			gql(t.owner, UPDATE, {
				spaceId: t.spaceId,
				id,
				input: { revision, ...input },
			});
		expect((await update(1, { name: 'B' })).data!.updateProject).toEqual(
			expect.objectContaining({
				name: 'B',
				customer: 'Meier',
				revision: 2,
			})
		);
		// The retry after a lost answer.
		expect((await update(1, { name: 'B' })).data!.updateProject).toEqual(
			expect.objectContaining({ revision: 2 })
		);
		const late = await update(1, { name: 'C' });
		expect(late.errors![0]!.extensions).toMatchObject({
			code: 'CONFLICT',
			current: { name: 'B', revision: 2 },
		});
		const close = (revision: number, closed = true) =>
			gql(t.owner, CLOSE, { spaceId: t.spaceId, id, closed, revision });
		expect(reasonOf(await close(1))).toBe('CONFLICT');
		for (let i = 0; i < 2; i++)
			expect((await close(2)).data!.setProjectClosed).toMatchObject({
				status: 'closed',
				revision: 3,
			});
		expect((await close(3, false)).data!.setProjectClosed).toMatchObject({
			status: 'planned',
		});
		const log = await prisma.auditEvent.findMany({
			where: { targetKind: 'project' },
			orderBy: { id: 'asc' },
		});
		expect(log.map((e) => e.action)).toEqual([
			'create',
			'update',
			'close',
			'reopen',
		]);
		expect(log[1]).toMatchObject({
			scope: `u:${t.owner.userId}`,
			before: { name: 'A' },
			after: { name: 'B' },
		});
		const { entries } = await ok<{
			entries: { changed: string; what: string[] }[];
		}>(
			t.owner,
			`query ($spaceId: ID!) { auditLog(spaceId: $spaceId) { entries { changed what } } }`,
			{ spaceId: t.spaceId }
		);
		expect(entries).toContainEqual({
			changed: 'B',
			what: ['Projekt abgeschlossen'],
		});
	});

	it('are deleted only while nothing was booked on them', async () => {
		const t = await setup();
		const cable = await t.product('Kabel');
		await t.book('receive', cable, '10');
		const [a, b] = [await t.project('A'), await t.project('B')];
		await t.book('consume', cable, '1', { projectId: a.id });
		await t.book('receive', cable, '1', { projectId: a.id });
		const remove = (id: string, revision = 1) =>
			gql(t.owner, DELETE, { spaceId: t.spaceId, id, revision });
		expect(reasonOf(await remove(a.id))).toBe('PROJECT_USED');
		expect(reasonOf(await remove(b.id, 2))).toBe('CONFLICT');
		expect(reasonOf(await remove(b.id))).toBeUndefined();
		expect(reasonOf(await remove(b.id))).toBe('NOT_FOUND');
	});

	it('are found by name, number and customer, and by status', async () => {
		const t = await setup();
		const cable = await t.product('Kabel');
		await t.book('receive', cable, '10');
		const a = await t.project('Neubau', { customer: 'Petersen' });
		const b = await t.project('Praxis', { number: 'P-121' });
		const c = await t.project('Halle');
		await t.setClosed(c.id, true);
		const list = async (args: object = {}) => {
			const found = await ok<{
				projects: Project[];
				hasMore: boolean;
				lastUsed: { id: string } | null;
			}>(t.owner, LIST, { spaceId: t.spaceId, ...args });
			return { ...found, projects: found.projects.map((p) => p.name) };
		};
		const names = async (args: object) => (await list(args)).projects;
		expect((await names({})).sort()).toEqual(['Halle', 'Neubau', 'Praxis']);
		expect(await names({ search: 'peters' })).toEqual(['Neubau']);
		expect(await names({ search: 'p-121' })).toEqual(['Praxis']);
		expect(await names({ search: 'hall' })).toEqual(['Halle']);
		expect(await names({ status: ['closed'] })).toEqual(['Halle']);
		expect(await list({ take: 2 })).toMatchObject({ hasMore: true });
		expect(await names({ take: 2, skip: 2 })).toHaveLength(1);
		expect((await list()).lastUsed).toBeNull();
		await t.book('consume', cable, '1', { projectId: b.id });
		await t.book('consume', cable, '1', { projectId: a.id });
		await t.book('consume', cable, '1');
		expect((await list()).lastUsed).toEqual({ id: a.id });
		await t.setClosed(a.id, true);
		expect((await list()).lastUsed).toBeNull();
	});

	it('do not hold up deleting the organization', async () => {
		const t = await setup({ org: true });
		await t.project('A');
		await prisma.space.deleteMany();
		const res = await app.inject({
			method: 'POST',
			url: '/api/auth/organization/delete',
			headers: { authorization: `Bearer ${t.owner.token}` },
			payload: { organizationId: t.organizationId },
		});
		expect(res.statusCode).toBe(200);
		expect(await prisma.project.count()).toBe(0);
	});
});

describe('access', () => {
	it.each([false, true])(
		'viewers read, members create and close, managers delete, strangers find nothing (organization: %s)',
		async (org) => {
			const t = await setup({ org });
			const cable = await t.product('Kabel');
			await t.book('receive', cable, '10');
			const { id } = await t.project('A');
			await t.book('consume', cable, '4', { projectId: id });
			const of = { spaceId: t.spaceId, id };
			const reads: [string, object][] = [
				[LIST, of],
				[ONE, of],
				[MATERIAL, of],
				[PARTS, { ...of, productId: cable }],
				[DEVICES, of],
			];
			const writes = (): [string, object][] => [
				[
					CREATE,
					{ ...of, input: { id: uuidv7(), name: randomUUID() } },
				],
				[UPDATE, { ...of, input: { revision: 1, name: 'A' } }],
				[CLOSE, { ...of, closed: false, revision: 1 }],
				[
					BOOK,
					{
						input: t.booking('consume', cable, '1', {
							projectId: id,
						}),
					},
				],
				[
					BOOK,
					{
						input: t.booking('receive', cable, '1', {
							projectId: id,
						}),
					},
				],
			];
			const codes = async (auth: Auth, calls: [string, object][]) => {
				const found = [];
				for (const [query, variables] of calls)
					found.push(reasonOf(await gql(auth, query, variables)));
				return [...new Set(found)];
			};
			const files = async (auth: Auth) =>
				Promise.all(
					['csv', 'pdf'].map(
						async (type) =>
							(
								await t.file(
									`projects/${id}/material.${type}`,
									auth
								)
							).statusCode
					)
				);
			const [viewer, member, manager, stranger] = [
				await t.guest('viewer'),
				await t.guest('member'),
				await t.guest('manager'),
				await t.guest(),
			];
			for (const auth of [viewer, member, manager]) {
				expect(await codes(auth, reads)).toEqual([undefined]);
				expect(await files(auth)).toEqual([200, 200]);
			}
			expect(await codes(viewer, writes())).toEqual(['A-FORBIDDEN']);
			expect(await codes(member, writes())).toEqual([undefined]);
			expect(await codes(manager, writes())).toEqual([undefined]);
			expect(await codes(stranger, [...reads, ...writes()])).toEqual([
				'NOT_FOUND',
			]);
			expect(await files(stranger)).toEqual([404, 404]);
			const empty = await t.project('B');
			const remove = (auth: Auth) =>
				gql(auth, DELETE, { ...of, id: empty.id, revision: 1 });
			expect(reasonOf(await remove(viewer))).toBe('A-FORBIDDEN');
			expect(reasonOf(await remove(member))).toBe('A-FORBIDDEN');
			expect(reasonOf(await remove(stranger))).toBe('NOT_FOUND');
			expect(reasonOf(await remove(manager))).toBeUndefined();
		}
	);

	it('nobody brings back from a space they may not read', async () => {
		const t = await setup();
		const van = await t.space('Transporter');
		const cable = await t.product('Kabel');
		const there = { spaceId: van.id, locationId: van.shelf };
		await t.book('receive', cable, '10', there);
		await t.book('receive', cable, '1');
		const { id } = await t.project('Neubau');
		await t.book('consume', cable, '5', { ...there, projectId: id });
		const member = await t.guest('member');
		const input = t.booking('receive', cable, '1', {
			projectId: id,
			takenFromSpaceId: van.id,
		});
		expect(reasonOf(await gql(member, BOOK, { input }))).toBe('NOT_FOUND');
		await prisma.spaceGrant.create({
			data: { spaceId: van.id, userId: member.userId, role: 'viewer' },
		});
		await ok(member, BOOK, { input });
	});

	it('nothing comes back from a space of another catalog', async () => {
		const t = await setup();
		const other = await signUpAndSignIn(app, {
			email: 'other@example.com',
		});
		const theirs = await prisma.space.create({
			data: {
				name: 'Fremd',
				modules: ['projects'],
				mode: 'business',
				ownerUserId: other.userId,
				grants: { create: { userId: t.owner.userId, role: 'manager' } },
			},
		});
		const cable = await t.product('Kabel');
		await t.book('receive', cable, '10');
		const { id: projectId } = await t.project('Neubau');
		await t.book('consume', cable, '5', { projectId });
		const from = async (takenFromSpaceId: string) =>
			(
				await gql(t.owner, BOOK, {
					input: t.booking('receive', cable, '1', {
						projectId,
						takenFromSpaceId,
					}),
				})
			).errors;
		const unknown = await from(randomUUID());
		expect(unknown![0]!.extensions.code).toBe('NOT_FOUND');
		expect(await from(theirs.id)).toEqual(unknown);
	});

	it('without the module there is nothing new, and what is there stays readable', async () => {
		const t = await setup();
		const cable = await t.product('Kabel');
		await t.book('receive', cable, '10', { occurredAt: at(-60) });
		const [used, other] = [await t.project('A'), await t.project('B')];
		await t.book('consume', cable, '4', { projectId: used.id });
		const has = () => ok(t.owner, HAS, { id: t.spaceId });
		const plain = await t.space('Leer', []);
		expect(await ok(t.owner, HAS, { id: plain.id })).toEqual({
			hasProjects: false,
		});
		await prisma.space.update({
			where: { id: t.spaceId },
			data: { modules: [] },
		});
		expect(await has()).toEqual({ hasProjects: true });
		const of = { spaceId: t.spaceId, id: used.id };
		for (const [query, variables] of [
			[LIST, of],
			[ONE, { ...of, id: other.id }],
			[MATERIAL, { ...of, id: other.id }],
			[ONE, { ...of, spaceId: plain.id }],
			[CREATE, { ...of, input: { id: uuidv7(), name: 'C' } }],
			[UPDATE, { ...of, input: { revision: 1, name: 'C' } }],
			[CLOSE, { ...of, closed: true, revision: 1 }],
			[DELETE, { ...of, revision: 1 }],
			[
				BOOK,
				{
					input: t.booking('consume', cable, '1', {
						projectId: used.id,
					}),
				},
			],
		] as [string, object][])
			expect(reasonOf(await gql(t.owner, query, variables))).toBe(
				'MODULE_OFF'
			);
		expect((await t.get(used.id)).name).toBe('A');
		expect((await t.materialOf(used.id)).material).toEqual([
			['Kabel', '4'],
		]);
		expect(
			(await t.file(`projects/${used.id}/material.csv`)).statusCode
		).toBe(200);
		expect(
			(await t.file(`projects/${other.id}/material.csv`)).statusCode
		).toBe(400);
		expect(
			(await t.lines('export/projects.csv?locale=de')).slice(1)
		).toEqual([expect.stringMatching(/^A;/)]);
		expect(
			await t.lines('export/projects.csv?locale=de', t.owner, plain.id)
		).toHaveLength(1);
	});

	it('a withdrawal made before the module was switched off arrives', async () => {
		const t = await setup();
		const cable = await t.product('Kabel');
		await t.book('receive', cable, '10', { occurredAt: at(-60) });
		const { id } = await t.project('A');
		await ok(
			t.owner,
			`mutation ($id: ID!) { updateSpace(id: $id, input: { modules: [] }) { id } }`,
			{ id: t.spaceId }
		);
		await t.book('consume', cable, '4', {
			projectId: id,
			occurredAt: at(-30),
		});
		expect((await t.materialOf(id)).material).toEqual([['Kabel', '4']]);
	});
});

describe('files and tracing', () => {
	it('list the material', async () => {
		const t = await setup();
		const van = await t.space('Transporter');
		const cable = await t.product('=Kabel', { baseUnit: 'm' });
		await t.book('receive', cable, '10');
		await t.book('receive', cable, '10', {
			spaceId: van.id,
			locationId: van.shelf,
		});
		const { id } = await t.project('Neubau', {
			number: 'P-1',
			customer: 'Petersen',
		});
		await t.project('Leer');
		await t.book('consume', cable, '2.5', { projectId: id });
		await t.book('consume', cable, '1', {
			projectId: id,
			spaceId: van.id,
			locationId: van.shelf,
		});
		const viewer = await t.guest('viewer');
		const path = `projects/${id}/material`;
		const own = await t.lines(`${path}.csv?locale=de`);
		expect(own[0]).toBe('Material;Menge;Einheit;Zuletzt entnommen;Person');
		expect(own).toHaveLength(2);
		expect(own[1]).toMatch(/^'=Kabel;3,5;m;/);
		const theirs = await t.lines(`${path}.csv?locale=de`, viewer);
		expect(theirs[1]).toMatch(/^'=Kabel;2,5;m;/);
		expect(theirs[2]).toBe('Weiteres Material aus anderen Bereichen');
		const all = await t.lines('export/projects.csv?locale=de', viewer);
		expect(all[0]).toBe(
			'Projekt;Nummer;Kunde;Status;Artikel;Menge;Einheit;Letzte Entnahme;Person'
		);
		expect(all).toHaveLength(4);
		expect(all).toEqual(
			expect.arrayContaining([
				expect.stringMatching(
					/^Neubau;P-1;Petersen;Läuft;'=Kabel;2,5;m;/
				),
				'Neubau;P-1;Petersen;Läuft;Weiteres Material aus anderen Bereichen;;;;',
				'Leer;;;Geplant;;;;;',
			])
		);
		const pdf = mupdf.Document.openDocument(
			(await t.file(`${path}.pdf?locale=de`, viewer)).rawPayload,
			'application/pdf'
		)
			.loadPage(0)
			.toStructuredText('')
			.asText();
		for (const text of [
			'Materialliste',
			'P-1',
			'Petersen',
			'=Kabel',
			'2,5 m',
			'Weiteres Material aus anderen Bereichen',
		])
			expect(pdf).toContain(text);
	});

	it('of all projects need no query for each of them', async () => {
		const t = await setup();
		const van = await t.space('Transporter');
		const viewer = await t.guest('viewer');
		const cable = await t.product('Kabel');
		const clamp = await t.product('Klemme');
		const there = { spaceId: van.id, locationId: van.shelf };
		for (const product of [cable, clamp])
			for (const where of [{}, there])
				await t.book('receive', product, '100', where);
		const raw = vi.spyOn(prisma, '$queryRaw');
		const queries = async () => {
			raw.mockClear();
			const rows = await t.lines('export/projects.csv?locale=de', viewer);
			return { rows: rows.slice(1), count: raw.mock.calls.length };
		};
		const add = async (name: string) => {
			const { id: projectId } = await t.project(name);
			await t.book('consume', clamp, '2', { projectId });
			await t.book('consume', cable, '1', { projectId });
			await t.book('consume', cable, '9', { ...there, projectId });
		};
		await add('A');
		const one = await queries();
		await add('B');
		await add('C');
		const three = await queries();
		raw.mockRestore();
		expect(three.count).toBe(one.count);
		const of = (name: string) => [
			expect.stringMatching(`^${name};;;Läuft;Kabel;1;Stück;.*;`),
			expect.stringMatching(`^${name};;;Läuft;Klemme;2;Stück;.*;`),
			`${name};;;Läuft;Weiteres Material aus anderen Bereichen;;;;`,
		];
		expect(three.rows).toEqual(['A', 'B', 'C'].flatMap(of));
	});

	it('of all projects go on after the first page of them', async () => {
		const t = await setup();
		await prisma.project.createMany({
			data: Array.from({ length: 205 }, (_, i) => ({
				id: uuidv7(),
				ownerUserId: t.owner.userId,
				name: `N${i}`,
				createHash: 'x',
			})),
		});
		const rows = await t.lines('export/projects.csv?locale=de');
		expect(new Set(rows.slice(1)).size).toBe(205);
	});

	it('movements name the project once there is one', async () => {
		const t = await setup();
		const cable = await t.product('Kabel');
		await t.book('receive', cable, '10');
		const movements = () => t.lines('export/movements.csv?locale=de');
		expect((await movements())[0]).not.toContain('Projekt');
		const { id } = await t.project('Neubau', { number: 'P-1' });
		await t.book('consume', cable, '2', { projectId: id });
		const lines = await movements();
		expect(lines[0]).toMatch(/;Projekt$/);
		expect(lines.filter((l) => l.endsWith(';Neubau, P-1'))).toHaveLength(1);
	});

	it('of a batch say for which project it went', async () => {
		const t = await setup();
		const van = await t.space('Transporter');
		const glue = await t.product('Kleber', { tracking: 'batch' });
		await t.book('receive', glue, '20', { lotCode: 'L1' });
		const lot = await prisma.lot.findFirstOrThrow();
		const { id } = await t.project('Neubau', { number: 'P-1' });
		const other = await t.project('Halle');
		const on = { projectId: id };
		await t.book('consume', glue, '5', { ...on, note: 'erst' });
		await t.book('consume', glue, '3', { ...on, note: 'dann' });
		await t.book('consume', glue, '1', { note: 'Muster' });
		await t.book('consume', glue, '1');
		await t.book('consume', glue, '2', { projectId: other.id });
		await t.book('receive', glue, '2', {
			projectId: other.id,
			lotId: lot.id,
		});
		await t.book('receive', glue, '2', {
			...on,
			lotId: lot.id,
			spaceId: van.id,
			locationId: van.shelf,
			takenFromSpaceId: t.spaceId,
		});
		expect(
			await ok(t.owner, TRACE, { spaceId: t.spaceId, lotId: lot.id })
		).toEqual({
			received: '20',
			corrected: '0',
			used: '8',
			inStock: '12',
			handedOut: '0',
			uses: [
				{ project: { name: 'Neubau' }, note: null, quantity: '6' },
				{ project: null, note: 'Muster', quantity: '1' },
				{ project: null, note: null, quantity: '1' },
			],
		});
		// Whoever reads only the van sees goods arrive.
		const viewer = await t.guest('viewer', { to: van.id });
		expect(
			await ok(viewer, TRACE, { spaceId: van.id, lotId: lot.id })
		).toMatchObject({ received: '2', used: '0', inStock: '2', uses: [] });
		const csv = await t.lines(`lots/${lot.id}/trace.csv?locale=de`);
		expect(csv[0]).toMatch(/;Projekt$/);
		expect(csv.filter((l) => l.endsWith(';Neubau, P-1'))).toHaveLength(3);
		const pdf = mupdf.Document.openDocument(
			(await t.file(`lots/${lot.id}/trace.pdf?locale=de`)).rawPayload,
			'application/pdf'
		)
			.loadPage(0)
			.toStructuredText('')
			.asText();
		expect(pdf).toContain('Projekt Neubau, P-1');
	});
});
