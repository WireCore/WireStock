import Fastify from 'fastify';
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
import { env } from '../src/lib/env.js';
import { buildServer } from '../src/server.js';
import { clearWcpdCache, searchByGtin } from '../src/services/WcpdClient.js';
import { resetDb } from './helpers/db.js';
import { signUpAndSignIn } from './helpers/session.js';

const app = buildServer();
const GTIN = '4006381333931';

type Auth = { token: string; userId: string };
type Res = {
	data?: { lookupCode: Lookup };
	errors?: { extensions: { code: string } }[];
};
type Lookup = {
	product: { id: string; name: string } | null;
	suggestion: {
		name: string;
		manufacturer: string | null;
		gtin: string;
		wcpdProductId: string;
	} | null;
	existsInCatalog: boolean;
};

const LOOKUP = `query ($spaceId: ID!, $code: String!) {
	lookupCode(spaceId: $spaceId, code: $code) {
		product { id name }
		suggestion { name manufacturer gtin wcpdProductId }
		existsInCatalog
	}
}`;

async function lookup(auth: Auth, spaceId: string, code = GTIN) {
	const res = await app.inject({
		method: 'POST',
		url: '/graphql',
		headers: { authorization: `Bearer ${auth.token}` },
		payload: { query: LOOKUP, variables: { spaceId, code } },
	});
	return res.json<Res>();
}

async function space(owner: Auth, name = 'Home') {
	const s = await prisma.space.create({
		data: {
			ownerUserId: owner.userId,
			name,
			mode: 'household',
			modules: [],
		},
	});
	return s.id;
}

async function product(owner: Auth, name: string, code: string) {
	return prisma.product.create({
		data: {
			ownerUserId: owner.userId,
			name,
			searchText: name,
			codes: { create: [{ code, ownerKey: `u:${owner.userId}` }] },
		},
	});
}

// A fake WCPD: counts calls, answers like `POST /products/search`.
const wcpd = Fastify();
let calls = 0;
let mode: 'ok' | 'slow' = 'ok';
wcpd.post('/products/search', async (req) => {
	calls++;
	if (mode === 'slow') await new Promise((r) => setTimeout(r, 10_000));
	const { gtin } = req.body as { gtin: string };
	return gtin === GTIN
		? [
				{
					id: 'w-1',
					gtin,
					name: 'Nutella',
					Manufacturer: { name: 'Ferrero' },
				},
			]
		: gtin === SPACED
			? [
					{
						id: 'w-2',
						gtin,
						name: '  Drehtabak 30g ',
						Manufacturer: { name: ' Pöschl ' },
					},
				]
			: [];
});
const SPACED = '42487661';

const originalUrl = env.WCPD_URL;

