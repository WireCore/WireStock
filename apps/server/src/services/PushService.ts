import prisma from '../database.js';
import type { User } from '../graphql/context.js';
import {
	canBookInSpace,
	canReadSpace,
} from '../graphql/policies/space.policy.js';
import { env } from '../lib/env.js';
import { type Locale, toLocale } from '../lib/mails.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';
import {
	fetchReceipts,
	logPush,
	type PushResult,
	sendMessages,
} from './ExpoPushClient.js';
import { lowStock } from './MinStockService.js';
import { moduleSelect, withModules } from './modules.js';
import { requiresTwoFactor } from './TwoFactorPolicyService.js';

/// Named as the space module and the field of `PushPreference`.
export type PushKind = 'shopping' | 'minStock';

/// At most one message per person, space and kind in this time.
const PAUSE_MS = 10 * 60_000;
/// Expo has the receipts after about 15 minutes, and keeps them for a day.
const RECEIPTS_MS = 15 * 60_000;
/// Before each attempt.
const ATTEMPTS_MS = [0, 2_000, 8_000, 30_000];
/// A phone that is off for longer gets no message about something this old, to
/// which the person may have lost access meanwhile.
const TTL_SECONDS = 3600;

/// They name nothing from the space: they pass through Expo, Apple and Google
/// and show on a locked phone.
const TITLES: Record<Locale, Record<PushKind, string>> = {
	de: {
		shopping: 'Einkaufsliste geändert',
		minStock: 'Mindestbestand unterschritten',
	},
	en: {
		shopping: 'Shopping list changed',
		minStock: 'Below minimum stock',
	},
};
const BODY: Record<Locale, string> = {
	de: 'Zum Ansehen tippen',
	en: 'Tap to view',
};

/// Whoever got a message less than `PAUSE_MS` ago, and whether something came
/// since.
/// shortcut: in the memory of one process, so a restart loses a pending last
/// message and the receipts; store them once WireStock runs as several instances.
const pauses = new Map<string, boolean>();

const wait = (ms: number) =>
	new Promise<void>((resolve) => setTimeout(resolve, ms).unref());

/// Tries `work` a few times; gives up with a log line, never throws.
async function insist(what: string, work: () => Promise<void>) {
	let reason: unknown;
	for (const ms of ATTEMPTS_MS) {
		if (ms) await wait(ms);
		try {
			return await work();
		} catch (error) {
			// The name only: a message may carry a token.
			reason = (error as Error).name;
		}
	}
	logPush(`${what} given up`, reason);
}

/// Tells the others about a change by `actorId`. Call it after the commit: it
/// returns at once and never fails.
export function tellOthers(kind: PushKind, spaceId: string, actorId: string) {
	if (!env.EXPO_PUSH) return;
	void insist('lookup', async () => {
		const people = new Set(
			(await phonesOf(kind, spaceId)).map((p) => p.session.userId)
		);
		people.delete(actorId);
		const free = [];
		for (const id of people) {
			const key = `${kind}:${spaceId}:${id}`;
			if (pauses.has(key)) pauses.set(key, true);
			else free.push(id);
		}
		start(kind, spaceId, free);
	});
}

/// Sends to these people and opens their pause. At its end those get a last
/// message for whom something came meanwhile, about the minimum only while
/// something is still below it.
function start(kind: PushKind, spaceId: string, userIds: string[]) {
	if (!userIds.length) return;
	const keyOf = (id: string) => `${kind}:${spaceId}:${id}`;
	for (const id of userIds) pauses.set(keyOf(id), false);
	void deliver(kind, spaceId, userIds).then(async () => {
		await wait(PAUSE_MS);
		const waiting = userIds.filter((id) => pauses.get(keyOf(id)));
		let current = true;
		if (kind === 'minStock' && waiting.length) {
			// What comes during the lookup is news in any case.
			for (const id of waiting) pauses.set(keyOf(id), false);
			await insist('stock lookup', async () => {
				current = (await lowStock(spaceId)).length > 0;
			});
		}
		const again = userIds.filter(
			(id) => pauses.get(keyOf(id)) || (current && waiting.includes(id))
		);
		for (const id of userIds) pauses.delete(keyOf(id));
		start(kind, spaceId, again);
	});
}

/// The phones, with a live session, of people who want this kind and have any
/// tie to the space. What they may do there says `mayKnow`.
const phonesOf = (kind: PushKind, spaceId: string, userIds?: string[]) => {
	const here = { some: { id: spaceId } };
	const granted = { some: { spaceId } };
	return prisma.pushToken.findMany({
		where: {
			session: {
				expiresAt: { gt: new Date() },
				userId: userIds && { in: userIds },
				user: {
					AND: [
						{
							OR: [
								{ spaces: here },
								{
									memberships: {
										some: {
											organization: { spaces: here },
										},
									},
								},
								{ spaceGrants: granted },
								{
									teamMemberships: {
										some: {
											team: { spaceGrants: granted },
										},
									},
								},
							],
						},
						{
							OR: [
								{ pushPreference: null },
								{ pushPreference: { [kind]: true } },
							],
						},
					],
				},
			},
		},
		select: {
			token: true,
			session: { select: { userId: true, user: true } },
		},
	});
};

