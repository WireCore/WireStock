import { AsyncLocalStorage } from 'node:async_hooks';
import prisma from '../database.js';
import type { Prisma, SpaceRole } from '../generated/prisma/client.js';
import { env } from '../lib/env.js';
import { HttpError } from '../utils/ErrorCodes.js';
import { useInvite } from './InviteService.js';
import { isRequired } from './TwoFactorPolicyService.js';

type Tx = Prisma.TransactionClient;

type Registration = {
	tx: Tx;
	inviteToken: unknown;
	/// Set by a space invitation; created once the account row exists.
	spaceGrant?: { spaceId: string; role: SpaceRole } | null;
	/// The registration decision for this address, made before better-auth runs.
	decision?: { email: string; role: 'admin' | null };
	/// Set once better-auth creates the account.
	created?: boolean;
};

/// The sign-up in progress: the transaction holding the registration lock,
/// the `inviteToken` the client sent and the decision on it.
export const registrationScope = new AsyncLocalStorage<Registration>();

/// `GET /api/v1/instance`: `first` while there is no account yet.
export async function describe() {
	return {
		registration:
			(await prisma.user.count()) === 0 ? 'first' : env.REGISTRATION,
		smtp: Boolean(env.SMTP_HOST),
		require2fa: await isRequired(),
		locale: 'de',
	};
}

/// Serializes every registration: the first statement of its transaction
/// locks one row (created on first use). The next sign-up waits for the
/// commit and then sees the account before it.
async function lockRegistration(tx: Tx): Promise<void> {
	await tx.$executeRaw`SET STATEMENT innodb_lock_wait_timeout = 5 FOR
		INSERT INTO InstanceSetting (\`key\`, value, updatedAt)
		VALUES ('registration-lock', 'true', NOW(3))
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
		scope.spaceGrant = await useInvite(scope.inviteToken, email, scope.tx);
	}
	return null;
}

/// The grant of a space invitation for the account just created, in the
/// registration transaction (the grant needs the account row).
export async function grantInvitedSpace(userId: string): Promise<void> {
	const scope = registrationScope.getStore();
	if (!scope?.spaceGrant) return;
	await scope.tx.spaceGrant.create({
		data: { ...scope.spaceGrant, userId },
	});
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