describe('lookupCode', () => {
	beforeAll(async () => {
		await wcpd.listen({ port: 0, host: '127.0.0.1' });
	});
	afterAll(async () => {
		env.WCPD_URL = originalUrl;
		wcpd.server.closeAllConnections();
		await wcpd.close();
	});
	beforeEach(async () => {
		await resetDb();
		clearWcpdCache();
		calls = 0;
		mode = 'ok';
		env.WCPD_URL = `http://127.0.0.1:${(wcpd.server.address() as { port: number }).port}`;
	});

	it('known code returns the own product without calling WCPD', async () => {
		const alice = await signUpAndSignIn(app, { email: 'a@example.com' });
		const home = await space(alice);
		const p = await product(alice, 'Eigene Nuss', GTIN);
		const res = await lookup(alice, home, `4006381 333931`);
		expect(res.data!.lookupCode).toMatchObject({
			product: { id: p.id },
			suggestion: null,
			existsInCatalog: true,
		});
		expect(calls).toBe(0);
	});

	it('unknown code returns the WCPD suggestion', async () => {
		const alice = await signUpAndSignIn(app, { email: 'a@example.com' });
		const home = await space(alice);
		const res = await lookup(alice, home);
		expect(res.data!.lookupCode).toEqual({
			product: null,
			suggestion: {
				name: 'Nutella',
				manufacturer: 'Ferrero',
				gtin: GTIN,
				wcpdProductId: 'w-1',
			},
			existsInCatalog: false,
		});
		const none = await lookup(alice, home, '123');
		expect(none.data!.lookupCode.suggestion).toBeNull();
	});

	it('trims the WCPD name and manufacturer', async () => {
		const alice = await signUpAndSignIn(app, { email: 'a@example.com' });
		const home = await space(alice);
		const res = await lookup(alice, home, SPACED);
		expect(res.data!.lookupCode.suggestion).toMatchObject({
			name: 'Drehtabak 30g',
			manufacturer: 'Pöschl',
		});
	});

	it('WCPD timeout returns no suggestion within 5 s', async () => {
		const alice = await signUpAndSignIn(app, { email: 'a@example.com' });
		const home = await space(alice);
		mode = 'slow';
		const start = Date.now();
		const res = await lookup(alice, home);
		expect(Date.now() - start).toBeLessThan(5000);
		expect(res.data!.lookupCode.suggestion).toBeNull();
	}, 10_000);

	it('without WCPD_URL only the own catalog is searched', async () => {
		const alice = await signUpAndSignIn(app, { email: 'a@example.com' });
		const home = await space(alice);
		env.WCPD_URL = undefined;
		const res = await lookup(alice, home);
		expect(res.data!.lookupCode.suggestion).toBeNull();
		expect(calls).toBe(0);
	});

	it('cache avoids a second WCPD call', async () => {
		const alice = await signUpAndSignIn(app, { email: 'a@example.com' });
		const home = await space(alice);
		await lookup(alice, home);
		const again = await lookup(alice, home);
		expect(again.data!.lookupCode.suggestion?.name).toBe('Nutella');
		expect(calls).toBe(1);
	});

	it('never keeps "nothing found", keeps a hit for a day', async () => {
		const now = Date.now();
		const at = vi.spyOn(Date, 'now');
		try {
			at.mockReturnValue(now);
			await searchByGtin('123');
			await searchByGtin('123');
			expect(calls).toBe(2);
			await searchByGtin(GTIN);
			at.mockReturnValue(now + 23 * 60 * 60 * 1000);
			await searchByGtin(GTIN);
			expect(calls).toBe(3);
			at.mockReturnValue(now + 25 * 60 * 60 * 1000);
			expect((await searchByGtin(GTIN))[0]?.name).toBe('Nutella');
			expect(calls).toBe(4);
		} finally {
			at.mockRestore();
		}
	});

	it('a code of an invisible product exists in the catalog without a suggestion', async () => {
		const alice = await signUpAndSignIn(app, { email: 'a@example.com' });
		const bob = await signUpAndSignIn(app, { email: 'b@example.com' });
		await space(alice, 'Home');
		const shared = await space(alice, 'Shared');
		await prisma.spaceGrant.create({
			data: { spaceId: shared, userId: bob.userId, role: 'member' },
		});
		await product(alice, 'Eigene Nuss', GTIN);
		const res = await lookup(bob, shared);
		expect(res.data!.lookupCode).toEqual({
			product: null,
			suggestion: null,
			existsInCatalog: true,
		});
		expect(calls).toBe(0);
	});

	it('a viewer may not look up codes', async () => {
		const alice = await signUpAndSignIn(app, { email: 'a@example.com' });
		const bob = await signUpAndSignIn(app, { email: 'b@example.com' });
		const shared = await space(alice);
		await prisma.spaceGrant.create({
			data: { spaceId: shared, userId: bob.userId, role: 'viewer' },
		});
		const res = await lookup(bob, shared);
		expect(res.errors?.[0]?.extensions.code).toBe('A-FORBIDDEN');
	});
});
