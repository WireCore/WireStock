import { AsyncLocalStorage } from 'node:async_hooks';
import prisma from '../database.js';
import type { Prisma, SpaceRole } from '../generated/prisma/client.js';
import { env } from '../lib/env.js';
import { useInvite } from './InviteService.js';
import { isRequired } from './TwoFactorPolicyService.js';

type Tx = Prisma.TransactionClient;

type Registration = {
	tx: Tx;
	inviteToken: unknown;
	/// Set by a space invitation; created once the account row exists.
	spaceGrant?: { spaceId: string; role: SpaceRole } | null;
};

/// The sign-up in progress: the transaction holding the registration lock
/// and the `inviteToken` the client sent.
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
export async function decideRole(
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
/// registration lock. better-auth writes through that transaction, so a
/// refused or failed sign-up gives the used invitation back.
export async function inRegistration(
	inviteToken: unknown,
	signUp: () => Promise<Response>
): Promise<Response> {
	try {
		return await prisma.$transaction(
			async (tx) => {
				await lockRegistration(tx);
				const response = await registrationScope.run(
					{ tx, inviteToken },
					signUp
				);
				// better-auth answers errors as a response, not by throwing.
				if (!response.ok) throw new Refused(response);
				return response;
			},
			{ maxWait: 5_000, timeout: 20_000 }
		);
	} catch (error) {
		if (error instanceof Refused) return error.response;
		throw error;
	}
}
