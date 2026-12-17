import type { FastifyInstance } from 'fastify';
import prisma from '../../src/database.js';
import { bearerOf, signIn, signUp, tokenOf } from './auth.js';

/// An account with a live session. `admin` is the instance admin (the first
/// sign-up of an instance), otherwise the account joins by invitation of an
/// admin that is created on the way if missing. `twoFactor` marks a second factor as set up.
export async function signUpAndSignIn(
	app: FastifyInstance,
	{
		email,
		admin = false,
		twoFactor = false,
	}: { email: string; admin?: boolean; twoFactor?: boolean }
): Promise<{ cookie: string; token: string; userId: string }> {
	let extra = {};
	if (!admin) {
		let existing = await prisma.user.findFirst({
			where: { role: 'admin' },
		});
		if (!existing) {
			await signUp(app, 'admin-of-tests@example.com');
			existing = await prisma.user.findFirstOrThrow({
				where: { role: 'admin' },
			});
		}
		const adminEmail = existing.email;
		const invite = await app.inject({
			method: 'POST',
			url: '/api/v1/admin/invites',
			headers: await bearerOf(app, adminEmail),
			payload: {},
		});
		extra = {
			inviteToken: tokenOf(
				invite.json<{ link: string }>().link,
				'invite'
			),
		};
	}
	const created = await signUp(app, email, extra);
	if (created.statusCode !== 200) {
		throw new Error(
			`sign-up failed: ${created.statusCode} ${created.body}`
		);
	}
	const userId = created.json<{ user: { id: string } }>().user.id;
	const res = await signIn(app, email);
	const token = res.headers['set-auth-token'];
	if (res.statusCode !== 200 || typeof token !== 'string') {
		throw new Error(`sign-in failed: ${res.statusCode} ${res.body}`);
	}
	const cookie = res.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
	// After the sign-in: with a second factor set up it would ask for it.
	if (twoFactor) {
		await prisma.user.update({
			where: { id: userId },
			data: { twoFactorEnabled: true },
		});
	}
	return { cookie, token, userId };
}
