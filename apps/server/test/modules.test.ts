import { createHmac, randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// `env.ts` reads the environment on import.
vi.hoisted(() => {
	process.env.AUTH_MODE = 'wirecloud';
	process.env.WIRECLOUD_ISSUER = 'https://wirecloud.test/api/auth';
	process.env.WIRECLOUD_CLIENT_ID = 'client-1';
	process.env.WIRECLOUD_CLIENT_SECRET = 'client-secret-1';
	process.env.WIRECLOUD_AUDIENCE = 'https://wirestock.test';
	process.env.WIRECLOUD_TOOL_ISSUER = 'https://wirecloud.test';
	process.env.WIRECLOUD_JWKS_URL =
		'https://wirecloud.test/.well-known/jwks.json';
	process.env.WIRECLOUD_PLAN_LIMITS = '1';
});

import prisma from '../src/database.js';
import type { SpaceRole } from '../src/generated/prisma/client.js';
import { auth } from '../src/lib/auth.js';
import { env } from '../src/lib/env.js';
import { buildServer } from '../src/server.js';
import { issueDevice } from '../src/services/AssignmentService.js';
import { lowStock } from '../src/services/MinStockService.js';
import {
	assertModuleAt,
	assertModule,
	MODULES,
} from '../src/services/modules.js';
import { applyContract, NO_ACCESS } from '../src/wirecloud/contract.js';
import { resetDb } from './helpers/db.js';
import { uuidv7 } from './helpers/uuid.js';

const app = buildServer();
const mutable = env as { AUTH_MODE: string; WIRECLOUD_PLAN_LIMITS: boolean };

type Person = { id: string; headers: { authorization: string } };

async function person(name: string): Promise<Person> {
	const user = await prisma.user.create({
		data: {
			id: randomUUID(),
			name,
			email: `${name}@example.com`,
			emailVerified: true,
			privateAccess: true,
		},
	});
	const ctx = await auth.$context;
	const session = await ctx.internalAdapter.createSession(user.id);
	const signature = createHmac('sha256', env.BETTER_AUTH_SECRET)
		.update(session.token)
		.digest('base64');
	return {
		id: user.id,
		headers: {
			authorization: `Bearer ${session.token}.${encodeURIComponent(signature)}`,
		},
	};
}

async function gql(
	who: Person,
	query: string,
	variables: Record<string, unknown> = {}
) {
	const res = await app.inject({
		method: 'POST',
		url: '/graphql',
		headers: who.headers,
		payload: { query, variables },
	});
	return res.json<{
		data?: Record<string, unknown>;
		errors?: { extensions: Record<string, unknown> }[];
	}>();
}

type View = {
	name: string;
	modules: string[];
	lockedModules: string[];
	pausedModules: string[];
};
const FIELDS = 'name modules lockedModules pausedModules';

let olga: Person;
let spaceId: string;

const update = (input: Record<string, unknown>, who = olga) =>
	gql(
		who,
		`mutation ($id: ID!, $input: UpdateSpaceInput!) {
			updateSpace(id: $id, input: $input) { ${FIELDS} }
		}`,
		{ id: spaceId, input }
	);
const updated = async (input: Record<string, unknown>) => {
	const res = await update(input);
	expect(res.errors).toBeUndefined();
	return res.data!.updateSpace as View;
};
const failure = async (input: Record<string, unknown>, who = olga) =>
	(await update(input, who)).errors?.[0]?.extensions;
const view = async (who = olga) =>
	(
		await gql(who, `query ($id: ID!) { space(id: $id) { ${FIELDS} } }`, {
			id: spaceId,
		})
	).data?.space as View | null;
const stored = async () =>
	(await prisma.space.findUniqueOrThrow({ where: { id: spaceId } }))
		.modules as string[];
const store = (modules: string[]) =>
	prisma.space.update({ where: { id: spaceId }, data: { modules } });
const plan = (modules: unknown, ownerKey = `u:${olga.id}`) => {
	const limits = modules === undefined ? {} : { modules };
	return prisma.planLimit.upsert({
		where: { ownerKey },
		create: { ownerKey, planKey: 'p', limits },
		update: { limits },
	});
};
const without = (...names: string[]) =>
	MODULES.filter((m) => !names.includes(m));

beforeEach(async () => {
	mutable.AUTH_MODE = 'wirecloud';
	mutable.WIRECLOUD_PLAN_LIMITS = true;
	await resetDb();
	olga = await person('olga');
	const space = await prisma.space.create({
		data: {
			ownerUserId: olga.id,
			name: 'Store',
			mode: 'business',
			modules: ['shopping'],
		},
	});
	spaceId = space.id;
});

describe('module names', () => {
	it('all known modules can be switched on', async () => {
		expect((await updated({ modules: [...MODULES] })).modules).toEqual([
			...MODULES,
		]);
	});

	it('refuse to add an unknown one, keep one that is stored', async () => {
		expect(await failure({ modules: ['shopping', 'nope'] })).toMatchObject({
			code: 'VALIDATION',
		});
		await store(['shopping', 'legacy']);
		expect(
			(await updated({ modules: ['legacy', 'expiry'] })).modules
		).toEqual(['legacy', 'expiry']);
		expect((await updated({ modules: ['expiry'] })).modules).toEqual([
			'expiry',
		]);
	});

	it('assignments need serials', async () => {
		const needs = { code: 'VALIDATION', reason: 'NEEDS_SERIALS' };
		expect(await failure({ modules: ['assignments'] })).toMatchObject(
			needs
		);
		await updated({ modules: ['serials', 'assignments'] });
		expect(await failure({ modules: ['assignments'] })).toMatchObject(
			needs
		);
		await updated({ modules: [] });
		expect(await stored()).toEqual([]);
	});

	it('assignments stored without serials do not block other settings', async () => {
		await store(['shopping', 'assignments']);
		expect(await view()).toMatchObject({
			modules: ['shopping'],
			pausedModules: ['assignments'],
		});
		await updated({ name: 'New', modules: ['shopping'] });
		expect(await stored()).toEqual(['shopping', 'assignments']);
	});
});

describe('the plan', () => {
	it('refuses to switch on what it lacks', async () => {
		await plan(['shopping', 'expiry', 'whatever']);
		expect(await failure({ modules: ['shopping', 'batches'] })).toEqual({
			code: 'WC-LIM',
			limit: 'modules',
			module: 'batches',
		});
		expect(await stored()).toEqual(['shopping']);
		const now = await updated({ modules: ['shopping', 'expiry'] });
		expect(now.modules).toEqual(['shopping', 'expiry']);
		expect(now.lockedModules).toEqual(without('shopping', 'expiry'));
	});

	it('an empty list locks all', async () => {
		await plan([]);
		expect(await view()).toMatchObject({
			modules: [],
			lockedModules: [...MODULES],
			pausedModules: ['shopping'],
		});
	});

	it('no key, a wrong type, no row, the flag off and local mode allow all', async () => {
		const open = async () => {
			await store([]);
			const now = await updated({ modules: ['batches'] });
			expect(now).toMatchObject({
				modules: ['batches'],
				lockedModules: [],
				pausedModules: [],
			});
		};
		await open();
		for (const value of [
			undefined,
			null,
			5,
			'batches',
			{ batches: 1 },
			[1, null],
		]) {
			await plan(value);
			await open();
		}
		await plan([]);
		mutable.WIRECLOUD_PLAN_LIMITS = false;
		await open();
		mutable.WIRECLOUD_PLAN_LIMITS = true;
		mutable.AUTH_MODE = 'local';
		await open();
	});

	it('a lost module is inactive, survives saving and comes back', async () => {
		await updated({ modules: ['shopping', 'batches'] });
		await plan(without('batches'));
		const lost = await view();
		expect(lost).toMatchObject({
			modules: ['shopping'],
			lockedModules: ['batches'],
			pausedModules: ['batches'],
		});
		// A client that knows only `modules`, and one that sends both back.
		await updated({ name: 'One', modules: lost!.modules });
		await updated({
			name: 'Two',
			modules: lost!.modules,
			pausedModules: lost!.pausedModules,
		});
		await updated({ name: 'Three' });
		await plan([...MODULES]);
		expect(await view()).toEqual({
			name: 'Three',
			modules: ['shopping', 'batches'],
			lockedModules: [],
			pausedModules: [],
		});
	});

	it('a lost module can be switched off, but not on again', async () => {
		await store(['shopping', 'batches']);
		await plan(['shopping']);
		const now = await updated({ modules: ['shopping'], pausedModules: [] });
		expect(now.pausedModules).toEqual([]);
		expect(await stored()).toEqual(['shopping']);
		// Naming it as paused does not switch it on.
		await updated({ modules: ['shopping'], pausedModules: ['batches'] });
		expect(await stored()).toEqual(['shopping']);
		expect(
			await failure({ modules: ['shopping', 'batches'] })
		).toMatchObject({ code: 'WC-LIM' });
	});

	it('without serials, assignments are inactive and cannot be added', async () => {
		await store(['serials', 'assignments']);
		await plan(without('serials'));
		expect(await view()).toMatchObject({
			modules: [],
			lockedModules: ['serials'],
			pausedModules: ['serials', 'assignments'],
		});
		await store(['serials']);
		expect(await failure({ modules: ['assignments'] })).toMatchObject({
			reason: 'NEEDS_SERIALS',
		});
	});

	it('serials go off for a client that never saw the locked assignments', async () => {
		await store(['shopping', 'serials', 'assignments']);
		await plan(without('assignments'));
		await updated({ modules: ['shopping', 'serials'] });
		expect(await stored()).toEqual(['shopping', 'serials', 'assignments']);
		await updated({ modules: ['shopping'] });
		expect(await stored()).toEqual(['shopping']);
	});

	it('new spaces keep their defaults', async () => {
		await plan(['shopping']);
		const res = await gql(
			olga,
			`mutation { createSpace(input: { name: "Home", mode: household }) { ${FIELDS} } }`
		);
		expect(res.data?.createSpace).toMatchObject({
			modules: ['shopping'],
			pausedModules: ['expiry'],
		});
	});

	it('a list of spaces reads the plans once', async () => {
		await prisma.space.createMany({
			data: ['A', 'B', 'C'].map((name) => ({
				ownerUserId: olga.id,
				name,
				mode: 'business' as const,
				modules: ['shopping', 'batches'],
			})),
		});
		await plan(['shopping']);
		const many = vi.spyOn(prisma.planLimit, 'findMany');
		const one = vi.spyOn(prisma.planLimit, 'findUnique');
		const res = await gql(olga, `{ spaces { ${FIELDS} } }`);
		const reads = many.mock.calls.length + one.mock.calls.length;
		many.mockRestore();
		one.mockRestore();
		expect((res.data?.spaces as View[]).map((s) => s.modules)).toEqual(
			Array(4).fill(['shopping'])
		);
		expect(reads).toBe(1);
	});

	it('the plan of the organization counts for its spaces', async () => {
		await prisma.organization.create({
			data: { id: 'o1', name: 'O', slug: 'o1', createdAt: new Date() },
		});
		await prisma.member.create({
			data: {
				id: randomUUID(),
				organizationId: 'o1',
				userId: olga.id,
				role: 'owner',
				createdAt: new Date(),
			},
		});
		await prisma.space.update({
			where: { id: spaceId },
			data: { ownerUserId: null, organizationId: 'o1' },
		});
		await plan([]);
		expect((await view())?.lockedModules).toEqual([]);
		await plan(['shopping'], 'o:o1');
		expect((await view())?.lockedModules).toEqual(without('shopping'));
	});
});

it('low stock and stock counts follow the plan', async () => {
	await store(['minStock', 'shopping', 'inventory']);
	const product = await prisma.product.create({
		data: { ownerUserId: olga.id, name: 'Rice', searchText: 'rice' },
	});
	const place = await prisma.location.create({
		data: { spaceId, name: 'Shelf', type: 'shelf' },
	});
	await prisma.productSpaceSetting.create({
		data: { spaceId, productId: product.id, minQuantity: 5 },
	});
	expect(await lowStock(spaceId)).toHaveLength(1);
	await plan(['shopping']);
	expect(await lowStock(spaceId)).toEqual([]);
	const start = await gql(
		olga,
		`mutation ($id: ID!, $s: ID!, $l: [ID!]!) {
			startCount(id: $id, spaceId: $s, locationIds: $l) { id }
		}`,
		{ id: randomUUID(), s: spaceId, l: [place.id] }
	);
	expect(start.errors?.[0]?.extensions).toMatchObject({
		reason: 'COUNT_MODULE_OFF',
	});
});

it('automatic shopping entries and "almost empty" follow the plan', async () => {
	await store(['minStock', 'shopping']);
	const { id: productId } = await prisma.product.create({
		data: { ownerUserId: olga.id, name: 'Rice', searchText: 'rice' },
	});
	const { id: locationId } = await prisma.location.create({
		data: { spaceId, name: 'Shelf', type: 'shelf' },
	});
	await prisma.productSpaceSetting.create({
		data: { spaceId, productId, minQuantity: 5 },
	});
	const run = async (query: string, variables: object) => {
		const res = await gql(olga, query, { ...variables });
		return res.errors?.[0]?.extensions.code;
	};
	const receive = () =>
		run(
			`mutation ($input: BookingInput!) { book(input: $input) { movement { id } } }`,
			{
				input: {
					movementId: uuidv7(),
					type: 'receive',
					quantity: '1',
					spaceId,
					productId,
					locationId,
				},
			}
		);
	const mark = () =>
		run(
			`mutation ($s: ID!, $p: ID!) { markAlmostEmpty(spaceId: $s, productId: $p) { id } }`,
			{ s: spaceId, p: productId }
		);
	const remove = async () => {
		const { id } = await prisma.shoppingItem.findFirstOrThrow({
			where: { spaceId, checkedAt: null, removedAt: null },
		});
		return run(`mutation ($id: ID!) { removeShoppingItem(id: $id) }`, {
			id,
		});
	};
	const open = async () =>
		(
			await prisma.shoppingItem.findMany({
				where: { spaceId, checkedAt: null, removedAt: null },
			})
		).map((i) => [i.source, i.quantity && Number(i.quantity)]);

	expect(await receive()).toBeUndefined();
	expect(await open()).toEqual([['minStock', 4]]);
	// Without the module nothing is snoozed, the entry comes back with the plan.
	await plan(['shopping']);
	expect(await remove()).toBeUndefined();
	expect(await prisma.shoppingSnooze.count()).toBe(0);
	expect(await receive()).toBeUndefined();
	expect(await open()).toEqual([]);
	await plan(['shopping', 'minStock']);
	expect(await receive()).toBeUndefined();
	expect(await open()).toEqual([['minStock', 2]]);
	// The next booking takes it off the list.
	await plan(['shopping']);
	expect(await receive()).toBeUndefined();
	expect(await open()).toEqual([]);
	// No amount from the minimum.
	expect(await mark()).toBeUndefined();
	expect(await open()).toEqual([['almostEmpty', null]]);
	await plan(['minStock']);
	expect(await mark()).toBe('VALIDATION');
});

it('assertModule refuses a module that is off or not in the plan', async () => {
	const off = { status: 400, code: 'VALIDATION', reason: 'MODULE_OFF' };
	const check = () =>
		prisma.$transaction((tx) => assertModule(tx, spaceId, 'batches'));
	await expect(check()).rejects.toMatchObject(off);
	await store(['batches']);
	await check();
	await plan(['shopping']);
	await expect(check()).rejects.toMatchObject(off);
});

it('a device handed out before the plan lost the module still counts', async () => {
	const check = (minutes: number) =>
		assertModuleAt(
			prisma,
			spaceId,
			'assignments',
			new Date(Date.now() - minutes * 60_000)
		);
	const off = { status: 400, reason: 'MODULE_OFF' };
	await store(['serials']);
	await plan(['serials']);
	await expect(check(10)).rejects.toMatchObject(off);
	await store(['serials', 'assignments']);
	await check(10);
	await expect(check(-1)).rejects.toMatchObject(off);
	// Switched off later on top of it.
	await updated({ modules: [], pausedModules: [] });
	await check(10);
	await prisma.planLimit.updateMany({
		data: { updatedAt: new Date(Date.now() - 20 * 60_000) },
	});
	await expect(check(10)).rejects.toMatchObject(off);
});

it('signing in with the same plan does not make a late issue pass', async () => {
	await store(['serials', 'assignments']);
	const place = await prisma.location.create({
		data: { spaceId, name: 'Shelf', type: 'shelf' },
	});
	const product = await prisma.product.create({
		data: {
			ownerUserId: olga.id,
			name: 'Drill',
			searchText: 'drill',
			tracking: 'serial',
		},
	});
	const lot = await prisma.lot.create({
		data: { productId: product.id, code: 'A', kind: 'serial' },
	});
	await prisma.stockItem.create({
		data: {
			spaceId,
			productId: product.id,
			locationId: place.id,
			lotId: lot.id,
			quantity: 1,
		},
	});
	const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);
	const signIn = (limits: Record<string, string[] | number>) =>
		applyContract(
			{ id: olga.id, sub: 'olga-1' },
			{
				...NO_ACCESS,
				privateAccess: true,
				privatePlan: { key: 'p', limits },
			}
		);
	const issue = () =>
		issueDevice(olga.id, {
			id: uuidv7(),
			spaceId,
			lotId: lot.id,
			personName: 'Jo',
			occurredAt: ago(10),
		});
	const without = { modules: ['serials'], spaces: 5 };
	await signIn(without);
	await prisma.planLimit.updateMany({ data: { updatedAt: ago(90_000) } });
	await signIn(without);
	// The same in another order of its keys.
	await signIn({ spaces: 5, modules: ['serials'] });
	await expect(issue()).rejects.toMatchObject({ reason: 'MODULE_OFF' });
	await signIn({ modules: ['serials', 'assignments'], spaces: 5 });
	await prisma.planLimit.updateMany({ data: { updatedAt: ago(90_000) } });
	await signIn(without);
	expect((await issue()).personName).toBe('Jo');
});

it('viewer and member read the modules, only the manager switches them', async () => {
	await store(['shopping', 'batches']);
	await plan(['shopping', 'expiry']);
	for (const role of ['viewer', 'member', 'manager'] as SpaceRole[]) {
		const who = await person(role);
		await prisma.spaceGrant.create({
			data: { spaceId, userId: who.id, role },
		});
		expect(await view(who)).toMatchObject({
			modules: ['shopping'],
			lockedModules: without('shopping', 'expiry'),
			pausedModules: ['batches'],
		});
		const refused = await failure({ modules: ['expiry'] }, who);
		if (role === 'manager') expect(refused).toBeUndefined();
		else expect(refused).toMatchObject({ code: 'A-FORBIDDEN' });
	}
	const stranger = await person('stranger');
	expect(await view(stranger)).toBeNull();
	expect(await failure({ modules: [] }, stranger)).toMatchObject({
		code: 'NOT_FOUND',
	});
});
