import { beforeEach, describe, expect, it, vi } from 'vitest';
import prisma from '../src/database.js';
import { env } from '../src/lib/env.js';
import { buildServer } from '../src/server.js';
import { setRequired } from '../src/services/TwoFactorPolicyService.js';
import { resetDb } from './helpers/db.js';
import { signUpAndSignIn } from './helpers/session.js';

const app = buildServer();

/// As the web app sends it: the origin check refuses cookie POSTs without it.
function gql(query: string, headers: Record<string, string> = {}) {
	return app.inject({
		method: 'POST',
		url: '/graphql',
		headers: { origin: env.PUBLIC_URL, ...headers },
		payload: { query },
	});
}

const ME =
	'{ me { id name email isInstanceAdmin twoFactorEnabled organizations { role organization { name slug } teams { name } } } }';

describe('graphql', () => {
	beforeEach(resetDb);

	it('me without session gives A-AUTH', async () => {
		const res = await gql(ME);
		expect(res.json().errors[0].extensions.code).toBe('A-AUTH');
	});

	// The limits on size and tokens are those of HTTP requests.
	it('takes no websocket', async () => {
		const own = buildServer();
		const url = await own.listen({ host: '127.0.0.1', port: 0 });
		const socket = new WebSocket(
			`${url.replace('http', 'ws')}/graphql`,
			'graphql-transport-ws'
		);
		const opened = await new Promise((resolve) => {
			socket.onopen = () => resolve(true);
			socket.onerror = () => resolve(false);
		});
		socket.close();
		await own.close();
		expect(opened).toBe(false);
	});

	it('reads whole spaces only a few times per request', async () => {
		const stock = (n: number, from = 0) =>
			Array.from(
				{ length: n },
				(_, i) => `a${from + i}: stock(spaceId: "x") { id }`
			);
		const refused = async (query: string) => {
			const { errors } = (await gql(query)).json();
			expect(errors[0].extensions.code).not.toBe('INTERNAL');
			return errors[0].extensions.reason === 'TOO_MANY';
		};
		expect(await refused(`{ ${stock(4).join(' ')} }`)).toBe(false);
		expect(await refused(`{ ${stock(5).join(' ')} }`)).toBe(true);
		// Different ones count together, also in fragments.
		expect(
			await refused(`query { ...F ... on Query { ${stock(2, 3).join(' ')} } }
				fragment F on Query { ${stock(2).join(' ')} lowStock(spaceId: "x") { onHand } }`)
		).toBe(true);
		// The same words below are other fields.
		expect(
			await refused(
				`{ ${Array.from({ length: 3 }, (_, i) => `m${i}: mergePreview(spaceId: "x", keepId: "a", dropId: "b") { keep { stock } drop { stock } }`).join(' ')} }`
			)
		).toBe(false);
	});

	it('me with cookie returns the user and memberships', async () => {
		const { cookie, userId } = await signUpAndSignIn(app, {
			email: 'admin@example.com',
			admin: true,
		});
		const org = await prisma.organization.create({
			data: {
				id: 'o1',
				name: 'Acme',
				slug: 'acme',
				createdAt: new Date(),
			},
		});
		await prisma.member.create({
			data: {
				id: 'm1',
				organizationId: org.id,
				userId,
				role: 'owner',
				createdAt: new Date(),
			},
		});
		await prisma.team.create({
			data: {
				id: 't1',
				name: 'Cellar',
				organizationId: org.id,
				createdAt: new Date(),
			},
		});
		await prisma.team.create({
			data: {
				id: 't2',
				name: 'Other',
				organizationId: org.id,
				createdAt: new Date(),
			},
		});
		await prisma.teamMember.create({
			data: { id: 'tm1', teamId: 't1', userId },
		});
		const res = await gql(ME, { cookie });
		expect(res.json()).toEqual({
			data: {
				me: {
					id: userId,
					name: 'admin@example.com',
					email: 'admin@example.com',
					isInstanceAdmin: true,
					twoFactorEnabled: false,
					organizations: [
						{
							role: 'owner',
							organization: { name: 'Acme', slug: 'acme' },
							teams: [{ name: 'Cellar' }],
						},
					],
				},
			},
		});
	});

	it('me with bearer token returns the same as with cookie', async () => {
		const { cookie, token } = await signUpAndSignIn(app, {
			email: 'bob@example.com',
		});
		const byCookie = await gql(ME, { cookie });
		const byBearer = await gql(ME, { authorization: `Bearer ${token}` });
		expect(byBearer.json().errors).toBeUndefined();
		expect(byBearer.json()).toEqual(byCookie.json());
		expect(byBearer.json().data.me.isInstanceAdmin).toBe(false);
	});

	it('require2fa without second factor gives A-2FA', async () => {
		const { token } = await signUpAndSignIn(app, {
			email: 'bob@example.com',
		});
		const withFactor = await signUpAndSignIn(app, {
			email: 'carol@example.com',
			twoFactor: true,
		});
		await setRequired(true);
		const res = await gql(ME, { authorization: `Bearer ${token}` });
		expect(res.json().errors[0].extensions.code).toBe('A-2FA');
		const ok = await gql(ME, {
			authorization: `Bearer ${withFactor.token}`,
		});
		expect(ok.json().errors).toBeUndefined();
	});

	it('query deeper than 10 levels is refused', async () => {
		const { token } = await signUpAndSignIn(app, {
			email: 'bob@example.com',
		});
		let nested = 'name';
		for (let i = 0; i < 12; i++) nested = `ofType { ${nested} }`;
		const query = `{ __schema { types { fields { type { ${nested} } } } } }`;
		const res = await gql(query, { authorization: `Bearer ${token}` });
		expect(res.json().errors[0].message).toMatch(/depth/i);
	});

	it('unexpected errors are masked as INTERNAL', async () => {
		const { token } = await signUpAndSignIn(app, {
			email: 'bob@example.com',
		});
		const spy = vi
			.spyOn(prisma.member, 'findMany')
			.mockRejectedValue(new Error('table wirestock.Member exploded'));
		const res = await gql(ME, { authorization: `Bearer ${token}` });
		spy.mockRestore();
		expect(res.json().errors[0].extensions.code).toBe('INTERNAL');
		expect(res.body).not.toContain('exploded');
	});
});
