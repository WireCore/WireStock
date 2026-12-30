import type { ResultOf } from '@graphql-typed-document-node/core';
import { useSyncExternalStore } from 'react';
import { gql, GqlError } from './api';
import { getAccount } from './auth';
import type { Booking, Row } from './booking';
import { serverReady, serverUrl } from './config';
import { readableCopy, writeRows } from './copy';
import { syncSpace } from './copySync';
import { queryClient } from './queryClient';
import {
	addShoppingDocument,
	bookDocument,
	checkShoppingDocument,
} from './spaces';
import { storage } from './storage';

/// The mutations that can wait in the queue, by name.
const MUTATIONS = {
	book: bookDocument,
	addShopping: addShoppingDocument,
	checkShopping: checkShoppingDocument,
};
export type MutationName = keyof typeof MUTATIONS;

export type QueueEntry = {
	/// The movement id (or the client id of the shopping change): the server
	/// applies it once, however often it is sent.
	id: string;
	accountId: string;
	serverUrl: string;
	spaceId: string;
	mutation: MutationName;
	variables: Record<string, unknown>;
	/// What the lists show, e.g. "Verbrauch · Milch · 1 l".
	label: string;
	/// For the shown stock (`shownStock.ts`): what a booking is about. Missing
	/// in entries of an app before 0.3 and where it changes no known stock.
	names?: Pick<Booking, 'product' | 'location' | 'toLocation'>;
	createdAt: number;
	attempts: number;
	/// When it was first sent without a clear answer: the server may have
	/// booked it. Set before sending, so a killed app knows it too.
	unanswered?: number;
	/// Server errors (INTERNAL, also a proxy's 5xx page) so far.
	serverErrors?: number;
	lastError?: { code: string; message: string; max?: number };
};

export type QueueState = { pending: QueueEntry[]; failed: QueueEntry[] };

const KEY = 'wirestock.queue';
/// Refusals that the same request will get again: the entry waits in „Prüfen“.
const REJECTED = new Set([
	'VALIDATION',
	'NOT_FOUND',
	'A-FORBIDDEN',
	'WC-SUS',
	'WC-LIM',
	'CONFLICT',
]);
/// A server error this often: the entry waits in „Prüfen“ instead of blocking
/// the queue for ever.
const MAX_SERVER_ERRORS = 5;
/// A booking whose answer does not come is sent again (the server replays it).
const TIMEOUT_MS = 20_000;
const BACKOFF_MS = [5_000, 15_000, 60_000, 300_000];

const empty: QueueState = { pending: [], failed: [] };
let raw: string | null | undefined;
let state = empty;
const listeners = new Set<() => void>();

/// The stored queue of every account; the same object while it is unchanged.
export function queueState(): QueueState {
	const stored = storage.getItemSync(KEY);
	if (stored !== raw) {
		raw = stored;
		try {
			state = stored ? (JSON.parse(stored) as QueueState) : empty;
		} catch {
			// A broken store must not break every screen; it starts empty.
			state = empty;
			raw = JSON.stringify(empty);
			storage.setItemSync(KEY, raw);
		}
	}
	return state;
}

function save(change: (current: QueueState) => QueueState) {
	const next = change(queueState());
	raw = JSON.stringify(next);
	storage.setItemSync(KEY, raw);
	state = next;
	listeners.forEach((listener) => listener());
}

const without = (list: QueueEntry[], id: string) =>
	list.filter((e) => e.id !== id);

/// Queues a request for the signed-in account and server; false when the id
/// is queued already (the same request).
export function enqueue(
	entry: Pick<
		QueueEntry,
		'id' | 'spaceId' | 'mutation' | 'variables' | 'label' | 'names'
	>
): boolean {
	const accountId = getAccount();
	const server = serverUrl();
	if (!accountId || !server) throw new Error('Not signed in');
	const { pending, failed } = queueState();
	if ([...pending, ...failed].some((e) => e.id === entry.id)) return false;
	save((s) => ({
		pending: [
			...s.pending,
			{
				...entry,
				accountId,
				serverUrl: server,
				createdAt: Date.now(),
				attempts: 0,
			},
		],
		failed: s.failed,
	}));
	return true;
}

/// Sends a refused entry again, with the same id, after the others.
export function retry(id: string): void {
	save(({ pending, failed }) => ({
		pending: [
			...pending,
			// Five server errors again before it comes back here.
			...failed
				.filter((e) => e.id === id)
				.map((e) => ({ ...e, serverErrors: 0 })),
		],
		failed: without(failed, id),
	}));
}

/// Drops a refused entry; the shown stock does not have it any more.
export function discard(id: string): void {
	save(({ pending, failed }) => ({ pending, failed: without(failed, id) }));
	void queryClient.invalidateQueries({ queryKey: ['shopping'] });
}

/// Only the signed-in account's entries for the current server go out and show.
export const isMine = (e: QueueEntry) =>
	e.accountId === getAccount() && e.serverUrl === serverUrl();

/// The signed-in account's entries for this server not sent yet (pending or
/// in „Prüfen“), of one space or all: signing out or changing the server hides
/// them.
export function unsentCount(spaceId?: string): number {
	const { pending, failed } = queueState();
	return [...pending, ...failed].filter(
		(e) => isMine(e) && (!spaceId || e.spaceId === spaceId)
	).length;
}

/// An entry whose answer does not come for this long, although others do, must
/// not keep the copy from syncing for ever.
const MAX_UNANSWERED_MS = 24 * 3_600_000;

/// Whether the server may have booked a waiting entry of the space already:
/// stock loaded now could contain it, and the shown stock would count it twice.
export const mayBeBooked = (spaceId: string): boolean =>
	queueState().pending.some(
		(e) =>
			isMine(e) &&
			e.spaceId === spaceId &&
			e.unanswered !== undefined &&
			Math.abs(Date.now() - e.unanswered) < MAX_UNANSWERED_MS
	);

