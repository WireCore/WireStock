import { createHash, randomBytes } from 'node:crypto';
import prisma from '../database.js';
import type { Prisma, SpaceRole } from '../generated/prisma/client.js';
import { env } from '../lib/env.js';
import { logMailError, sendTemplatedMail, toLocale } from '../lib/mails.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';
import { record, spaceScope, tieInvites } from './AuditService.js';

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

/// An invitation in the log: the address and the role, never the token.
export async function recordInvite(
	tx: Prisma.TransactionClient,
	userId: string,
	invite: { id: string; spaceId: string; email: string; role: SpaceRole },
	action: 'invite' | 'revoke'
) {
	await record(
		tx,
		spaceScope(invite.spaceId),
		{ userId },
		{
			area: 'access',
			kind: 'invite',
			id: invite.id,
			name: invite.email,
			action,
			after: { role: invite.role },
		}
	);
	// An invitation can be withdrawn when the account is there already.
	if (action === 'revoke') await tieInvites(tx);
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
	const invite = await prisma.$transaction(async (tx) => {
		const created = await tx.spaceInvite.create({
			data: {
				token: hashToken(token),
				spaceId: space.id,
				email,
				role,
				createdById,
				expiresAt: new Date(Date.now() + TTL_MS),
			},
		});
		await recordInvite(tx, createdById, created, 'invite');
		return created;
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

/// What an invitation gives the account it creates.
export type InviteGrant =
	| { spaceId: string; role: SpaceRole }
	| { organizationId: string; role: string; invitedBy: string };

/// The one check of a token that allows a sign-up: it must belong to an
/// unused, unexpired instance or space invitation, or be the id of a pending
/// organisation invitation, which it uses up inside the registration
/// transaction `tx`. Unknown, used and expired all answer 403 A-REG. An
/// invitation with an e-mail only works for a sign-up with that e-mail (a
/// mismatch leaves it unused). A space or organisation invitation returns the
/// grant the new account gets.
export async function useInvite(
	token: unknown,
	email: string,
	tx: Prisma.TransactionClient
): Promise<InviteGrant | null> {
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
			const { spaceId, role } = await tx.spaceInvite.findUniqueOrThrow({
				where: { token: where.token },
			});
			return { spaceId, role };
		}
		// better-auth's id is the secret of its link (`/org-invite/:id`).
		const usedOrg = await tx.invitation.updateMany({
			where: {
				id: token,
				email: mail,
				status: 'pending',
				expiresAt: { gt: new Date() },
			},
			data: { status: 'accepted' },
		});
		if (usedOrg.count === 1) {
			// shortcut: the invitation's teams (`teamId`, API only) are not
			// joined; the org admin adds them once the web invites with teams.
			const { organizationId, role, inviterId } =
				await tx.invitation.findUniqueOrThrow({
					where: { id: token },
					select: {
						organizationId: true,
						role: true,
						inviterId: true,
					},
				});
			return {
				organizationId,
				role: role ?? 'member',
				invitedBy: inviterId,
			};
		}
	}
	throw new HttpError(403, ErrorCodes.REGISTRATION_CLOSED);
}

/// `GET /api/v1/invites/:token`: whom an unused, unexpired invitation is for,
/// else `null` (unknown, used and expired look the same).
export async function lookupInvite(token: string): Promise<{
	email: string | null;
	kind: 'instance' | 'space' | 'organization';
} | null> {
	const now = new Date();
	const where = {
		token: hashToken(token),
		usedAt: null,
		expiresAt: { gt: now },
	};
	const instance = await prisma.instanceInvite.findFirst({
		where,
		select: { email: true },
	});
	if (instance) return { email: instance.email, kind: 'instance' };
	const space = await prisma.spaceInvite.findFirst({
		where,
		select: { email: true },
	});
	if (space) return { email: space.email, kind: 'space' };
	const org = await prisma.invitation.findFirst({
		where: { id: token, status: 'pending', expiresAt: { gt: now } },
		select: { email: true },
	});
	return org && { email: org.email, kind: 'organization' };
}
