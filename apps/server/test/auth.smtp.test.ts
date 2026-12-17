import { beforeEach, describe, expect, it, vi } from 'vitest';
import prisma from '../src/database.js';
import { env } from '../src/lib/env.js';
import { buildServer } from '../src/server.js';
import { createInvite } from '../src/services/InviteService.js';
import { resetDb } from './helpers/db.js';
import { bearerOf, signUp, tokenOf } from './helpers/auth.js';

// This file runs with SMTP (setup.ts switches it off): better-auth then
// demands confirmed addresses. The mails are caught, not sent.
const mails = vi.hoisted(() => {
	process.env.SMTP_HOST = 'smtp.invalid';
	return [] as { to: string; html: string }[];
});
vi.mock('../src/lib/mailer.js', () => ({
	sendMail: (to: string, _subject: string, html: string) => {
		mails.push({ to, html });
		return Promise.resolve();
	},
}));

const app = buildServer();

async function adminId(): Promise<string> {
	const res = await signUp(app, 'admin@example.com');
	expect(res.statusCode).toBe(200);
	const id = res.json<{ user: { id: string } }>().user.id;
	await prisma.user.update({ where: { id }, data: { emailVerified: true } });
	return id;
}

describe('sign-up with SMTP', () => {
	beforeEach(async () => {
		await resetDb();
		mails.length = 0;
	});

	it('sign-up without invite is refused with A-REG', async () => {
		await adminId();
		const res = await signUp(app, 'bob@example.com');
		expect(res.statusCode).toBe(403);
		expect(res.json()).toMatchObject({ code: 'A-REG' });
		expect(await prisma.user.count()).toBe(1);
	});

	it('sign-up with a valid invite works', async () => {
		const { id, link } = await createInvite(await adminId());
		const res = await signUp(app, 'bob@example.com', {
			inviteToken: tokenOf(link, 'invite'),
		});
		expect(res.statusCode).toBe(200);
		await prisma.user.findUniqueOrThrow({
			where: { email: 'bob@example.com' },
		});
		const invite = await prisma.instanceInvite.findUniqueOrThrow({
			where: { id },
		});
		expect(invite.usedAt).not.toBeNull();
	});

	it('A-REG comes before revealing an existing e-mail', async () => {
		const { id, link } = await createInvite(await adminId());
		const res = await signUp(app, 'admin@example.com');
		expect(res.statusCode).toBe(403);
		expect(res.json()).toMatchObject({ code: 'A-REG' });

		// A duplicate with a valid invite gets better-auth's generic answer
		// and leaves the invite unused.
		const dup = await signUp(app, 'admin@example.com', {
			inviteToken: tokenOf(link, 'invite'),
		});
		expect(dup.statusCode).toBe(200);
		const invite = await prisma.instanceInvite.findUniqueOrThrow({
			where: { id },
		});
		expect(invite.usedAt).toBeNull();
		expect(await prisma.user.count()).toBe(1);
	});

	it('org invitation mail links to the web route', async () => {
		await adminId();
		const headers = {
			...(await bearerOf(app, 'admin@example.com')),
			origin: env.PUBLIC_URL,
		};
		const org = await app.inject({
			method: 'POST',
			url: '/api/auth/organization/create',
			headers,
			payload: { name: 'Home', slug: 'home' },
		});
		expect(org.statusCode).toBe(200);
		const invite = await app.inject({
			method: 'POST',
			url: '/api/auth/organization/invite-member',
			headers,
			payload: {
				email: 'bob@example.com',
				role: 'member',
				organizationId: org.json<{ id: string }>().id,
			},
		});
		expect(invite.statusCode).toBe(200);
		const { id } = invite.json<{ id: string }>();
		const mail = mails.find((m) => m.to === 'bob@example.com');
		expect(mail?.html).toContain(`${env.PUBLIC_URL}/org-invite/${id}`);
	});
});
