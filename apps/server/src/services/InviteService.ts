import { createHash, randomBytes } from 'node:crypto';
import prisma from '../database.js';
import type { Prisma } from '../generated/prisma/client.js';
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
			email: email?.toLowerCase(),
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

/// The one check of a token that allows a sign-up: it must belong to an
/// unused, unexpired invitation, which it uses up inside the registration
/// transaction `tx`. Unknown, used and expired all answer 403 A-REG.
export async function useInvite(
	token: unknown,
	tx: Prisma.TransactionClient
): Promise<void> {
	if (typeof token === 'string' && token !== '') {
		const now = new Date();
		// The condition guards it: at most one sign-up flips `usedAt`.
		const used = await tx.instanceInvite.updateMany({
			where: {
				token: hashToken(token),
				usedAt: null,
				expiresAt: { gt: now },
			},
			data: { usedAt: now },
		});
		if (used.count === 1) return;
	}
	throw new HttpError(403, ErrorCodes.REGISTRATION_CLOSED);
}