/// Whether the person may see now what a message of this kind is about.
async function mayKnow(kind: PushKind, spaceId: string, user: User) {
	const ctx = { user, prisma };
	return (
		(kind === 'shopping'
			? await canReadSpace(ctx, spaceId)
			: await canBookInSpace(ctx, spaceId)) &&
		!(await requiresTwoFactor(user))
	);
}

/// One message to each phone of these people. The rights are read afresh for
/// every attempt.
async function deliver(kind: PushKind, spaceId: string, userIds: string[]) {
	const started = new Date();
	const answered = new Set<string>();
	const tickets = new Map<string, string>();
	const gone: string[] = [];
	await insist('message', async () => {
		const space = await prisma.space.findUnique({
			where: { id: spaceId },
			select: moduleSelect,
		});
		const [view] = await withModules(prisma, space ? [space] : []);
		if (!view?.modules.includes(kind)) return;
		const phones = (await phonesOf(kind, spaceId, userIds)).filter(
			(p) => !answered.has(p.token)
		);
		const may = new Map<string, boolean>();
		for (const { session } of phones) {
			const { userId, user } = session;
			if (may.has(userId)) continue;
			may.set(userId, await mayKnow(kind, spaceId, user));
		}
		await sendMessages(
			phones
				.filter((p) => may.get(p.session.userId))
				.map(({ token, session }) => {
					const locale = toLocale(session.user.locale);
					return {
						to: token,
						// eslint-disable-next-line security/detect-object-injection -- closed unions
						title: TITLES[locale][kind],
						// eslint-disable-next-line security/detect-object-injection -- closed union
						body: BODY[locale],
						data: { kind, spaceId },
						ttl: TTL_SECONDS,
						priority: 'high',
					};
				}),
			({ to }, ticket) => {
				answered.add(to);
				if (ticket?.id) tickets.set(ticket.id, to);
				if (failedForGood(ticket)) gone.push(to);
			}
		);
	});
	await forget(gone, started);
	if (tickets.size) void checkReceipts(tickets, started);
}

/// Whether Expo no longer reaches the phone; logs any other error.
function failedForGood(result?: PushResult) {
	if (result?.status !== 'error') return false;
	const reason = result.details?.error;
	if (reason === 'DeviceNotRegistered') return true;
	logPush('not delivered', reason);
	return false;
}

async function checkReceipts(tickets: Map<string, string>, started: Date) {
	await wait(RECEIPTS_MS);
	await insist('receipts', async () => {
		const gone = (await fetchReceipts([...tickets.keys()]))
			.filter(([, receipt]) => failedForGood(receipt))
			.map(([id]) => tickets.get(id) ?? '');
		await forget(gone, started);
	});
}

/// Removes tokens, except those an app registered again since.
async function forget(tokens: string[], before: Date) {
	if (!tokens.length) return;
	await insist('clean-up', async () => {
		await prisma.pushToken.deleteMany({
			where: { token: { in: tokens }, createdAt: { lte: before } },
		});
	});
}

/// Stores the token for the session; false while push is off.
export async function registerToken(sessionId: string, token: string) {
	if (!/^Expo(nent)?PushToken\[[\w-]{1,150}\]$/.test(token)) {
		throw new HttpError(400, ErrorCodes.VALIDATION);
	}
	if (!env.EXPO_PUSH) return false;
	// One statement: it also deletes the row of another session with this token.
	await prisma.$executeRaw`REPLACE INTO PushToken (sessionId, token, createdAt)
		VALUES (${sessionId}, ${token}, ${new Date()})`;
	return true;
}

export async function unregisterToken(sessionId: string) {
	await prisma.pushToken.deleteMany({ where: { sessionId } });
	return true;
}

/// Deletes the tokens of expired sessions; an instance that sends nothing
/// keeps none at all.
export async function purgeTokens(now: Date) {
	await prisma.pushToken.deleteMany({
		where: env.EXPO_PUSH ? { session: { expiresAt: { lt: now } } } : {},
	});
}

export const preferencesOf = async (userId: string) =>
	(await prisma.pushPreference.findUnique({ where: { userId } })) ?? {
		shopping: true,
		minStock: true,
	};

/// One statement, so parallel first changes do not fail; what is not given
/// stays as it is.
export async function setPreferences(
	userId: string,
	input: { shopping?: boolean | null; minStock?: boolean | null }
) {
	const shopping = input.shopping ?? null;
	const minStock = input.minStock ?? null;
	await prisma.$executeRaw`
		INSERT INTO PushPreference (userId, shopping, minStock)
		VALUES (${userId}, COALESCE(${shopping}, TRUE), COALESCE(${minStock}, TRUE))
		ON DUPLICATE KEY UPDATE
			shopping = COALESCE(${shopping}, shopping),
			minStock = COALESCE(${minStock}, minStock)`;
	return preferencesOf(userId);
}
