import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import prisma from '../src/database.js';
import { env } from '../src/lib/env.js';
import { buildServer } from '../src/server.js';
import { bearerOf, signUp, tokenOf } from './helpers/auth.js';
import { resetDb } from './helpers/db.js';

const app = buildServer();

const lookup = (token: string, remoteAddress = '203.0.113.1') =>
	app.inject({
		method: 'GET',
		url: `/api/v1/invites/${token}`,
		remoteAddress,
	});

/// The admin (first account) with an organisation it owns.
async function adminWithOrg() {
	expect((await signUp(app, 'admin@example.com')).statusCode).toBe(200);
	const headers = {
		...(await bearerOf(app, 'admin@example.com')),
		origin: env.PUBLIC_URL,
	};
	const org = await app.inject({
		method: 'POST',
		url: '/api/auth/organization/create',
		headers,
		payload: { name: 'Acme', slug: 'acme' },
	});
	expect(org.statusCode).toBe(200);
	return { headers, orgId: org.json<{ id: string }>().id };
}

describe('invitations', () => {
	beforeEach(resetDb);
	afterEach(() => {
		env.RATE_LIMITS = false;
	});

	it('invite lookup does not reveal used tokens', async () => {
		const { headers } = await adminWithOrg();
		const created = await app.inject({
			method: 'POST',
			url: '/api/v1/admin/invites',
			headers,
			payload: { email: 'bob@example.com' },
		});
		const token = tokenOf(created.json<{ link: string }>().link, 'invite');

		const open = await lookup(token);
		expect(open.statusCode).toBe(200);
		expect(open.json()).toEqual({
			email: 'bob@example.com',
			kind: 'instance',
		});

		expect(
			(await signUp(app, 'bob@example.com', { inviteToken: token }))
				.statusCode
		).toBe(200);
		const used = await lookup(token);
		const unknown = await lookup('no-such-token');
		expect(used.statusCode).toBe(404);
		expect(unknown.statusCode).toBe(404);
		expect(used.body).toBe(unknown.body);

		// Expired answers the same.
		const late = await app.inject({
			method: 'POST',
			url: '/api/v1/admin/invites',
			headers,
			payload: {},
		});
		const lateToken = tokenOf(late.json<{ link: string }>().link, 'invite');
		await prisma.instanceInvite.updateMany({
			where: { usedAt: null },
			data: { expiresAt: new Date(Date.now() - 1000) },
		});
		const expired = await lookup(lateToken);
		expect(expired.statusCode).toBe(404);
		expect(expired.body).toBe(unknown.body);
	});

	it('invite lookup names a space invitation', async () => {
		const { headers } = await adminWithOrg();
		const space = await app.inject({
			method: 'POST',
			url: '/graphql',
			headers,
			payload: {
				query: `mutation { createSpace(input: { name: "Home", mode: household }) { id } }`,
			},
		});
		const spaceId = space.json<{ data: { createSpace: { id: string } } }>()
			.data.createSpace.id;
		const shared = await app.inject({
			method: 'POST',
			url: '/graphql',
			headers,
			payload: {
				query: `mutation ($id: ID!) { shareSpace(spaceId: $id, input: { email: "carol@example.com", role: viewer }) { invite { link } } }`,
				variables: { id: spaceId },
			},
		});
		const link = shared.json<{
			data: { shareSpace: { invite: { link: string } } };
		}>().data.shareSpace.invite.link;
		const res = await lookup(tokenOf(link, 'invite'));
		expect(res.json()).toEqual({
			email: 'carol@example.com',
			kind: 'space',
		});
	});

	it('an org invitation lets an unknown person register and join', async () => {
		const { headers, orgId } = await adminWithOrg();
		const invited = await app.inject({
			method: 'POST',
			url: '/api/auth/organization/invite-member',
			headers,
			payload: {
				email: 'carol@example.com',
				role: 'admin',
				organizationId: orgId,
			},
		});
		expect(invited.statusCode).toBe(200);
		const { id } = invited.json<{ id: string }>();

		expect((await lookup(id)).json()).toEqual({
			email: 'carol@example.com',
			kind: 'organization',
		});

		// Bound to the invited address: someone else with the link is refused.
		const other = await signUp(app, 'mallory@example.com', {
			inviteToken: id,
		});
		expect(other.statusCode).toBe(403);
		expect(other.json()).toEqual({ code: 'A-REG' });

		const res = await signUp(app, 'carol@example.com', {
			inviteToken: id,
		});
		expect(res.statusCode).toBe(200);
		const userId = res.json<{ user: { id: string } }>().user.id;
		const member = await prisma.member.findUniqueOrThrow({
			where: { organizationId_userId: { organizationId: orgId, userId } },
		});
		expect(member.role).toBe('admin');
		const invitation = await prisma.invitation.findUniqueOrThrow({
			where: { id },
		});
		expect(invitation.status).toBe('accepted');
		expect((await lookup(id)).statusCode).toBe(404);
	});

	it('a cancelled org invitation allows no sign-up', async () => {
		const { headers, orgId } = await adminWithOrg();
		const invited = await app.inject({
			method: 'POST',
			url: '/api/auth/organization/invite-member',
			headers,
			payload: {
				email: 'carol@example.com',
				role: 'member',
				organizationId: orgId,
			},
		});
		const { id } = invited.json<{ id: string }>();
		await prisma.invitation.update({
			where: { id },
			data: { status: 'canceled' },
		});
		const res = await signUp(app, 'carol@example.com', {
			inviteToken: id,
		});
		expect(res.statusCode).toBe(403);
		expect((await lookup(id)).statusCode).toBe(404);
	});

	it('invite lookup is rate limited per address', async () => {
		env.RATE_LIMITS = true;
		for (let i = 0; i < 20; i++) {
			expect((await lookup('x', '198.51.100.7')).statusCode).toBe(404);
		}
		const limited = await lookup('x', '198.51.100.7');
		expect(limited.statusCode).toBe(429);
		expect(limited.json()).toEqual({ code: 'RATE_LIMIT' });
		expect((await lookup('x', '198.51.100.8')).statusCode).toBe(404);
	});
});
