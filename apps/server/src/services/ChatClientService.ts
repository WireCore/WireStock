import { createHash } from 'node:crypto';
import prisma from '../database.js';
import { type MovementType, Prisma } from '../generated/prisma/client.js';
import type { User } from '../graphql/context.js';
import { env } from '../lib/env.js';
import { publicUrl } from './InviteService.js';
import { requiresTwoFactor } from './TwoFactorPolicyService.js';

type Tx = Prisma.TransactionClient;

/// What every chat client gets.
export const CHAT_SCOPE = 'stock:read';
/// Booking and the shopping list, only when the person says so. The stored
/// permission (`OauthConsent.scopes`) decides, never what a token once got: so
/// switching it in the settings works for tokens already issued.
export const CHAT_WRITE_SCOPE = 'stock:write';
const DAYS_KEPT = 30;

/// How better-auth stores a token (`storeTokens: 'hashed'`).
const hashOf = (token: string) =>
	createHash('sha256').update(token).digest('base64url');

/// A client names itself: short, and without invisible characters, which can
/// turn the text around it. Cut between characters, as people see them.
function shown(name: string | null) {
	const clean = (name ?? '').replace(/\p{C}+/gu, ' ').trim();
	let cut = '';
	for (const { segment } of characters.segment(clean)) {
		if (cut.length + segment.length > 60) break;
		cut += segment;
	}
	return cut;
}
const characters = new Intl.Segmenter();

const hostOf = (clientId: string) => URL.parse(clientId)?.host ?? '';

const listOf = (json: string | null) =>
	JSON.parse(json ?? '[]') as string[] | null;

const allowsWriting = ({ scopes }: { scopes: string }) =>
	listOf(scopes)?.includes(CHAT_WRITE_SCOPE) ?? false;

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
	const consents = await prisma.oauthConsent.findMany({
		where: { userId: row.user.id, clientId: row.clientId },
		select: { id: true, scopes: true, createdAt: true },
	});
	const consent = consents.find((c) => c.createdAt <= row.createdAt);
	return consent
		? {
				user: row.user as User,
				clientId: row.clientId,
				clientName:
					shown(row.client.name) || hostOf(row.clientId).slice(0, 60),
				consentId: consent.id,
				scopes: listOf(row.scopes) ?? [],
				// Two questions answered at once may leave two rows.
				canWrite: env.MCP_WRITE && consents.every(allowsWriting),
			}
		: null;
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

/// What a write was about, for the person's list of calls: as far as it was known
/// when it was refused.
export type CallDetails = {
	type?: MovementType;
	product?: string;
	quantity?: number;
	unit?: string;
	location?: string;
	toLocation?: string;
	/// The same call again: nothing more was booked.
	repeated?: true;
	/// It was on the list already.
	exists?: true;
	/// `READ_ONLY`: without the right to write. `FAILED`: an error in WireStock.
	refused?: 'READ_ONLY' | 'REFUSED' | 'FAILED';
};

/// Which tool a client called and when, never what it asked of the stock; with
/// `details` what it wrote.
export async function recordCall(
	caller: ChatCaller,
	tool: string,
	details?: CallDetails
) {
	const now = new Date();
	await prisma.chatCall.create({
		data: {
			userId: caller.user.id,
			clientName: caller.clientName,
			tool,
			details,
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
	// Each for itself: much reading must not push out what was changed or refused.
	const last = (details: Prisma.ChatCallWhereInput['details']) =>
		prisma.chatCall.findMany({
			where: { userId, createdAt: { gt: daysAgo(now) }, details },
			orderBy: { id: 'desc' },
			take: 20,
		});
	const calls = [
		...(await last({ equals: Prisma.DbNull })),
		...(await last({ not: Prisma.DbNull })),
	].sort((a, b) => Number(b.id - a.id));
	return {
		/// Whether this instance lets chat clients write at all.
		canWrite: env.MCP_WRITE,
		clients: consents.map((c) => ({
			id: c.id,
			name: shown(c.client.name),
			host: hostOf(c.clientId),
			write: allowsWriting(c),
			createdAt: c.createdAt,
			lastUsedAt: c.lastUsedAt,
		})),
		calls: calls.map((c) => ({
			id: String(c.id),
			tool: c.tool,
			client: c.clientName,
			details: c.details as CallDetails | null,
			at: c.createdAt,
		})),
	};
}

const consentOf = (userId: string, id: string) =>
	prisma.oauthConsent.findFirst({
		where: { id, userId },
		select: { clientId: true },
	});

/// Lets one client of the person write, or only read from now on; false when it
/// is none of theirs.
export async function setChatWriting(
	userId: string,
	consentId: string,
	write: boolean
) {
	const consent = await consentOf(userId, consentId);
	if (!consent) return false;
	const where = { userId, clientId: consent.clientId };
	await prisma.$transaction(async (tx) => {
		for (const { id, scopes } of await tx.oauthConsent.findMany({
			where,
		})) {
			const others = (listOf(scopes) ?? []).filter(
				(s) => s !== CHAT_WRITE_SCOPE
			);
			await tx.oauthConsent.updateMany({
				where: { id },
				data: {
					scopes: JSON.stringify(
						write ? [...others, CHAT_WRITE_SCOPE] : others
					),
				},
			});
		}
	});
	return true;
}

/// Revokes one client of the person; false when it is none of theirs.
export async function revokeChatClient(userId: string, consentId: string) {
	const consent = await consentOf(userId, consentId);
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
