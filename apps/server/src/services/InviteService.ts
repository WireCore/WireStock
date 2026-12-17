import { createHash, randomBytes } from 'node:crypto';
import prisma from '../database.js';
import type { Prisma, SpaceRole } from '../generated/prisma/client.js';
import { env } from '../lib/env.js';
import { logMailError, sendTemplatedMail, toLocale } from '../lib/mails.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';

const TTL_MS = 7 * 24 * 3_600_000;

/// `token` holds only this hash: whoever reads the database cannot build a link.
const hashToken = (token: string) =>
	createHash('sha256').update(token).digest('hex');

export const publicUrl = (path: string) =>
	`${env.PUBLIC_URL.replace(/\/+$/, '')}${path}`;

/// An invitation to register, valid for 7 days. The link is always returned
/// (no SMTP, or a failing one); with SMTP and an address it is mailed as well.
export async function createInvite(createdById: string, email?: string) {
	const token = randomBytes(32).toString('base64url');
	const invite = await prisma.instanceInvite.create({
		data: {
			token: hashToken(token),
			email: email?.trim().toLowerCase() || undefined,
			createdById,
			expiresAt: new Date(Date.now() + TTL_MS),
		},
	});
	const link = publicUrl(`/register?invite=${token}`);
	if (email && env.SMTP_HOST) {
		const inviter = await prisma.user.findUnique({
			where: { id: createdById },
			select: { locale: true },
		});
		await sendTemplatedMail(
			'instance-invitation',
			email,
			toLocale(inviter?.locale),
			{ link }
		).catch(logMailError);
	}
	return { id: invite.id, link };
}

/// Shares a space with an e-mail that has no account yet. The invitation also
/// allows the sign-up. With SMTP it is mailed, without the link is returned.
export async function createSpaceInvite(
	space: { id: string; name: string },
	email: string,
	role: SpaceRole,
	createdById: string
) {
	const token = randomBytes(32).toString('base64url');
	const invite = await prisma.spaceInvite.create({
		data: {
			token: hashToken(token),
			spaceId: space.id,
			email,
			role,
			createdById,
			expiresAt: new Date(Date.now() + TTL_MS),
		},
	});
	const link = publicUrl(`/register?invite=${token}`);
	if (!env.SMTP_HOST) return { ...invite, link };
	const inviter = await prisma.user.findUniqueOrThrow({
		where: { id: createdById },
		select: { locale: true, name: true },
	});
	await sendTemplatedMail(
		'space-invitation',
		email,
		toLocale(inviter.locale),
		{
			link,
			space: space.name,
			inviter: inviter.name,
		}
	).catch(logMailError);
	return { ...invite, link: null };
}

/// The one check of a token that allows a sign-up: it must belong to an
/// unused, unexpired instance or space invitation, which it uses up inside
/// the registration transaction `tx`. Unknown, used and expired all answer
/// 403 A-REG. An invitation with an e-mail only works for a sign-up with that
/// e-mail (a mismatch leaves it unused). A space invitation returns the grant
/// the new account gets.
export async function useInvite(
	token: unknown,
	email: string,
	tx: Prisma.TransactionClient
): Promise<{ spaceId: string; role: SpaceRole } | null> {
	if (typeof token === 'string' && token !== '') {
		// The condition guards it: at most one sign-up flips `usedAt`.
		const where = {
			token: hashToken(token),
			usedAt: null,
			expiresAt: { gt: new Date() },
		};
		const data = { usedAt: new Date() };
		const mail = email.trim().toLowerCase();
		const used = await tx.instanceInvite.updateMany({
			where: { ...where, OR: [{ email: null }, { email: mail }] },
			data,
		});
		if (used.count === 1) return null;
		const usedSpace = await tx.spaceInvite.updateMany({
			where: { ...where, email: mail },
			data,
		});
		if (usedSpace.count === 1) {
			return tx.spaceInvite.findUniqueOrThrow({
				where: { token: where.token },
				select: { spaceId: true, role: true },
			});
		}
	}
	throw new HttpError(403, ErrorCodes.REGISTRATION_CLOSED);
}
