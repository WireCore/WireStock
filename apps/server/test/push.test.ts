import { randomUUID } from 'node:crypto';
import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	type MockInstance,
	vi,
} from 'vitest';

// `env.ts` reads the environment on import.
vi.hoisted(() => {
	process.env.EXPO_PUSH = 'on';
	process.env.EXPO_ACCESS_TOKEN = 'expo-secret';
});

import prisma from '../src/database.js';
import { createResetLink } from '../src/lib/auth.js';
import { env } from '../src/lib/env.js';
import { buildServer } from '../src/server.js';
import { underBookingLocks } from '../src/services/MinStockService.js';
import { purgeTokens } from '../src/services/PushService.js';
import { type BookingInput, bookIn } from '../src/services/StockService.js';
import { setRequired } from '../src/services/TwoFactorPolicyService.js';
import { signOut } from '../src/wirecloud/events.js';
import { tokenOf } from './helpers/auth.js';
import { resetDb } from './helpers/db.js';
import { fakeExpo, type Message, quiet } from './helpers/expo.js';
import { signUpAndSignIn } from './helpers/session.js';
import { uuidv7 } from './helpers/uuid.js';

// Many steps wait for what still runs; 5 s are too few on a slow machine.
vi.setConfig({ testTimeout: 30_000 });

const MINUTE = 60_000;
const app = buildServer();
let expo: Awaited<ReturnType<typeof fakeExpo>>;
let logged: MockInstance<typeof console.error>;

