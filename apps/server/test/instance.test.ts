import { beforeEach, describe, expect, it } from 'vitest';
import prisma from '../src/database.js';
import { env } from '../src/lib/env.js';
import { renderMail } from '../src/lib/mails.js';
import { buildServer } from '../src/server.js';
import {
	isRequired,
	requiresTwoFactor,
	setRequired,
} from '../src/services/TwoFactorPolicyService.js';
import { resetDb } from './helpers/db.js';
import { bearerOf, signIn, signUp, tokenOf } from './helpers/auth.js';

const app = buildServer();

/// The admin's `Authorization` header and a second, ordinary account.
async function adminAndUser() {
	expect((await signUp(app, 'admin@example.com')).statusCode).toBe(200);
	const admin = await bearerOf(app, 'admin@example.com');
	const invite = await app.inject({
		method: 'POST',
		url: '/api/v1/admin/invites',
		headers: admin,
		payload: {},
	});
	const res = await signUp(app, 'bob@example.com', {
		inviteToken: tokenOf(invite.json<{ link: string }>().link, 'invite'),
	});
	expect(res.statusCode).toBe(200);
	const userId = res.json<{ user: { id: string } }>().user.id;
	return { admin, userId, user: await bearerOf(app, 'bob@example.com') };
}

describe('instance and admin', () => {
	beforeEach(resetDb);

	it('instance reports first, then invite', async () => {
		const first = await app.inject({
			method: 'GET',
			url: '/api/v1/instance',
		});
		expect(first.json()).toEqual({
			mcpUrl: `${env.PUBLIC_URL}/mcp`,
			registration: 'first',
			smtp: false,
			require2fa: false,
			locale: 'de',
			push: false,
			apiVersion: 1,
			apiRevision: 3,
		});
		await signUp(app, 'admin@example.com');
		const then = await app.inject({
			method: 'GET',
			url: '/api/v1/instance',
		});
		expect(then.json()).toMatchObject({ registration: 'invite' });
	});

	it('admin routes refuse non-admins with A-FORBIDDEN', async () => {
		const { user, userId } = await adminAndUser();
		const calls = [
			{ method: 'GET' as const, url: '/api/v1/admin/users' },
			{
				method: 'POST' as const,
				url: '/api/v1/admin/invites',
				payload: {},
			},
			{
				method: 'POST' as const,
				url: `/api/v1/admin/users/${userId}/reset-link`,
			},
			{
				method: 'PUT' as const,
				url: '/api/v1/admin/settings',
				payload: { require2fa: true },
			},
		];
		for (const call of calls) {
			const res = await app.inject({ ...call, headers: user });
			expect(res.statusCode, call.url).toBe(403);
			expect(res.json()).toEqual({ code: 'A-FORBIDDEN' });
			const anonymous = await app.inject(call);
			expect(anonymous.statusCode, call.url).toBe(401);
			expect(anonymous.json()).toEqual({ code: 'A-AUTH' });
		}
	});

	it('admin invite returns a link without SMTP', async () => {
		const { admin } = await adminAndUser();
		const res = await app.inject({
			method: 'POST',
			url: '/api/v1/admin/invites',
			headers: admin,
			payload: { email: 'carol@example.com' },
		});
		expect(res.statusCode).toBe(201);
		const { link } = res.json<{ link: string }>();
		expect(link).toMatch(/\/register\?invite=/);
		const invite = await prisma.instanceInvite.findFirstOrThrow({
			where: { email: 'carol@example.com' },
		});
		const days = (invite.expiresAt.getTime() - Date.now()) / 86_400_000;
		expect(days).toBeGreaterThan(6.9);
		expect(days).toBeLessThanOrEqual(7);

		const users = await app.inject({
			method: 'GET',
			url: '/api/v1/admin/users',
			headers: admin,
		});
		expect(users.statusCode).toBe(200);
		expect(users.json()).toEqual([
			expect.objectContaining({
				email: 'admin@example.com',
				role: 'admin',
			}),
			expect.objectContaining({
				email: 'bob@example.com',
				role: null,
				twoFactorEnabled: false,
			}),
		]);
	});

	it('reset link lets the user set a new password once', async () => {
		const { admin, userId } = await adminAndUser();
		const res = await app.inject({
			method: 'POST',
			url: `/api/v1/admin/users/${userId}/reset-link`,
			headers: admin,
		});
		expect(res.statusCode).toBe(200);
		const token = tokenOf(res.json<{ link: string }>().link, 'token');
		const reset = () =>
			app.inject({
				method: 'POST',
				url: '/api/auth/reset-password',
				payload: { token, newPassword: 'a brand new password' },
			});
		expect((await reset()).statusCode).toBe(200);
		expect((await reset()).statusCode).toBe(400);
		expect(
			(await signIn(app, 'bob@example.com', 'a brand new password'))
				.statusCode
		).toBe(200);

		const unknown = await app.inject({
			method: 'POST',
			url: '/api/v1/admin/users/nobody/reset-link',
			headers: admin,
		});
		expect(unknown.statusCode).toBe(404);
		expect(unknown.json()).toEqual({ code: 'NOT_FOUND' });
	});

	it('require2fa setting is stored and reported', async () => {
		const { admin, userId } = await adminAndUser();
		const bad = await app.inject({
			method: 'PUT',
			url: '/api/v1/admin/settings',
			headers: admin,
			payload: { require2fa: 'yes' },
		});
		expect(bad.statusCode).toBe(400);
		expect(bad.json()).toEqual({ code: 'VALIDATION' });

		const user = await prisma.user.findUniqueOrThrow({
			where: { id: userId },
		});
		expect(await requiresTwoFactor(user)).toBe(false);
		await prisma.user.updateMany({
			where: { role: 'admin' },
			data: { twoFactorEnabled: true },
		});
		const res = await app.inject({
			method: 'PUT',
			url: '/api/v1/admin/settings',
			headers: admin,
			payload: { require2fa: true },
		});
		expect(res.statusCode).toBe(204);
		const instance = await app.inject({
			method: 'GET',
			url: '/api/v1/instance',
		});
		expect(instance.json()).toMatchObject({ require2fa: true });
		expect(await requiresTwoFactor(user)).toBe(true);
		expect(
			await requiresTwoFactor({ ...user, twoFactorEnabled: true })
		).toBe(false);
	});

	it('admin routes answer A-2FA while the admin lacks a second factor', async () => {
		const { admin } = await adminAndUser();
		await setRequired(true);
		const res = await app.inject({
			method: 'GET',
			url: '/api/v1/admin/users',
			headers: admin,
		});
		expect(res.statusCode).toBe(403);
		expect(res.json()).toEqual({ code: 'A-2FA' });
	});

	it('admin without a second factor cannot switch require2fa on', async () => {
		const { admin } = await adminAndUser();
		const res = await app.inject({
			method: 'PUT',
			url: '/api/v1/admin/settings',
			headers: admin,
			payload: { require2fa: true },
		});
		expect(res.statusCode).toBe(403);
		expect(res.json()).toEqual({ code: 'A-2FA' });
		expect(await isRequired()).toBe(false);
	});

	it('a passkey alone is not a second factor for require2fa', async () => {
		const { admin, userId } = await adminAndUser();
		const passkey = (id: string) => ({
			id: `pk-${id}`,
			publicKey: 'x',
			userId: id,
			credentialID: `cred-${id}`,
			counter: 0,
			deviceType: 'singleDevice',
			backedUp: false,
		});
		const adminUser = await prisma.user.findFirstOrThrow({
			where: { role: 'admin' },
		});
		await prisma.passkey.createMany({
			data: [passkey(adminUser.id), passkey(userId)],
		});
		const refused = await app.inject({
			method: 'PUT',
			url: '/api/v1/admin/settings',
			headers: admin,
			payload: { require2fa: true },
		});
		expect(refused.statusCode).toBe(403);
		expect(refused.json()).toEqual({ code: 'A-2FA' });
		await setRequired(true);
		const user = await prisma.user.findUniqueOrThrow({
			where: { id: userId },
		});
		expect(await requiresTwoFactor(user)).toBe(true);
	});

	it('renders every mail in de and en', () => {
		const kinds = [
			'email-verification',
			'org-invitation',
			'instance-invitation',
			'password-reset',
		] as const;
		for (const kind of kinds) {
			for (const locale of ['de', 'en'] as const) {
				const mail = renderMail(kind, locale, {
					link: 'https://example.com/x?a=1&b=2',
					organization: '<Home>',
					inviter: 'Alice',
				});
				expect(mail.subject).not.toBe('');
				expect(mail.html).toContain(
					'https://example.com/x?a=1&amp;b=2'
				);
				expect(mail.html).not.toContain('<Home>');
			}
		}
		expect(
			renderMail('password-reset', 'de', { link: 'x' }).html
		).toContain('lang="de"');
	});
});
