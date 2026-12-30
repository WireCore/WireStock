import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import prisma from '../database.js';
import type { Prisma } from '../generated/prisma/client.js';
import { env } from '../lib/env.js';
import { HttpError } from '../utils/ErrorCodes.js';
import { record, spaceScope, tieInvites } from './AuditService.js';
import { type InviteGrant, publicUrl, useInvite } from './InviteService.js';
import { isRequired } from './TwoFactorPolicyService.js';

type Tx = Prisma.TransactionClient;

type Registration = {
	tx: Tx;
	inviteToken: unknown;
	/// Set by a space or organisation invitation; created once the account
	/// row exists.
	grant?: InviteGrant | null;
	/// The registration decision for this address, made before better-auth runs.
	decision?: { email: string; role: 'admin' | null };
	/// Set once better-auth creates the account.
	created?: boolean;
};

/// The sign-up in progress: the transaction holding the registration lock,
/// the `inviteToken` the client sent and the decision on it.
export const registrationScope = new AsyncLocalStorage<Registration>();

/// `GET /api/v1/instance`: `first` while there is no account yet.
/// `apiVersion` goes up when the API changes in a way older apps break on,
/// `apiRevision` when it gains something newer apps rely on (2: shopping
/// items with a unit, server 0.2.0; 3: product units and
/// opened packs, server 0.3.0; 4: lots, server 0.4.0).
export async function describe() {
	return {
		apiVersion: 1,
		apiRevision: 4,
		registration:
			(await prisma.user.count()) === 0 ? 'first' : env.REGISTRATION,
		smtp: Boolean(env.SMTP_HOST),
		require2fa: await isRequired(),
		locale: 'de',
		// Whether the app can register for push messages.
		push: env.EXPO_PUSH,
		// The address for chat clients, absent while the access is off.
		...(env.MCP && { mcpUrl: publicUrl('/mcp') }),
		...(env.AUTH_MODE === 'wirecloud' && {
			authMode: env.AUTH_MODE,
			wirecloudUrl: env.WIRECLOUD_PUBLIC_URL ?? null,
		}),
	};
}

/// Serializes every registration: the first statement of its transaction
/// locks one row (created on first use). The next sign-up waits for the
/// commit and then sees the account before it.
const lockRegistration = (tx: Tx) => lockInstance(tx, 'registration-lock');

/// Locks one row of the instance, created on first use, until the end of the
/// transaction. As its first statement, so it reads what the one before wrote.
export async function lockInstance(tx: Tx, key: string): Promise<void> {
	await tx.$executeRaw`SET STATEMENT innodb_lock_wait_timeout = 5 FOR
		INSERT INTO InstanceSetting (\`key\`, value, updatedAt)
		VALUES (${key}, 'true', NOW(3))
		ON DUPLICATE KEY UPDATE updatedAt = NOW(3)`;
}

/// The role of the account being created (WireVault D39), or 403 A-REG: the
/// first account is the instance admin, later ones need an invitation unless
/// `REGISTRATION=open`. Runs inside the transaction that holds the lock. A
/// token sent to an open instance is still used up, for its space grant.
async function decideRole(
	scope: Registration,
	email: string
): Promise<'admin' | null> {
	if ((await scope.tx.user.count()) === 0) return 'admin';
	if (env.REGISTRATION !== 'open' || scope.inviteToken) {
		scope.grant = await useInvite(scope.inviteToken, email, scope.tx);
	}
	return null;
}

/// The space grant or organisation membership of an invitation for the
/// account just created, in the registration transaction (both need the
/// account row).
export async function grantInvitation(userId: string): Promise<void> {
	const scope = registrationScope.getStore();
	if (!scope) return;
	const { tx, grant } = scope;
	// The address is this account's now and goes with it.
	await tieInvites(tx, userId);
	if (!grant) return;
	const { name } = await tx.user.findUniqueOrThrow({ where: { id: userId } });
	const joined = {
		area: 'access',
		id: userId,
		name,
		aboutUserId: userId,
		action: 'join',
		after: { role: grant.role },
	} as const;
	if ('spaceId' in grant) {
		const { spaceId, role } = grant;
		await tx.spaceGrant.create({ data: { spaceId, role, userId } });
		await record(
			tx,
			spaceScope(spaceId),
			{ userId },
			{ ...joined, kind: 'user' }
		);
	} else {
		// shortcut: better-auth's membershipLimit and accept-invitation hooks
		// are skipped (none configured); revisit once one is configured.
		const { organizationId, role, invitedBy } = grant;
		await tx.member.create({
			data: {
				id: randomUUID(),
				organizationId,
				role,
				userId,
				createdAt: new Date(),
			},
		});
		await record(
			tx,
			`o:${organizationId}`,
			{ userId },
			{ ...joined, kind: 'member', after: { role, invitedBy } }
		);
	}
}

class Refused extends Error {
	constructor(readonly response: Response) {
		super('sign-up refused');
	}
}

/// Runs `signUp` (better-auth's handler) in one transaction holding the
/// registration lock. The registration rule is decided first, so a refusal is
/// 403 A-REG before better-auth looks at the address (with SMTP it would turn
/// it into a fake success, and an existing address must not show). better-auth
/// writes through that transaction, so a refused or failed sign-up, or one
/// that created no account, gives the used invitation back.
export async function inRegistration(
	body: unknown,
	signUp: () => Promise<Response>
): Promise<Response> {
	const { inviteToken, email } = (body ?? {}) as Record<string, unknown>;
	const address = typeof email === 'string' ? email.toLowerCase() : '';
	try {
		return await prisma.$transaction(
			async (tx) => {
				await lockRegistration(tx);
				const scope: Registration = { tx, inviteToken };
				try {
					scope.decision = {
						email: address,
						role: await decideRole(scope, address),
					};
				} catch (error) {
					if (!(error instanceof HttpError)) throw error;
					throw new Refused(
						Response.json(
							{ code: error.code },
							{ status: error.status }
						)
					);
				}
				const response = await registrationScope.run(scope, signUp);
				// better-auth answers errors as a response, not by throwing.
				if (!response.ok || !scope.created) throw new Refused(response);
				return response;
			},
			{ maxWait: 5_000, timeout: 20_000 }
		);
	} catch (error) {
		if (error instanceof Refused) return error.response;
		throw error;
	}
}