/// The variables as they go out. The phone's clock at this attempt lets the
/// server correct `occurredAt`; it is not stored, a retry has another one.
function outgoing({ mutation, variables }: QueueEntry) {
	const sentAt = new Date().toISOString();
	const input = variables.input as { receive?: object };
	if (mutation === 'book') return { input: { ...input, sentAt } };
	return mutation === 'checkShopping' && input.receive
		? { input: { ...input, receive: { ...input.receive, sentAt } } }
		: variables;
}

/// The stock rows a sent entry changed, as the server has them now.
const rowsAfter = (
	answer: Partial<
		ResultOf<typeof bookDocument> & ResultOf<typeof checkShoppingDocument>
	>
): Row[] =>
	answer.book?.stockItems ?? answer.checkShoppingItem?.bookedStockItems ?? [];

/// Puts rows of an answer into the shown stock: the copy, else the lists the
/// server's queries loaded.
function storeRows(spaceId: string, rows: Row[]) {
	if (!rows.length) return;
	writeRows(spaceId, { stockItems: rows });
	if (readableCopy(spaceId)) return;
	const ids = new Set(rows.map((r) => r.id));
	const left = rows.filter((r) => Number(r.quantity) !== 0);
	for (const [key, list] of queryClient.getQueriesData<Row[]>({
		queryKey: ['stock', spaceId],
	})) {
		const known = new Set(list?.map((r) => r.id));
		// Whether a new row fits a filter shows with the next load.
		const filtered = key.slice(2).some((part) => part);
		queryClient.setQueryData<Row[]>(
			key,
			list && [
				...list.flatMap((r) =>
					ids.has(r.id) ? left.filter((l) => l.id === r.id) : [r]
				),
				...left.filter((r) => !filtered && !known.has(r.id)),
			]
		);
	}
}

let running: Promise<void> | undefined;
let again = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let failures = 0;

/// Sends the queue one entry at a time, in order (the server allows 5 s per
/// booking). One flush at a time; a call during a flush runs it once more.
/// Nothing goes out before the server is known to be new enough.
export function flush(): Promise<void> {
	if (!serverReady()) return Promise.resolve();
	if (running) {
		again = true;
		return running;
	}
	running = (async () => {
		do again = false;
		while ((await send()) && again);
	})().finally(() => (running = undefined));
	return running;
}

/// False when it stopped: no network (retried later) or a refused token
/// (sent once that account signs in again).
async function send(): Promise<boolean> {
	clearTimeout(timer);
	const changed = new Set<string>();
	try {
		for (;;) {
			const entry = queueState().pending.find(isMine);
			if (!entry) {
				failures = 0;
				return true;
			}
			const change = (next: Partial<QueueEntry>) =>
				save((s) => ({
					...s,
					pending: s.pending.map((e) =>
						e.id === entry.id ? { ...e, ...next } : e
					),
				}));
			change({ unanswered: entry.unanswered ?? Date.now() });
			const abort = new AbortController();
			const timeout = setTimeout(() => abort.abort(), TIMEOUT_MS);
			try {
				const answer = await gql(
					// shortcut: the variables were typed when queued; the union of
					// documents cannot be narrowed by the stored name.
					MUTATIONS[entry.mutation] as typeof bookDocument,
					outgoing(entry) as never,
					abort.signal
				);
				// Booked now or before (a replay): done either way. The rows and
				// the entry change in one step, so the shown amount never jumps.
				if (isMine(entry)) {
					try {
						storeRows(entry.spaceId, rowsAfter(answer));
					} catch {
						// E.g. a full disk: the entry must go all the same.
					}
				}
				save(({ pending, failed }) => ({
					pending: without(pending, entry.id),
					failed,
				}));
				changed.add(entry.spaceId);
			} catch (error) {
				const code = error instanceof GqlError ? error.code : 'NETWORK';
				const serverErrors =
					(entry.serverErrors ?? 0) + (code === 'INTERNAL' ? 1 : 0);
				const failed: QueueEntry = {
					...entry,
					// A clear refusal booked nothing, but an earlier attempt may
					// have.
					unanswered:
						code === 'NETWORK' || code === 'INTERNAL'
							? (entry.unanswered ?? Date.now())
							: entry.unanswered,
					attempts: entry.attempts + 1,
					serverErrors,
					lastError: {
						code,
						message: error instanceof Error ? error.message : '',
						max: error instanceof GqlError ? error.max : undefined,
					},
				};
				if (REJECTED.has(code) || serverErrors >= MAX_SERVER_ERRORS) {
					save((s) => ({
						pending: without(s.pending, entry.id),
						failed: [...s.failed, failed],
					}));
					changed.add(entry.spaceId);
					continue;
				}
				change(failed);
				// Offline, timeout, rate limit or a server error: try again later.
				if (code !== 'A-AUTH') {
					const delay =
						BACKOFF_MS[Math.min(failures++, BACKOFF_MS.length - 1)];
					timer = setTimeout(() => void flush(), delay);
				}
				return false;
			} finally {
				clearTimeout(timeout);
			}
		}
	} finally {
		for (const spaceId of changed) {
			void syncSpace(spaceId);
			// Only without a copy it is asked for.
			void queryClient.invalidateQueries({
				queryKey: ['stock', spaceId],
			});
		}
		if (changed.size) {
			void queryClient.invalidateQueries({ queryKey: ['shopping'] });
		}
	}
}

export function subscribeQueue(listener: () => void) {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

/// The queue for screens.
export function useQueue(): QueueState {
	return useSyncExternalStore(subscribeQueue, queueState);
}
