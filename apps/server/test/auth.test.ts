import { beforeEach, describe, expect, it } from 'vitest';
import prisma from '../src/database.js';
import { env } from '../src/lib/env.js';
import { buildServer } from '../src/server.js';
import { createInvite } from '../src/services/InviteService.js';
import { resetDb } from './helpers/db.js';
import { signIn, signUp, tokenOf } from './helpers/auth.js';

const app = buildServer();

async function adminId(): Promise<string> {
	const res = await signUp(app, 'admin@example.com');
	expect(res.statusCode).toBe(200);
	return res.json<{ user: { id: string } }>().user.id;
}

describe('sign-up and sign-in', () => {
	beforeEach(resetDb);

	it('first sign-up becomes instance admin', async () => {
		await adminId();
		const user = await prisma.user.findUniqueOrThrow({
			where: { email: 'admin@example.com' },
		});
		expect(user.role).toBe('admin');
	});

	it('second sign-up without invite is refused with A-REG', async () => {
		await adminId();
		const res = await signUp(app, 'bob@example.com');
		expect(res.statusCode).toBe(403);
		expect(res.json()).toMatchObject({ code: 'A-REG' });
		expect(await prisma.user.count()).toBe(1);
	});

	it('sign-up with a valid invite token works and uses the token', async () => {
		const { id, link } = await createInvite(await adminId());
		const res = await signUp(app, 'bob@example.com', {
			inviteToken: tokenOf(link, 'invite'),
		});
		expect(res.statusCode).toBe(200);
		const bob = await prisma.user.findUniqueOrThrow({
			where: { email: 'bob@example.com' },
		});
		expect(bob.role).toBeNull();
		const invite = await prisma.instanceInvite.findUniqueOrThrow({
			where: { id },
		});
		expect(invite.usedAt).not.toBeNull();
	});

	it('used or expired invite token is refused', async () => {
		const admin = await adminId();
		const used = await createInvite(admin);
		const usedToken = tokenOf(used.link, 'invite');
		expect(
			(await signUp(app, 'bob@example.com', { inviteToken: usedToken }))
				.statusCode
		).toBe(200);
		const again = await signUp(app, 'carol@example.com', {
			inviteToken: usedToken,
		});
		expect(again.statusCode).toBe(403);
		expect(again.json()).toMatchObject({ code: 'A-REG' });

		const expired = await createInvite(admin);
		await prisma.instanceInvite.update({
			where: { id: expired.id },
			data: { expiresAt: new Date(Date.now() - 1000) },
		});
		const late = await signUp(app, 'dave@example.com', {
			inviteToken: tokenOf(expired.link, 'invite'),
		});
		expect(late.statusCode).toBe(403);
		expect(late.json()).toMatchObject({ code: 'A-REG' });
		expect(await prisma.user.count()).toBe(2);
	});

	it('instance invite with an e-mail is bound to it', async () => {
		const { link } = await createInvite(
			await adminId(),
			' Bob@Example.com '
		);
		const inviteToken = tokenOf(link, 'invite');
		const other = await signUp(app, 'carol@example.com', { inviteToken });
		expect(other.statusCode).toBe(403);
		expect(other.json()).toMatchObject({ code: 'A-REG' });
		const right = await signUp(app, 'BOB@example.com', { inviteToken });
		expect(right.statusCode).toBe(200);
	});

	it('instance invite without an e-mail works for any address', async () => {
		const { link } = await createInvite(await adminId());
		const res = await signUp(app, 'anyone@example.org', {
			inviteToken: tokenOf(link, 'invite'),
		});
		expect(res.statusCode).toBe(200);
	});

	it('REGISTRATION=open allows sign-up without token', async () => {
		await adminId();
		env.REGISTRATION = 'open';
		try {
			expect((await signUp(app, 'bob@example.com')).statusCode).toBe(200);
		} finally {
			env.REGISTRATION = 'invite';
		}
		const bob = await prisma.user.findUniqueOrThrow({
			where: { email: 'bob@example.com' },
		});
		expect(bob.role).toBeNull();
	});

	it('two parallel first sign-ups make exactly one admin', async () => {
		const results = await Promise.all([
			signUp(app, 'a@example.com'),
			signUp(app, 'b@example.com'),
		]);
		expect(results.map((r) => r.statusCode).sort()).toEqual([200, 403]);
		expect(await prisma.user.count({ where: { role: 'admin' } })).toBe(1);
		expect(await prisma.user.count()).toBe(1);
	});

	it('sign-in with email and password returns a session', async () => {
		await adminId();
		const res = await signIn(app, 'admin@example.com');
		expect(res.statusCode).toBe(200);
		const cookie = res.cookies.find((c) =>
			c.name.endsWith('session_token')
		);
		expect(cookie).toBeDefined();
		const session = await app.inject({
			method: 'GET',
			url: '/api/auth/get-session',
			cookies: { [cookie!.name]: cookie!.value },
		});
		expect(session.statusCode).toBe(200);
		expect(session.json()).toMatchObject({
			user: { email: 'admin@example.com', role: 'admin' },
		});
		expect(
			(await signIn(app, 'admin@example.com', 'wrong password'))
				.statusCode
		).toBe(401);
	});

	it('bearer token from sign-in works for get-session', async () => {
		await adminId();
		const res = await signIn(app, 'admin@example.com');
		const token = res.headers['set-auth-token'];
		expect(typeof token).toBe('string');
		const session = await app.inject({
			method: 'GET',
			url: '/api/auth/get-session',
			headers: { authorization: `Bearer ${String(token)}` },
		});
		expect(session.statusCode).toBe(200);
		expect(session.json()).toMatchObject({
			user: { email: 'admin@example.com' },
		});
	});
});
