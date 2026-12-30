import type { ResultOf } from '@graphql-typed-document-node/core';
import { newMovementId } from '@wirestock/client';
import { useSyncExternalStore } from 'react';
import { gql, GqlError } from './api';
import { getAccount } from './auth';
import type { Booking, Row } from './booking';
import { serverReady, serverUrl } from './config';
import {
	copyProduct,
	keptSpaces,
	readableCopy,
	writeRows,
	type CopyProduct,
} from './copy';
import { syncSpace } from './copySync';
import {
	joinEdits,
	keptProductDocument,
	sameValue,
	setSettingDocument,
	settleEdits,
	updateProductDocument,
	valueOf,
	valuesOf,
	type CopySetting,
	type Field,
	type ProductEdit,
	type ServerValues,
} from './productEdit';
import { productKey, settingKey } from './products';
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
	updateProduct: updateProductDocument,
	setSetting: setSettingDocument,
};
export type MutationName = keyof typeof MUTATIONS;
export type EditName = 'updateProduct' | 'setSetting';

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
	/// Of `updateProduct` and `setSetting`; the input is made from it.
	edit?: ProductEdit;
	/// A refused edit whose product is gone: the one it was merged into, null
	/// when it was deleted.
	kept?: { id: string; name: string } | null;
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
		'id' | 'spaceId' | 'mutation' | 'variables' | 'label' | 'names' | 'edit'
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

/// Whether an entry edits this product, or its setting in this space. The
/// product itself is the same in all spaces of its owner.
const edits = (
	e: QueueEntry,
	mutation: MutationName,
	spaceId: string,
	productId: string
) =>
	e.edit?.product.id === productId &&
	e.mutation === mutation &&
	(mutation === 'updateProduct' || e.spaceId === spaceId);

/// Queues an edit. While one of the same product waits it joins that one, but
/// not one that is on its way: its answer tells about the older values.
export function enqueueEdit(entry: {
	spaceId: string;
	mutation: EditName;
	label: string;
	edit: ProductEdit;
}): void {
	const { spaceId, mutation, edit } = entry;
	const variables = { spaceId, id: edit.product.id };
	const waiting = queueState()
		.pending.filter(
			(e) => isMine(e) && edits(e, mutation, spaceId, edit.product.id)
		)
		.at(-1);
	if (!waiting?.edit || waiting.id === sending) {
		enqueue({
			...entry,
			id: newMovementId(),
			variables,
			// The values before may be those of the edit on its way.
			edit: {
				...edit,
				revision: waiting?.edit?.revision ?? edit.revision,
			},
		});
		return;
	}
	const fields = joinEdits(
		waiting.edit.fields,
		edit.fields,
		waiting.unanswered !== undefined
	);
	const joined = {
		...waiting,
		...entry,
		variables,
		edit: { ...edit, revision: waiting.edit.revision, fields },
	};
	save((s) => ({
		...s,
		pending: s.pending.flatMap((e) =>
			e.id !== waiting.id ? [e] : fields.length ? [joined] : []
		),
	}));
}

/// A product or its setting as it is shown: with the edits that still wait.
/// Those in „Prüfen“ do not count.
export const withEdits = <T extends object>(
	row: T,
	mutation: EditName,
	spaceId: string,
	productId: string,
	{ pending }: QueueState
): T =>
	pending.reduce(
		(shown, e) =>
			isMine(e) && edits(e, mutation, spaceId, productId)
				? { ...shown, ...valuesOf(e.edit!.fields) }
				: shown,
		row
	);

/// An edit in „Prüfen“ whose fields need a decision: `before` is what the
/// server has, `mine` the own value.
export const isConflict = (e: QueueEntry): boolean =>
	!!e.edit && e.lastError?.code === 'CONFLICT';

/// The conflicts about a product and its setting in the space.
export const conflictsOf = (
	spaceId: string,
	productId: string,
	{ failed }: QueueState
) =>
	failed.flatMap((e) =>
		e.edit &&
		isConflict(e) &&
		isMine(e) &&
		(edits(e, 'updateProduct', spaceId, productId) ||
			edits(e, 'setSetting', spaceId, productId))
			? [{ id: e.id, edit: e.edit }]
			: []
	);

/// Ends a conflict: the fields in `mine` go out with the own value, for the
/// others the server's stays.
export function decide(id: string, mine: Field[]): void {
	save(({ pending, failed }) => ({
		pending: [
			...pending,
			...failed
				.filter((e) => e.id === id && e.edit)
				.map((e) => ({
					...e,
					serverErrors: 0,
					edit: {
						...e.edit!,
						fields: e.edit!.fields.filter((f) =>
							mine.includes(f.field)
						),
					},
				}))
				.filter((e) => e.edit.fields.length),
		],
		failed: without(failed, id),
	}));
}

