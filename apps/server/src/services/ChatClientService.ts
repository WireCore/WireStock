import { createHash } from 'node:crypto';
import prisma from '../database.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { User } from '../graphql/context.js';
import { publicUrl } from './InviteService.js';
import { requiresTwoFactor } from './TwoFactorPolicyService.js';

type Tx = Prisma.TransactionClient;

/// The only right a chat client can get.
export const CHAT_SCOPE = 'stock:read';
const DAYS_KEPT = 30;

/// How better-auth stores a token (`storeTokens: 'hashed'`).
const hashOf = (token: string) =>
	createHash('sha256').update(token).digest('base64url');

/// A client names itself: short, and without invisible characters, which can
/// turn the text around it.
const shown = (name: string | null) =>
	(name ?? '')
		.replace(/\p{C}+/gu, ' ')
		.trim()
		.slice(0, 60);

const listOf = (json: string | null) =>
	JSON.parse(json ?? '[]') as string[] | null;

/// The person and client behind an access token, read afresh on every call;
/// null when the token no longer (or never) opens this instance.
export async function checkChatToken(token: string) {
	const row = await prisma.oauthAccessToken.findUnique({
		where: { token: hashOf(token) },
		include: { user: true, client: true },
	});
	if (
		!row?.user ||
		row.revoked ||
		row.client.disabled ||
		row.expiresAt.getTime() <= Date.now() ||
		!listOf(row.resources)?.includes(publicUrl('/mcp')) ||
		(await requiresTwoFactor(row.user))
	) {
		return null;
	}
	// The permission is what `endChatClients` removes. A code exchanged only
	// after that gives a token older than any later permission.
	const consent = await prisma.oauthConsent.findFirst({
		where: {
			userId: row.user.id,
			clientId: row.clientId,
			createdAt: { lte: row.createdAt },
		},
		select: { id: true },
	});
	return (
		consent && {
			user: row.user as User,
			clientId: row.clientId,
			clientName: shown(row.client.name),
			consentId: consent.id,
			scopes: listOf(row.scopes) ?? [],
		}
	);
}

export type ChatCaller = NonNullable<
	Awaited<ReturnType<typeof checkChatToken>>
>;

/// Ends every chat client of these people, or only `clientId`: permission and
/// tokens go, so the next call and the next refresh fail.
export async function endChatClients(
	tx: Tx,
	userIds: string[],
	clientId?: string
): Promise<void> {
	const where = { userId: { in: userIds }, clientId };
	await tx.oauthConsent.deleteMany({ where });
	await tx.oauthAccessToken.deleteMany({ where });
	await tx.oauthRefreshToken.deleteMany({ where });
}

/// Which tool a client called and when, never what it asked.
export async function recordCall(caller: ChatCaller, tool: string) {
	const now = new Date();
	await prisma.chatCall.create({
		data: {
			userId: caller.user.id,
			clientName: caller.clientName,
			tool,
			createdAt: now,
		},
	});
	await prisma.oauthConsent.updateMany({
		where: { id: caller.consentId },
		data: { lastUsedAt: now },
	});
}

/// The name a client gave itself, or null for an unknown one.
export async function clientName(clientId: string) {
	const client = await prisma.oauthClient.findUnique({
		where: { clientId },
		select: { name: true },
	});
	return client && shown(client.name);
}

const daysAgo = (now: Date) => new Date(now.getTime() - DAYS_KEPT * 86_400_000);

/// The settings page: the clients a person allowed that can still get in, and
/// their last calls.
export async function chatClientsOf(userId: string) {
	const now = new Date();
	const consents = await prisma.oauthConsent.findMany({
		where: {
			userId,
			client: {
				OR: [
					{
						refreshTokens: {
							some: {
								userId,
								revoked: null,
								expiresAt: { gt: now },
							},
						},
					},
					{
						accessTokens: {
							some: { userId, expiresAt: { gt: now } },
						},
					},
				],
			},
		},
		include: { client: { select: { name: true } } },
		orderBy: { createdAt: 'desc' },
	});
	const calls = await prisma.chatCall.findMany({
		where: { userId, createdAt: { gt: daysAgo(now) } },
		orderBy: { id: 'desc' },
		take: 20,
	});
	return {
		clients: consents.map((c) => ({
			id: c.id,
			name: shown(c.client.name),
			host: URL.parse(c.clientId)?.host ?? '',
			createdAt: c.createdAt,
			lastUsedAt: c.lastUsedAt,
		})),
		calls: calls.map((c) => ({
			id: String(c.id),
			tool: c.tool,
			client: c.clientName,
			at: c.createdAt,
		})),
	};
}

/// Revokes one client of the person; false when it is none of theirs.
export async function revokeChatClient(userId: string, consentId: string) {
	const consent = await prisma.oauthConsent.findFirst({
		where: { id: consentId, userId },
		select: { clientId: true },
	});
	if (!consent) return false;
	await prisma.$transaction((tx) =>
		endChatClients(tx, [userId], consent.clientId)
	);
	return true;
}

/// Deletes calls after 30 days, expired tokens, and clients nobody allowed.
export async function purgeChatClients(now: Date) {
	const expired = { expiresAt: { lt: now } };
	await prisma.chatCall.deleteMany({
		where: { createdAt: { lt: daysAgo(now) } },
	});
	await prisma.oauthAccessToken.deleteMany({ where: expired });
	await prisma.oauthRefreshToken.deleteMany({ where: expired });
	await prisma.oauthClientAssertion.deleteMany({ where: expired });
	// A refresh that ran while the client was being revoked may leave a token;
	// it is dead, and must not wake up with a later permission.
	await prisma.$executeRaw`DELETE t FROM OauthRefreshToken t
		LEFT JOIN OauthConsent c
			ON c.userId = t.userId AND c.clientId = t.clientId
		WHERE c.id IS NULL`;
	// The answer kept for a repeated refresh is of no use after its 30 seconds.
	await prisma.oauthRefreshToken.updateMany({
		where: {
			rotationReplayResponse: { not: null },
			rotationReplayExpiresAt: { lt: now },
		},
		data: { rotationReplayResponse: null },
	});
	// A client is stored when the question is shown. `updatedAt` moves with
	// each fetch of its description, so no question is open after a day.
	await prisma.oauthClient.deleteMany({
		where: {
			updatedAt: { lt: new Date(now.getTime() - 86_400_000) },
			consents: { none: {} },
			accessTokens: { none: {} },
			refreshTokens: { none: {} },
		},
	});
}