beforeAll(async () => {
	expo = await fakeExpo();
});
afterAll(async () => {
	expo.close();
	await app.close();
});
beforeEach(async () => {
	await resetDb();
	expo.reset();
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
	logged = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(async () => {
	await quiet(50);
	// Whatever else is tested: a token never gets into a log.
	expect(JSON.stringify(logged.mock.calls)).not.toContain('PushToken[');
	logged.mockRestore();
	vi.useRealTimers();
	(env as { EXPO_PUSH: boolean }).EXPO_PUSH = true;
});

type Auth = { token: string; userId: string };
type Res = {
	data?: Record<string, unknown> | null;
	errors?: { message: string; extensions: { code: string } }[];
};

async function gql(auth: Auth | null, query: string, variables: object = {}) {
	const res = await app.inject({
		method: 'POST',
		url: '/graphql',
		headers: auth ? { authorization: `Bearer ${auth.token}` } : {},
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

const REGISTER = `mutation ($token: String!) { registerPushToken(token: $token) }`;
const UNREGISTER = `mutation { unregisterPushToken }`;
const PREFS = `{ myPushPreferences { shopping minStock } }`;
const SET_PREFS = `mutation ($input: UpdatePushPreferencesInput!) {
	updatePushPreferences(input: $input) { shopping minStock }
}`;
const ADD = `mutation ($input: AddShoppingItemInput!) { addShoppingItem(input: $input) { id } }`;
const CHECK = `mutation ($input: CheckShoppingItemInput!) { checkShoppingItem(input: $input) { id checkedAt } }`;
const UNCHECK = `mutation ($id: ID!) { uncheckShoppingItem(id: $id) { id } }`;
const REMOVE = `mutation ($id: ID!) { removeShoppingItem(id: $id) }`;
const MARK = `mutation ($spaceId: ID!, $productId: ID!) {
	markAlmostEmpty(spaceId: $spaceId, productId: $productId) { id }
}`;
const BOOK = `mutation ($input: BookingInput!) { book(input: $input) { movement { id } } }`;
const IMPORT = `mutation ($input: ImportRowsInput!) { importRows(input: $input) { outcome } }`;
const SET_MIN = `mutation ($spaceId: ID!, $productId: ID!, $input: ProductSettingInput!) {
	setProductSetting(spaceId: $spaceId, productId: $productId, input: $input) { revision }
}`;

const pushToken = (name: string) => `ExponentPushToken[${name}]`;
const SHOPPING = {
	title: 'Einkaufsliste geändert',
	body: 'Zum Ansehen tippen',
};
const MIN = {
	title: 'Mindestbestand unterschritten',
	body: 'Zum Ansehen tippen',
};

/// Lets `ms` pass, and what is due then finish.
async function pass(ms: number) {
	await vi.advanceTimersByTimeAsync(ms);
	await quiet();
}
const names = (messages: Message[]) =>
	messages.map((m) => m.to.slice('ExponentPushToken['.length, -1)).sort();
/// Who got messages since the last call.
async function received() {
	await quiet();
	const got = names(expo.sent());
	expo.requests.length = 0;
	return got;
}

/// A space of an organisation with one person per role, everybody with a
/// registered phone named after them: `admin` owns the organisation, `viewer`,
/// `member` and `manager` have grants, `outsider` is only in the organisation.
async function setup(modules = ['shopping', 'minStock']) {
	const people = {} as Record<
		'admin' | 'viewer' | 'member' | 'manager' | 'outsider' | 'stranger',
		Auth
	>;
	const org = await prisma.organization.create({
		data: {
			id: randomUUID(),
			name: 'Geheim GmbH',
			slug: randomUUID(),
			createdAt: new Date(),
		},
	});
	const { id: spaceId } = await prisma.space.create({
		data: {
			organizationId: org.id,
			name: 'Lager Nord',
			mode: 'business',
			modules,
		},
	});
	for (const name of [
		'admin',
		'viewer',
		'member',
		'manager',
		'outsider',
		'stranger',
	] as const) {
		const user = await signUpAndSignIn(app, {
			email: `${name}@example.com`,
		});
		people[name] = user;
		const { userId } = user;
		if (name !== 'stranger') {
			await prisma.member.create({
				data: {
					id: randomUUID(),
					organizationId: org.id,
					userId,
					role: name === 'admin' ? 'owner' : 'member',
					createdAt: new Date(),
				},
			});
		}
		if (name === 'viewer' || name === 'member' || name === 'manager') {
			await prisma.spaceGrant.create({
				data: { spaceId, userId, role: name },
			});
		}
		expect(await ok(user, REGISTER, { token: pushToken(name) })).toBe(true);
	}
	const shelf = await prisma.location.create({
		data: { spaceId, name: 'Regal 7', type: 'shelf' },
	});
	const cellar = await prisma.location.create({
		data: { spaceId, name: 'Keller', type: 'shelf' },
	});
	/// A product with a minimum of 5 and a stock.
	const product = async (name: string, stock = '10') => {
		const p = await prisma.product.create({
			data: {
				organizationId: org.id,
				name,
				searchText: name.toLowerCase(),
				settings: {
					create: { spaceId, minQuantity: '5', revision: 1 },
				},
				stockItems: {
					create: { spaceId, locationId: shelf.id, quantity: stock },
				},
			},
		});
		return p.id;
	};
	const milk = await product('Milch');
	const add = (who: Auth, input: object = {}) =>
		ok<{ id: string }>(who, ADD, {
			input: { id: uuidv7(), spaceId, name: 'Brot', ...input },
		});
	const booking = (
		type: BookingInput['type'],
		quantity: string,
		input: object = {}
	) => ({
		movementId: uuidv7(),
		spaceId,
		type,
		productId: milk,
		locationId: shelf.id,
		quantity,
		...input,
	});
	const book = (who: Auth, ...args: Parameters<typeof booking>) =>
		ok(who, BOOK, { input: booking(...args) });
	const leave = (who: Auth) =>
		prisma.member.deleteMany({ where: { userId: who.userId } });
	return {
		...people,
		spaceId,
		shelf: shelf.id,
		cellar: cellar.id,
		milk,
		product,
		add,
		booking,
		book,
		leave,
	};
}

describe('a booking', () => {
	it('is answered while Expo does not answer, and stays when it fails', async () => {
		const s = await setup();
		let release = () => {};
		const held = new Promise<void>((r) => (release = r));
		expo.onSend = async () => {
			await held;
			return { status: 500, body: {} };
		};
		await s.book(s.member, 'consume', '6');
		const item = await s.add(s.member);
		await quiet();
		expect(expo.requests).toHaveLength(2);
		release();
		await pass(MINUTE);
		await pass(MINUTE);
		expect(await prisma.movement.count()).toBe(1);
		expect(
			await prisma.shoppingItem.count({ where: { id: item.id } })
		).toBe(1);
	});

	it('is not touched when nobody can be looked up', async () => {
		const s = await setup();
		const failing = vi
			.spyOn(prisma.pushToken, 'findMany')
			.mockImplementation(() => {
				throw new Error(pushToken('in-an-error'));
			});
		await s.book(s.member, 'consume', '6');
		await quiet();
		expect(await prisma.movement.count()).toBe(1);
		failing.mockRestore();
		// It is tried again.
		await pass(5_000);
		expect(await received()).toEqual(['admin', 'manager']);
	});

	it('tells nobody before the commit, nor when it is undone', async () => {
		const s = await setup();
		const run = (fail: boolean) =>
			underBookingLocks(s.spaceId, async (tx) => {
				await bookIn(
					tx,
					s.member.userId,
					s.booking('consume', '6'),
					''
				);
				await quiet();
				expect(expo.requests).toEqual([]);
				if (fail) throw new Error('undone');
			});
		await expect(run(true)).rejects.toThrow('undone');
		expect(await received()).toEqual([]);
		await run(false);
		expect(await received()).toEqual(['admin', 'manager']);
	});
});

describe('who gets a message', () => {
	it('shopping: whoever sees the space, never the person who did it', async () => {
		const s = await setup();
		await s.add(s.member);
		expect(await received()).toEqual(['admin', 'manager', 'viewer']);
	});

	it('minimum: whoever may book, never the person who did it', async () => {
		const s = await setup();
		await s.book(s.manager, 'consume', '6');
		expect(await received()).toEqual(['admin', 'member']);
	});

	it('nobody whose rights end before it is sent', async () => {
		const s = await setup();
		await s.add(s.member);
		expect(await received()).toEqual(['admin', 'manager', 'viewer']);
		await s.add(s.member);
		await s.leave(s.viewer);
		await prisma.spaceGrant.deleteMany({
			where: { userId: s.manager.userId },
		});
		await pass(10 * MINUTE);
		expect(await received()).toEqual(['admin']);
	});

	it('nobody whose rights end while Expo is down', async () => {
		const s = await setup();
		expo.onSend = () => ({ status: 503, body: {} });
		await s.add(s.member);
		expect(await received()).toEqual(['admin', 'manager', 'viewer']);
		await s.leave(s.viewer);
		expo.onSend = expo.accept;
		await pass(5_000);
		expect(await received()).toEqual(['admin', 'manager']);
	});

	it('nobody without a live session or the second factor the instance demands', async () => {
		const s = await setup();
		await prisma.session.updateMany({
			where: { userId: s.viewer.userId },
			data: { expiresAt: new Date(Date.now() - 1000) },
		});
		await setRequired(true);
		await prisma.user.updateMany({
			where: { id: { in: [s.manager.userId, s.member.userId] } },
			data: { twoFactorEnabled: true },
		});
		await s.add(s.member);
		expect(await received()).toEqual(['manager']);
	});

	it('in a household: its owner and guests', async () => {
		const person = async (name: string) => {
			const user = await signUpAndSignIn(app, {
				email: `${name}@example.com`,
			});
			await ok(user, REGISTER, { token: pushToken(name) });
			return user;
		};
		const owner = await person('owner');
		const guest = await person('guest');
		await person('neighbour');
		const { id: spaceId } = await prisma.space.create({
			data: {
				ownerUserId: owner.userId,
				name: 'Home',
				mode: 'household',
				modules: ['shopping'],
				grants: { create: { userId: guest.userId, role: 'viewer' } },
			},
		});
		const add = () =>
			ok(owner, ADD, {
				input: { id: uuidv7(), spaceId, name: 'Brot' },
			});
		await add();
		expect(await received()).toEqual(['guest']);
		await prisma.spaceGrant.updateMany({
			where: { userId: guest.userId },
			data: { role: 'member' },
		});
		await ok(guest, ADD, {
			input: { id: uuidv7(), spaceId, name: 'Eier' },
		});
		expect(await received()).toEqual(['owner']);
	});

	it('nobody while the plan lacks the module', async () => {
		const s = await setup();
		const { organizationId } = await prisma.space.findUniqueOrThrow({
			where: { id: s.spaceId },
		});
		const ownerKey = `o:${organizationId}`;
		await prisma.planLimit.create({
			data: { ownerKey, planKey: 'p', limits: { modules: [] } },
		});
		const mutable = env as {
			AUTH_MODE: string;
			WIRECLOUD_PLAN_LIMITS: boolean;
		};
		const before = { ...mutable };
		mutable.AUTH_MODE = 'wirecloud';
		mutable.WIRECLOUD_PLAN_LIMITS = true;
		const add = () =>
			ok(s.manager, ADD, {
				input: { id: uuidv7(), spaceId: s.spaceId, name: 'Brot' },
			});
		try {
			await add();
			expect(await received()).toEqual([]);
			await prisma.planLimit.delete({ where: { ownerKey } });
			// During the pause, so it comes at its end.
			await add();
			await pass(10 * MINUTE);
			expect(await received()).toEqual(['admin', 'member', 'viewer']);
		} finally {
			mutable.AUTH_MODE = before.AUTH_MODE;
			mutable.WIRECLOUD_PLAN_LIMITS = before.WIRECLOUD_PLAN_LIMITS;
		}
	});

	it('through a team, until the person leaves it', async () => {
		const s = await setup();
		const { organizationId } = await prisma.space.findUniqueOrThrow({
			where: { id: s.spaceId },
		});
		const team = await prisma.team.create({
			data: {
				id: randomUUID(),
				name: 'Lager',
				organizationId: organizationId!,
				createdAt: new Date(),
				members: {
					create: { id: randomUUID(), userId: s.outsider.userId },
				},
				spaceGrants: { create: { spaceId: s.spaceId, role: 'member' } },
			},
		});
		await s.book(s.member, 'consume', '6');
		expect(await received()).toEqual(['admin', 'manager', 'outsider']);
		await prisma.teamMember.deleteMany({ where: { teamId: team.id } });
		await pass(11 * MINUTE);
		await s.book(s.member, 'receive', '6');
		await s.book(s.member, 'consume', '6');
		expect(await received()).toEqual(['admin', 'manager']);
	});

	it('nobody who switched the kind off, and none for a module that is off', async () => {
		const s = await setup(['minStock']);
		await ok(s.manager, SET_PREFS, { input: { minStock: false } });
		await s.add(s.member);
		await s.book(s.member, 'consume', '6');
		expect((await received()).join()).toBe('admin');
	});

	it('every phone of a person, and the kinds do not block each other', async () => {
		const s = await setup();
		const second = await signUpAndSignIn(app, { email: 'x@example.com' });
		await prisma.session.updateMany({
			where: { userId: second.userId },
			data: { userId: s.admin.userId },
		});
		await ok(second, REGISTER, { token: pushToken('admin-2') });
		await s.add(s.member);
		expect(await received()).toEqual([
			'admin',
			'admin-2',
			'manager',
			'viewer',
		]);
		await s.book(s.member, 'consume', '6');
		expect(await received()).toEqual(['admin', 'admin-2', 'manager']);
	});
});

describe('what counts as an event', () => {
	it('adding, marking as almost empty and checking off; nothing else and no repetition', async () => {
		const s = await setup();
		const expects = async (told: boolean) => {
			expect((await received()).length > 0).toBe(told);
			await pass(11 * MINUTE);
			expo.requests.length = 0;
		};
		const item = await s.add(s.member);
		await expects(true);
		await s.add(s.member, { id: item.id });
		await expects(false);
		await ok(s.member, CHECK, { input: { id: item.id } });
		await expects(true);
		await ok(s.member, CHECK, { input: { id: item.id } });
		await expects(false);
		await ok(s.member, UNCHECK, { id: item.id });
		await expects(false);
		await ok(s.member, REMOVE, { id: item.id });
		await expects(false);
		const key = { spaceId: s.spaceId, productId: s.milk };
		const marked = await ok<{ id: string }>(s.member, MARK, key);
		await expects(true);
		await ok(s.member, MARK, key);
		await expects(false);
		const input = {
			id: marked.id,
			receive: {
				movementId: uuidv7(),
				locationId: s.shelf,
				quantity: '1',
			},
		};
		await ok(s.member, CHECK, { input });
		await expects(true);
		await ok(s.member, CHECK, { input });
		await expects(false);
	});

	it('only the booking that takes the stock below the minimum, without a shopping message', async () => {
		const s = await setup();
		await s.book(s.member, 'consume', '5');
		expect(await received()).toEqual([]);
		await s.book(s.member, 'consume', '1');
		await quiet();
		// The automatic line is there, but does not tell.
		expect(
			await prisma.shoppingItem.count({ where: { source: 'minStock' } })
		).toBe(1);
		expect(expo.sent().map((m) => m.title)).toEqual([MIN.title, MIN.title]);
		await received();
		await pass(11 * MINUTE);
		// Still below: neither less nor more of it is news.
		await s.book(s.member, 'consume', '1');
		await s.book(s.member, 'receive', '1');
		await s.book(s.member, 'move', '2', { toLocationId: s.cellar });
		expect(await received()).toEqual([]);
		// Back above, and below again.
		await s.book(s.member, 'receive', '5');
		expect(await received()).toEqual([]);
		await s.book(s.member, 'adjust', '0');
		expect(await received()).toEqual(['admin', 'manager']);
	});

	it('not a minimum somebody sets above the stock', async () => {
		const s = await setup();
		await ok(s.manager, SET_MIN, {
			spaceId: s.spaceId,
			productId: s.milk,
			input: { minQuantity: '50', revision: 1 },
		});
		expect(await prisma.shoppingItem.count()).toBe(1);
		expect(await received()).toEqual([]);
	});

	it('an import and a closed count send one message each, however many products', async () => {
		const s = await setup(['shopping', 'minStock', 'inventory']);
		const products = ['A', 'B', 'C', 'D'];
		const ids: string[] = [];
		for (const name of products) ids.push(await s.product(name));
		await ok(s.member, IMPORT, {
			input: {
				importId: randomUUID(),
				spaceId: s.spaceId,
				rows: products.map((name, i) => ({
					line: i + 1,
					name,
					quantity: '1',
					location: 'Regal 7',
					mode: 'set',
				})),
			},
		});
		expect(
			await prisma.shoppingItem.count({ where: { source: 'minStock' } })
		).toBe(4);
		expect(await received()).toEqual(['admin', 'manager']);
		await pass(11 * MINUTE);
		expect(await received()).toEqual([]);

		await prisma.stockItem.updateMany({ data: { quantity: '9' } });
		const { id } = await ok<{ id: string }>(
			s.manager,
			`mutation ($id: ID!, $spaceId: ID!, $locationIds: [ID!]!) {
				startCount(id: $id, spaceId: $spaceId, locationIds: $locationIds) { id } }`,
			{ id: randomUUID(), spaceId: s.spaceId, locationIds: [s.shelf] }
		);
		for (const productId of ids) {
			await ok(
				s.manager,
				`mutation ($input: CountLineInput!) { countLine(input: $input) { counted } }`,
				{
					input: {
						id: uuidv7(),
						countId: id,
						productId,
						locationId: s.shelf,
						quantity: '2',
					},
				}
			);
		}
		for (const step of ['submit', 'close']) {
			const { revision } = await prisma.countSession.findUniqueOrThrow({
				where: { id },
			});
			await ok(
				s.manager,
				`mutation ($id: ID!, $revision: Int!) { ${step}Count(id: $id, revision: $revision) { id } }`,
				{ id, revision }
			);
		}
		expect(await received()).toEqual(['admin', 'member']);
		await pass(11 * MINUTE);
		expect(await received()).toEqual([]);
	});
});

describe('collecting', () => {
	it('sends the first at once and one more after a burst, 10 minutes apart', async () => {
		const s = await setup();
		await s.add(s.member);
		expect(await received()).toEqual(['admin', 'manager', 'viewer']);
		for (let i = 0; i < 5; i++) await s.add(s.member);
		await pass(9 * MINUTE);
		expect(await received()).toEqual([]);
		await pass(MINUTE);
		expect(await received()).toEqual(['admin', 'manager', 'viewer']);
		// The last one opens a new pause.
		await s.add(s.member);
		expect(await received()).toEqual([]);
		await pass(10 * MINUTE);
		expect(await received()).toEqual(['admin', 'manager', 'viewer']);
		await pass(10 * MINUTE);
		expect(await received()).toEqual([]);
		await s.add(s.member);
		expect(await received()).toEqual(['admin', 'manager', 'viewer']);
	});

	it('the last one about the minimum only while something is below it', async () => {
		const s = await setup();
		const eggs = await s.product('Eier');
		await s.book(s.member, 'consume', '6');
		expect(await received()).toEqual(['admin', 'manager']);
		await s.book(s.member, 'consume', '6', { productId: eggs });
		await s.book(s.member, 'receive', '6', { productId: eggs });
		await s.book(s.member, 'receive', '6');
		await pass(10 * MINUTE);
		expect(await received()).toEqual([]);
		// Nothing was sent, so the next fall does not have to wait.
		await s.book(s.member, 'consume', '6');
		expect(await received()).toEqual(['admin', 'manager']);
		await s.book(s.member, 'consume', '6', { productId: eggs });
		await pass(10 * MINUTE);
		expect(await received()).toEqual(['admin', 'manager']);
	});

	it('own actions neither start nor extend a pause of the person', async () => {
		const s = await setup();
		await s.add(s.member);
		expect(await received()).toEqual(['admin', 'manager', 'viewer']);
		await s.add(s.manager);
		// The member hears of it at once, the others at the end of the pause.
		expect(await received()).toEqual(['member']);
		await pass(10 * MINUTE);
		expect(await received()).toEqual(['admin', 'viewer']);
	});
});

describe('the message', () => {
	it('names nothing and nobody, in the language of the person', async () => {
		const s = await setup();
		await prisma.user.update({
			where: { id: s.viewer.userId },
			data: { locale: 'en' },
		});
		await s.add(s.member, { name: 'Geheimes Brot', quantity: '37' });
		await s.book(s.member, 'consume', '6');
		await quiet();
		const wanted = (name: string, texts: object, kind: string) => ({
			to: pushToken(name),
			...texts,
			data: { kind, spaceId: s.spaceId },
			ttl: 3600,
			priority: 'high',
		});
		const sent = expo.sent();
		expect(sent).toHaveLength(5);
		expect(sent).toEqual(
			expect.arrayContaining([
				wanted('admin', SHOPPING, 'shopping'),
				wanted('manager', SHOPPING, 'shopping'),
				wanted(
					'viewer',
					{ title: 'Shopping list changed', body: 'Tap to view' },
					'shopping'
				),
				wanted('admin', MIN, 'minStock'),
				wanted('manager', MIN, 'minStock'),
			])
		);
		// Without the random id: it may contain a 37.
		const all = JSON.stringify(expo.requests).replaceAll(s.spaceId, '');
		for (const word of [
			'Brot',
			'37',
			'Milch',
			'Lager',
			'Geheim',
			'Regal',
			'example.com',
			s.member.userId,
			s.milk,
		])
			expect(all).not.toContain(word);
		expect(expo.requests[0]).toMatchObject({
			path: '/--/api/v2/push/send',
			authorization: 'Bearer expo-secret',
		});
	});
});

describe('the push service', () => {
	it('gets batches of 100', async () => {
		const s = await setup();
		await prisma.session.createMany({
			data: Array.from({ length: 200 }, (_, i) => ({
				id: `s${i}`,
				token: `s${i}`,
				userId: s.admin.userId,
				expiresAt: new Date(Date.now() + 1e9),
				updatedAt: new Date(),
			})),
		});
		await prisma.pushToken.createMany({
			data: Array.from({ length: 200 }, (_, i) => ({
				sessionId: `s${i}`,
				token: pushToken(`many-${i}`),
				createdAt: new Date(),
			})),
		});
		// The second batch fails once; the first is not sent again.
		let calls = 0;
		expo.onSend = (messages) =>
			++calls === 2 ? { status: 429, body: {} } : expo.accept(messages);
		await s.add(s.member);
		await quiet();
		await pass(5_000);
		expect(expo.requests.map((r) => (r.body as Message[]).length)).toEqual([
			100, 100, 100, 3,
		]);
		const accepted = [0, 2, 3].flatMap((i) =>
			names(expo.requests.at(i)!.body as Message[])
		);
		expect(new Set(accepted).size).toBe(203);
	});

	it('is asked again with growing pauses on 429 and 5xx, a few times', async () => {
		const s = await setup();
		expo.onSend = () => ({ status: 429, body: {} });
		await s.add(s.manager);
		const seen: number[] = [];
		for (const seconds of [0, 1, 1, 7, 1, 29, 1, 300]) {
			await pass(seconds * 1000);
			seen.push(expo.requests.length);
		}
		expect(seen).toEqual([1, 1, 2, 2, 3, 3, 4, 4]);
	});

	it('is not asked again after a refusal', async () => {
		const s = await setup();
		expo.onSend = () => ({
			status: 401,
			body: { errors: [{ code: 'UNAUTHORIZED', message: 'no' }] },
		});
		await s.add(s.member);
		await pass(5 * MINUTE);
		expect(expo.requests).toHaveLength(1);
		expect(JSON.stringify(logged.mock.calls)).toContain('UNAUTHORIZED');
	});

	it('a phone of another Expo project does not stop the others', async () => {
		const s = await setup();
		expo.onSend = (messages) => {
			const foreign = names(messages).includes('viewer');
			return foreign && messages.length > 1
				? {
						status: 400,
						body: {
							errors: [{ code: 'PUSH_TOO_MANY_EXPERIENCE_IDS' }],
						},
					}
				: expo.accept(messages);
		};
		await s.add(s.member);
		await pass(5 * MINUTE);
		const last = expo.requests.filter(
			(r) =>
				(r.body as Message[]).length === 1 ||
				!names(r.body as Message[]).includes('viewer')
		);
		expect(names(last.flatMap((r) => r.body as Message[]))).toEqual([
			'admin',
			'manager',
			'viewer',
		]);
	});

	it('a phone it no longer knows is forgotten, from the ticket or the receipt', async () => {
		const s = await setup();
		const gone = {
			status: 'error',
			message: `"${pushToken('viewer')}" is not registered`,
			details: { error: 'DeviceNotRegistered' },
		};
		expo.onSend = (messages) => ({
			body: {
				data: messages.map((m) =>
					m.to === pushToken('viewer')
						? gone
						: { status: 'ok', id: `t-${m.to}` }
				),
			},
		});
		const left = async () =>
			names(
				(await prisma.pushToken.findMany()).map(
					(t) => ({ to: t.token }) as Message
				)
			);
		await s.add(s.member);
		await quiet();
		expect(await left()).not.toContain('viewer');
		expo.receipts.set(`t-${pushToken('manager')}`, gone);
		expo.receipts.set(`t-${pushToken('admin')}`, {
			status: 'error',
			message: pushToken('admin'),
			details: { error: 'InvalidCredentials' },
		});
		await pass(14 * MINUTE);
		expect(await left()).toContain('manager');
		await pass(MINUTE);
		expect(await left()).toEqual([
			'admin',
			'member',
			'outsider',
			'stranger',
		]);
		expect(JSON.stringify(logged.mock.calls)).toContain(
			'InvalidCredentials'
		);
	});

	it('a phone that registered again since the message stays', async () => {
		const s = await setup();
		await s.add(s.member);
		await quiet();
		const ticket = expo.sent().findIndex((m) => m.to.includes('manager'));
		const ids = (expo.requests[0]!.body as Message[]).length;
		expect(ids).toBe(3);
		await ok(s.manager, REGISTER, { token: pushToken('manager') });
		expo.onSend = expo.accept;
		await pass(1);
		for (const n of Array.from({ length: 2000 }, (_, i) => i)) {
			expo.receipts.set(`ticket-${n}`, {
				status: 'error',
				details: { error: 'DeviceNotRegistered' },
			});
		}
		await pass(15 * MINUTE);
		expect(ticket).toBeGreaterThan(-1);
		const tokens = (await prisma.pushToken.findMany()).map((t) => t.token);
		expect(tokens).toContain(pushToken('manager'));
		expect(tokens).not.toContain(pushToken('admin'));
	});
});

describe('registering', () => {
	const tokensOf = async (who: Auth) =>
		(
			await prisma.pushToken.findMany({
				where: { session: { userId: who.userId } },
			})
		).map((t) => t.token);
	const person = (name: string) =>
		signUpAndSignIn(app, { email: `${name}@example.com` });

	it('replaces the token of the session and moves one from another account', async () => {
		const [a, b] = [await person('a'), await person('b')];
		await ok(a, REGISTER, { token: pushToken('one') });
		await ok(a, REGISTER, { token: 'ExpoPushToken[two]' });
		expect(await tokensOf(a)).toEqual(['ExpoPushToken[two]']);
		await ok(b, REGISTER, { token: pushToken('three') });
		await ok(b, REGISTER, { token: 'ExpoPushToken[two]' });
		expect(await tokensOf(a)).toEqual([]);
		expect(await tokensOf(b)).toEqual(['ExpoPushToken[two]']);
	});

	it('is taken back for the own session only, without touching the preferences', async () => {
		const [phone, b] = [await person('a'), await person('b')];
		// Another device of the same person.
		const other = await prisma.session.findFirstOrThrow({
			where: {
				userId: phone.userId,
				pushToken: null,
				token: { not: phone.token.split('.')[0] },
			},
		});
		await ok(phone, REGISTER, { token: pushToken('phone') });
		await prisma.pushToken.create({
			data: {
				sessionId: other.id,
				token: pushToken('tablet'),
				createdAt: new Date(),
			},
		});
		await ok(b, REGISTER, { token: pushToken('b') });
		await ok(phone, SET_PREFS, { input: { minStock: false } });
		// Twice: nothing to remove is no error.
		for (let i = 0; i < 2; i++)
			expect(await ok(phone, UNREGISTER)).toBe(true);
		expect(await tokensOf(phone)).toEqual([pushToken('tablet')]);
		expect(await tokensOf(b)).toEqual([pushToken('b')]);
		expect(await ok(phone, PREFS)).toEqual({
			shopping: true,
			minStock: false,
		});
	});

	it('takes only the format of Expo tokens, and does not repeat a wrong one', async () => {
		const a = await person('a');
		for (const token of [
			'',
			'abc',
			'ExponentPushToken[]',
			'ExponentPushToken[a]b',
			'xExponentPushToken[a]',
			'ExponentPushToken[a b]',
			'ExpoPushToken["<ü>\\]',
			`ExponentPushToken[${'a'.repeat(200)}]`,
			'fcm-device-token-1234',
		]) {
			const res = await gql(a, REGISTER, { token });
			expect([token, codeOf(res)]).toEqual([token, 'VALIDATION']);
			if (token) expect(res.errors![0]!.message).not.toContain(token);
		}
		expect(await prisma.pushToken.count()).toBe(0);
	});

	it.each([
		[
			'sign-out',
			(who: Auth) =>
				app.inject({
					method: 'POST',
					url: '/api/auth/sign-out',
					headers: {
						authorization: `Bearer ${who.token}`,
						origin: env.PUBLIC_URL,
					},
					payload: {},
				}),
		],
		[
			'a revoked session',
			async (who: Auth) => {
				// The sign-up has made another session.
				const { sessionId } = await prisma.pushToken.findFirstOrThrow();
				return app.inject({
					method: 'DELETE',
					url: `/api/v1/sessions/${sessionId}`,
					headers: { authorization: `Bearer ${who.token}` },
				});
			},
		],
		[
			'an account blocked by WireCloud',
			(who: Auth) =>
				prisma.$transaction((tx) => signOut(tx, [who.userId])),
		],
		[
			'a password reset',
			async () => {
				const link = await createResetLink('a@example.com');
				const res = await app.inject({
					method: 'POST',
					url: '/api/auth/reset-password',
					headers: { origin: env.PUBLIC_URL },
					payload: {
						token: tokenOf(link, 'token'),
						newPassword: 'another long password',
					},
				});
				expect(res.statusCode).toBe(200);
			},
		],
		[
			'a deleted account',
			(who: Auth) => prisma.user.delete({ where: { id: who.userId } }),
		],
	])('%s removes the token', async (_, end) => {
		const a = await person('a');
		await ok(a, REGISTER, { token: pushToken('one') });
		await end(a);
		expect(await prisma.pushToken.count()).toBe(0);
	});
});

describe('clean-up', () => {
	it('deletes the tokens of expired sessions only', async () => {
		const s = await setup();
		await prisma.session.updateMany({
			where: { userId: s.viewer.userId },
			data: { expiresAt: new Date(Date.now() - 1000) },
		});
		await purgeTokens(new Date());
		const left = await prisma.pushToken.findMany();
		expect(left).toHaveLength(5);
		expect(left.map((t) => t.token)).not.toContain(pushToken('viewer'));
	});
});

describe('preferences', () => {
	it('switched at the same time are both kept, for the first time and later', async () => {
		const a = await signUpAndSignIn(app, { email: 'a@example.com' });
		for (let i = 0; i < 20; i++) {
			if (i < 10) await prisma.pushPreference.deleteMany();
			const value = i >= 10 && i % 2 === 1;
			await Promise.all([
				ok(a, SET_PREFS, { input: { shopping: value } }),
				ok(a, SET_PREFS, { input: { minStock: value } }),
			]);
			expect(await ok(a, PREFS)).toEqual({
				shopping: value,
				minStock: value,
			});
		}
	});
});

describe('policies', () => {
	it('everything needs a session and the demanded second factor', async () => {
		const calls: [string, object?][] = [
			[PREFS],
			[SET_PREFS, { input: { shopping: false } }],
			[REGISTER, { token: pushToken('x') }],
			[UNREGISTER],
		];
		const a = await signUpAndSignIn(app, { email: 'a@example.com' });
		await setRequired(true);
		for (const [query, variables] of calls) {
			expect(codeOf(await gql(null, query, variables))).toBe('A-AUTH');
			expect(codeOf(await gql(a, query, variables))).toBe('A-2FA');
		}
		expect(await prisma.pushToken.count()).toBe(0);
		expect(await prisma.pushPreference.count()).toBe(0);
	});

	it('preferences are the own ones, whatever the role in a space', async () => {
		const s = await setup();
		const both = { shopping: true, minStock: true };
		for (const who of [s.viewer, s.member, s.manager, s.stranger]) {
			expect(await ok(who, PREFS)).toEqual(both);
			expect(
				await ok(who, SET_PREFS, { input: { shopping: false } })
			).toEqual({ ...both, shopping: false });
			expect(
				await ok(who, SET_PREFS, {
					input: { shopping: null, minStock: false },
				})
			).toEqual({ shopping: false, minStock: false });
			expect(await ok(who, PREFS)).toEqual({
				shopping: false,
				minStock: false,
			});
		}
		expect(await ok(s.admin, PREFS)).toEqual(both);
	});
});

describe('switched off', () => {
	it('is the default', async () => {
		for (const [value, on] of [
			[undefined, false],
			['', false],
			['off', false],
			['on', true],
		] as const) {
			vi.resetModules();
			vi.stubEnv('EXPO_PUSH', value);
			const fresh = await import('../src/lib/env.js');
			expect([value, fresh.env.EXPO_PUSH]).toEqual([value, on]);
		}
		vi.unstubAllEnvs();
	});

	it('sends nothing, stores no token and says so', async () => {
		const s = await setup();
		const instance = async () =>
			(await app.inject('/api/v1/instance')).json<{ push: boolean }>();
		expect((await instance()).push).toBe(true);
		(env as { EXPO_PUSH: boolean }).EXPO_PUSH = false;
		expect((await instance()).push).toBe(false);
		await s.add(s.manager);
		await s.book(s.member, 'consume', '6');
		await pass(20 * MINUTE);
		expect(expo.requests).toEqual([]);
		expect(await prisma.shoppingItem.count()).toBe(2);

		// Tokens from before go with the next start.
		await purgeTokens(new Date());
		expect(await prisma.pushToken.count()).toBe(0);
		expect(await ok(s.member, REGISTER, { token: pushToken('y') })).toBe(
			false
		);
		expect(
			codeOf(await gql(s.member, REGISTER, { token: 'nonsense' }))
		).toBe('VALIDATION');
		expect(await prisma.pushToken.count()).toBe(0);
		expect(await ok(s.member, PREFS)).toEqual({
			shopping: true,
			minStock: true,
		});
	});
});