/// The queue after the server told what it has of the product of `entry`: the
/// waiting edits go on from there, a conflict goes to „Prüfen“, one per target.
function settled(
	{ pending, failed }: QueueState,
	entry: QueueEntry,
	server: ServerValues
): QueueState {
	const same = (e: QueueEntry) =>
		e.accountId === entry.accountId &&
		e.serverUrl === entry.serverUrl &&
		edits(e, entry.mutation, entry.spaceId, entry.edit!.product.id);
	const waiting = pending.filter(same);
	const { left, conflicts } = settleEdits(
		waiting.map((e) => e.edit!.fields),
		server
	);
	const next = new Map(waiting.map((e, i) => [e.id, left.at(i)!]));
	const { revision } = server;
	const rest = pending.flatMap((e) => {
		const fields = next.get(e.id);
		if (!fields) return [e];
		return fields.length
			? [
					{
						...e,
						unanswered: undefined,
						edit: { ...e.edit!, revision, fields },
					},
				]
			: [];
	});
	if (!conflicts.length) return { pending: rest, failed };
	const open = failed.find((e) => isConflict(e) && same(e));
	const older = (open?.edit?.fields ?? [])
		.filter((f) => !conflicts.some((c) => c.field === f.field))
		.map((f) => ({ ...f, before: valueOf(server, f.field) }))
		.filter((f) => !sameValue(f.field, f.before, f.mine));
	const conflict: QueueEntry = {
		...entry,
		id: open?.id ?? newMovementId(),
		unanswered: undefined,
		lastError: { code: 'CONFLICT', message: '' },
		edit: { ...entry.edit!, revision, fields: [...older, ...conflicts] },
	};
	return {
		pending: rest,
		failed: [...failed.filter((e) => e !== open), conflict],
	};
}

/// Sends a refused entry again, with the same id, after the others.
export function retry(id: string): void {
	save(({ pending, failed }) => ({
		pending: [
			...pending,
			// Five server errors again before it comes back here.
			...failed
				.filter((e) => e.id === id)
				.map((e) => ({ ...e, serverErrors: 0, kept: undefined })),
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
/// Not for edits: they set a value, so twice is the same as once.
export const mayBeBooked = (spaceId: string): boolean =>
	queueState().pending.some(
		(e) =>
			isMine(e) &&
			e.spaceId === spaceId &&
			!e.edit &&
			e.unanswered !== undefined &&
			Math.abs(Date.now() - e.unanswered) < MAX_UNANSWERED_MS
	);

/// The variables as they go out. The phone's clock at this attempt lets the
/// server correct `occurredAt`; it is not stored, a retry has another one.
function outgoing({ mutation, variables, edit }: QueueEntry) {
	if (edit)
		return {
			...variables,
			input: { ...valuesOf(edit.fields), revision: edit.revision },
		};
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

/// Puts a product or a setting of an answer where the screens read it; a
/// product in every space that has it.
function storeEdited({ spaceId, mutation, edit }: QueueEntry, row: object) {
	const id = edit!.product.id;
	if (mutation === 'updateProduct') {
		for (const kept of keptSpaces().keys())
			if (kept === spaceId || copyProduct(kept, id))
				writeRows(kept, { products: [row as CopyProduct] });
	} else writeRows(spaceId, { settings: [row as CopySetting] });
	if (readableCopy(spaceId)) return;
	const key = mutation === 'updateProduct' ? productKey : settingKey;
	queryClient.setQueryData(key(spaceId, id), row);
}

/// Where the product of a refused edit went: null when it was deleted,
/// undefined when nobody knows (no answer, no access) or it is still there.
async function keptProduct(
	{ edit, variables }: QueueEntry,
	signal: AbortSignal
) {
	try {
		const { product } = (
			await gql(keptProductDocument, variables as never, signal)
		).productChanges;
		return product?.id === edit!.product.id ? undefined : product;
	} catch {
		return undefined;
	}
}

/// The id of the entry that is on its way.
let sending: string | undefined;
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
			sending = entry.id;
			/// What the server has of the product now. The copy and the queue
			/// change in one step, so the shown values never jump.
			const answered = (row: ServerValues, done: boolean) => {
				if (isMine(entry)) {
					try {
						storeEdited(entry, row);
					} catch {
						// E.g. a full disk: the queue must go on all the same.
					}
				}
				save(({ pending, failed }) =>
					settled(
						{
							pending: done
								? without(pending, entry.id)
								: pending,
							failed,
						},
						entry,
						row
					)
				);
				changed.add(entry.spaceId);
			};
			try {
				const answer = await gql(
					// shortcut: the variables were typed when queued; the union of
					// documents cannot be narrowed by the stored name.
					MUTATIONS[entry.mutation] as typeof bookDocument,
					outgoing(entry) as never,
					abort.signal
				);
				if (entry.edit) {
					const { updateProduct, setProductSetting } =
						answer as Partial<
							ResultOf<typeof updateProductDocument> &
								ResultOf<typeof setSettingDocument>
						>;
					answered((updateProduct ?? setProductSetting)!, true);
					continue;
				}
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
				let code = error instanceof GqlError ? error.code : 'NETWORK';
				if (entry.edit && code === 'CONFLICT') {
					const row = (error as GqlError).current as
						ServerValues | undefined;
					if (row && row.revision !== entry.edit.revision) {
						answered(row, false);
						continue;
					}
					// Nothing to compare with: not for ever.
					code = 'INTERNAL';
				}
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
					// VALIDATION: it went between the check and the edit.
					if (
						entry.edit &&
						(code === 'NOT_FOUND' || code === 'VALIDATION')
					)
						failed.kept = await keptProduct(entry, abort.signal);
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
				sending = undefined;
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
