import type { ResultOf } from '@graphql-typed-document-node/core';
import { newMovementId } from '@wirestock/client';
import { useSyncExternalStore } from 'react';
import { t } from '../i18n';
import { gql, GqlError } from './api';
import { getAccount } from './auth';
import type { Booking, Device, Row, RowKey } from './booking';
import { serverReady, serverUrl } from './config';
import {
	assignmentsKey,
	deviceKey,
	productKey,
	projectKey,
	settingKey,
} from './context';
import {
	foldCode,
	lotFinder,
	copyProduct,
	copySetting,
	copyStock,
	keptSpaces,
	readableCopy,
	writeRows,
	type CopyProduct,
} from './copy';
import {
	deviceDocument,
	issueDeviceDocument,
	returnDeviceDocument,
	type Assignment,
	type DeviceAnswer,
} from './deviceData';
import { countLineDocument, storeLine, type CountLine } from './countData';
import {
	inputOf,
	joinEdits,
	keptProductDocument,
	productDocument,
	sameValue,
	setSettingDocument,
	settleEdits,
	updateProductDocument,
	valueOf,
	withValues,
	type CopySetting,
	type Field,
	type FieldEdit,
	type ProductEdit,
	type ServerValues,
} from './productEdit';
import { queryClient } from './queryClient';
import {
	addShoppingDocument,
	almostEmptyDocument,
	bookDocument,
	checkShoppingDocument,
	openLinesDocument,
	removeShoppingDocument,
} from './spaces';
import { storage } from './storage';

/// The mutations that can wait in the queue, by name.
export const MUTATIONS = {
	book: bookDocument,
	addShopping: addShoppingDocument,
	checkShopping: checkShoppingDocument,
	almostEmpty: almostEmptyDocument,
	removeShopping: removeShoppingDocument,
	updateProduct: updateProductDocument,
	setSetting: setSettingDocument,
	countLine: countLineDocument,
	issueDevice: issueDeviceDocument,
	returnDevice: returnDeviceDocument,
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
	names?: Pick<
		Booking,
		'product' | 'location' | 'toLocation' | 'lot' | 'project'
	> & {
		/// The devices it is about, and who gets one.
		devices?: Device[];
		person?: { userId: string | null; name: string };
		/// The dates and lot of the row it names, for when that is not listed
		/// any more.
		row?: RowKey;
	};
	/// Of `updateProduct` and `setSetting`; the input is made from it.
	edit?: ProductEdit;
	/// Of `almostEmpty`.
	mark?: {
		name: string;
		/// The open lines before the mark was first sent. Without them it never
		/// left the phone.
		known?: string[];
		/// When it was taken back while it may have been on its way: its line
		/// goes again.
		undone?: number;
	};
	/// Of a `removeShopping` that takes a mark back: the line as the mark made
	/// it, and when the person asked for it.
	undo?: { revision: number; at: number };
	/// Of `countLine`: the line as this count makes it, with the stock expected
	/// at that moment.
	line?: CountLine;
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
	lastError?: {
		code: string;
		message: string;
		max?: number;
		reason?: string;
		/// The custom field a FIELD_GONE or FIELD_VALUE is about.
		fieldId?: string;
		/// The date the batch of a LOT_DATE has.
		expiresOn?: string;
		/// The serial numbers a SERIAL_… is about.
		codes?: string[];
	};
};

export type QueueState = { pending: QueueEntry[]; failed: QueueEntry[] };

const KEY = 'wirestock.queue';
/// Refusals that the same request will get again: the entry waits in „Prüfen“.
/// `UNIT` is the app's own (`checkUnit`).
const REJECTED = new Set([
	'VALIDATION',
	'NOT_FOUND',
	'A-FORBIDDEN',
	'WC-SUS',
	'WC-LIM',
	'CONFLICT',
	'UNIT',
]);
/// A server error this often: the entry waits in „Prüfen“ instead of blocking
/// the queue for ever.
const MAX_SERVER_ERRORS = 5;
/// A booking whose answer does not come is sent again (the server replays it).
const TIMEOUT_MS = 20_000;
/// An undo is for a wrong tap and may wait out a short gap in the network.
/// Later others may count on the line, and a repeated mark leaves no trace on
/// it, so the line stays.
const MAX_UNDO_MS = 10 * 60_000;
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

export type NewEntry = Pick<
	QueueEntry,
	| 'id'
	| 'spaceId'
	| 'mutation'
	| 'variables'
	| 'label'
	| 'names'
	| 'edit'
	| 'mark'
	| 'line'
>;

/// Queues requests for the signed-in account and server in one write, all or
/// none. Those whose id is queued already (the same request) are left out; false
/// when nothing is left.
export function enqueueAll(entries: NewEntry[]): boolean {
	const accountId = getAccount();
	const server = serverUrl();
	if (!accountId || !server) throw new Error('Not signed in');
	const { pending, failed } = queueState();
	const known = new Set([...pending, ...failed].map((e) => e.id));
	const added = entries
		.filter((e) => !known.has(e.id))
		.map((entry) => ({
			...entry,
			accountId,
			serverUrl: server,
			createdAt: Date.now(),
			attempts: 0,
		}));
	if (!added.length) return false;
	save((s) => ({ ...s, pending: [...s.pending, ...added] }));
	return true;
}

export const enqueue = (entry: NewEntry): boolean => enqueueAll([entry]);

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

/// The revision all values before are safe with: a form may be older than the
/// waiting edit, or show a value of it. One too old only costs a comparison.
const oldest = (a: { revision: number }, b?: { revision: number }) =>
	Math.min(a.revision, b?.revision ?? a.revision);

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
			edit: { ...edit, revision: oldest(edit, waiting?.edit) },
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
		edit: { ...edit, revision: oldest(edit, waiting.edit), fields },
	};
	save((s) => ({
		...s,
		pending: s.pending.flatMap((e) =>
			e.id !== waiting.id ? [e] : fields.length ? [joined] : []
		),
	}));
}

/// A product or its setting as it is shown: with the edits that still wait.
/// Those in „Prüfen“ do not count. The revision is the oldest of them, as the
/// person sees the own value and not what a newer row has there.
export const withEdits = <T extends object>(
	row: T & { revision?: number },
	mutation: EditName,
	spaceId: string,
	productId: string,
	{ pending }: QueueState
): T =>
	pending.reduce(
		(shown, e) =>
			isMine(e) && edits(e, mutation, spaceId, productId)
				? {
						...withValues(shown, e.edit!.fields),
						...(shown.revision !== undefined && {
							revision: Math.min(
								shown.revision,
								e.edit!.revision
							),
						}),
					}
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
/// `done`: the entry itself is on the server and leaves the queue.
function settled(
	state: QueueState,
	entry: QueueEntry,
	server: ServerValues,
	done: boolean
): QueueState {
	const { failed } = state;
	const pending = done ? without(state.pending, entry.id) : state.pending;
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
	const open = failed.find((e) => isConflict(e) && same(e));
	// What the person sent or decided since is newer than the open question.
	const anew = [...(done ? [entry] : []), ...waiting].flatMap((e) =>
		e.edit!.fields.map((f) => f.field)
	);
	const older = refreshed(open?.edit?.fields ?? [], server).filter(
		(f) => !anew.includes(f.field)
	);
	const asked = [...older, ...conflicts];
	const others = failed.filter((e) => e !== open);
	if (!asked.length) return { pending: rest, failed: others };
	const conflict: QueueEntry = {
		...(open ?? { ...entry, id: newMovementId(), unanswered: undefined }),
		lastError: { code: 'CONFLICT', message: '' },
		edit: { ...entry.edit!, revision, fields: asked },
	};
	return { pending: rest, failed: [...others, conflict] };
}

/// The fields of a conflict against what the server has now, without those that
/// are the same on both sides by now.
const refreshed = (fields: FieldEdit[], server: ServerValues) =>
	fields
		.map((f) => ({ ...f, before: valueOf(server, f.field) }))
		.filter((f) => !sameValue(f.field, f.before, f.mine));

/// Brings the open conflicts of a space up to what a sync stored in its copy.
export function refreshConflicts(spaceId: string): void {
	const fresh = new Map<string, ProductEdit>();
	for (const e of queueState().failed) {
		if (!e.edit || !isConflict(e) || !isMine(e) || e.spaceId !== spaceId)
			continue;
		const id = e.edit.product.id;
		const row: ServerValues | null =
			e.mutation === 'updateProduct'
				? copyProduct(spaceId, id)
				: copySetting(spaceId, id);
		if (row && row.revision > e.edit.revision)
			fresh.set(e.id, {
				...e.edit,
				revision: row.revision,
				fields: refreshed(e.edit.fields, row),
			});
	}
	if (!fresh.size) return;
	save((s) => ({
		...s,
		failed: s.failed
			.map((e) => ({ ...e, edit: fresh.get(e.id) ?? e.edit }))
			.filter((e) => !e.edit || e.edit.fields.length),
	}));
}

/// Sends a refused entry again, with the same id, after the others.
export const retry = (id: string): void => retryAs(id, (e) => e);

/// The return of a device that was handed out by the entry `id`.
const returns = (id: string) => (e: QueueEntry) =>
	e.mutation === 'returnDevice' &&
	(e.variables.input as { assignmentId: string }).assignmentId === id;

/// The same with a change. What the server refused it did not store, so the same
/// id may come with other content. The return of a hand-out goes behind it.
export function retryAs(
	id: string,
	change: (entry: QueueEntry) => QueueEntry
): void {
	const behind = returns(id);
	save(({ pending, failed }) => ({
		pending: [
			...pending.filter((e) => !behind(e)),
			// Five server errors again before it comes back here.
			...failed
				.filter((e) => e.id === id)
				.map((e) => ({
					...change(e),
					serverErrors: 0,
					kept: undefined,
				})),
			...pending.filter(behind),
			...failed.filter(behind).map((e) => ({ ...e, serverErrors: 0 })),
		],
		failed: failed.filter((e) => e.id !== id && !behind(e)),
	}));
}

/// The custom field a refused edit failed on: it was deleted, or does not take
/// the value any more.
export const refusedField = ({
	edit,
	lastError,
}: QueueEntry): FieldEdit | undefined =>
	lastError?.reason === 'FIELD_GONE' || lastError?.reason === 'FIELD_VALUE'
		? edit?.fields.find((f) => f.field === `custom:${lastError.fieldId}`)
		: undefined;

/// Sends a refused edit again without one of its fields.
export function retryWithout(id: string, field: Field): void {
	save(({ pending, failed }) => ({
		pending,
		failed: failed.flatMap((e) => {
			if (e.id !== id || !e.edit) return [e];
			const fields = e.edit.fields.filter((f) => f.field !== field);
			return fields.length ? [{ ...e, edit: { ...e.edit, fields } }] : [];
		}),
	}));
	retry(id);
}

/// Drops a refused entry; the shown stock does not have it any more.
export function discard(id: string): void {
	save(({ pending, failed }) => ({ pending, failed: without(failed, id) }));
	void queryClient.invalidateQueries({ queryKey: ['shopping'] });
}

/// Per sent mark the entry that removes its line again; null when the product
/// was on the list before. Only for the seconds the app offers it.
const undos = new Map<string, QueueEntry | null>();

const pendingEntry = (id: string) =>
	queueState().pending.find((e) => e.id === id);

/// Whether a mark was sent; undefined when the server refused it.
export const markState = (
	id: string,
	{ pending, failed }: QueueState
): 'waiting' | 'sent' | undefined =>
	pending.some((e) => e.id === id)
		? 'waiting'
		: failed.some((e) => e.id === id)
			? undefined
			: 'sent';

/// Whether a mark can be taken back: it waits, or it made the line.
export const canUndo = (id: string): boolean => {
	const entry = pendingEntry(id);
	return entry ? !entry.mark?.undone : !!undos.get(id);
};

/// Takes a mark as almost empty back: drops it while it never left the phone,
/// else removes the line it made or makes.
export function undoMark(id: string): void {
	const undo = undos.get(id);
	undos.delete(id);
	save((s) => ({
		...s,
		pending: undo
			? [
					...s.pending,
					{ ...undo, undo: { ...undo.undo!, at: Date.now() } },
				]
			: s.pending.flatMap((e) =>
					e.id !== id || !e.mark
						? [e]
						: e.mark.known
							? [
									{
										...e,
										mark: { ...e.mark, undone: Date.now() },
									},
								]
							: []
				),
	}));
	void flush();
}

/// The queue after a mark was sent. The line is its own when it was not open
/// before and is not one that somebody else wrote meanwhile.
function marked(
	entry: QueueEntry,
	line: ResultOf<typeof almostEmptyDocument>['markAlmostEmpty']
) {
	const { mark, ...rest } = pendingEntry(entry.id) ?? entry;
	const own =
		!mark?.known?.includes(line.id) &&
		line.source === 'almostEmpty' &&
		line.createdById === entry.accountId;
	const undo: QueueEntry | null = own
		? {
				...rest,
				id: `undo-${line.id}`,
				mutation: 'removeShopping',
				variables: { id: line.id },
				undo: { revision: line.revision, at: mark?.undone ?? 0 },
				label: `${t('shopping.undo')} · ${entry.label}`,
				unanswered: undefined,
				serverErrors: 0,
				lastError: undefined,
			}
		: null;
	if (!mark?.undone) undos.set(entry.id, undo);
	save((s) => ({
		...s,
		pending: [
			// First, as the product may be marked again behind it.
			...(mark?.undone && undo ? [undo] : []),
			...without(s.pending, entry.id),
		],
	}));
}

/// Only the signed-in account's entries for the current server go out and show.
export const isMine = (e: QueueEntry) =>
	e.accountId === getAccount() && e.serverUrl === serverUrl();

/// The signed-in account's entries of one space, as the screens list them.
export const ofSpace = (spaceId: string, { pending, failed }: QueueState) => {
	const mine = (e: QueueEntry) => isMine(e) && e.spaceId === spaceId;
	return { pending: pending.filter(mine), failed: failed.filter(mine) };
};

/// The signed-in account's entries for this server not sent yet (pending or
/// in „Prüfen“), of one space or all: signing out or changing the server hides
/// them.
export function unsentCount(spaceId?: string): number {
	const { pending, failed } = queueState();
	return [...pending, ...failed].filter(
		(e) => isMine(e) && (!spaceId || e.spaceId === spaceId)
	).length;
}

/// The stock count an entry belongs to.
export const countOf = (e: QueueEntry) =>
	e.line && (e.variables.input as { countId: string }).countId;

/// An entry whose answer does not come for this long, although others do, must
/// not keep the copy from syncing for ever.
const MAX_UNANSWERED_MS = 24 * 3_600_000;

/// Whether the server may have booked a waiting entry of the space already:
/// stock loaded now could contain it, and the shown stock would count it twice.
/// Not for edits: they set a value, so twice is the same as once. Marks as almost
/// empty and counts change no stock.
export const mayBeBooked = (spaceId: string): boolean =>
	queueState().pending.some(
		(e) =>
			isMine(e) &&
			e.spaceId === spaceId &&
			!e.edit &&
			e.mutation !== 'almostEmpty' &&
			e.mutation !== 'removeShopping' &&
			e.mutation !== 'countLine' &&
			e.unanswered !== undefined &&
			Math.abs(Date.now() - e.unanswered) < MAX_UNANSWERED_MS
	);

/// The start of the id of a row or batch that the server does not know yet.
export const NEW = 'pending-';
/// The id of a batch or device until its receipt is sent. A code is one of its
/// product: another may have the same.
export const waitingLotId = (productId: string, code: string) =>
	`${NEW}${productId}/${foldCode(code)}`;
/// The code in such an id.
export const waitingCode = (id: string) => id.slice(id.indexOf('/') + 1);

/// An input with the ids of batches and devices that only waited here when it was
/// made: their receipt went out before it, so the copy has them by now.
/// shortcut: without a copy, or with the receipt refused, it is refused here. A
/// count has to be made again then, the rest can be sent again.
function withSentLots(
	{ spaceId, mutation, names }: QueueEntry,
	input: {
		productId?: string;
		lotId?: string;
		lotIds?: string[];
		rows?: { lotId?: string | null }[];
	}
) {
	const waits = (id?: string | null) => !!id?.startsWith(NEW);
	const { lotId, lotIds, rows } = input;
	if (
		![lotId, ...(lotIds ?? []), ...(rows ?? []).map((r) => r.lotId)].some(
			waits
		)
	)
		return input;
	const productId = input.productId ?? names!.product.id;
	const find = lotFinder(spaceId, [productId]);
	const idOf = (id: string) => {
		if (!waits(id)) return id;
		const lot = find(productId, waitingCode(id));
		if (!lot)
			throw new GqlError(
				'VALIDATION',
				'',
				undefined,
				mutation === 'countLine' ? 'LOT_ROWS' : 'DEVICE_UNSENT'
			);
		return lot.id;
	};
	return {
		...input,
		...(lotId && { lotId: idOf(lotId) }),
		...(lotIds && { lotIds: lotIds.map(idOf) }),
		...(rows && {
			rows: rows.map((r) =>
				r.lotId ? { ...r, lotId: idOf(r.lotId) } : r
			),
		}),
	};
}

/// The variables as they go out. The phone's clock at this attempt lets the
/// server correct `occurredAt` and `countedAt`; it is not stored, a retry has another one.
function outgoing(entry: QueueEntry) {
	const { mutation, variables, edit } = entry;
	if (edit)
		return {
			...variables,
			input: { ...inputOf(edit.fields), revision: edit.revision },
		};
	const sentAt = new Date().toISOString();
	const input = variables.input as Parameters<typeof withSentLots>[1] & {
		receive?: object;
	};
	if (
		mutation === 'book' ||
		mutation === 'countLine' ||
		mutation === 'issueDevice' ||
		mutation === 'returnDevice'
	)
		return { input: { ...withSentLots(entry, input), sentAt } };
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
	writeRows(spaceId, {
		stockItems: rows,
		// A new batch has its name before the next sync.
		lots: rows.flatMap((r) =>
			r.lot && r.lotId
				? [{ id: r.lotId, productId: r.product.id, ...r.lot }]
				: []
		),
	});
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

/// A device that came back as the server has it: a late return may have left it
/// nowhere, which its answer does not say. No answer: the return waits on and is
/// sent again, which books once. Null: the server cannot tell, a sync will.
async function deviceNow(
	spaceId: string,
	{ lot }: Assignment,
	signal: AbortSignal
) {
	try {
		return (await gql(deviceDocument, { spaceId, lotId: lot.id }, signal))
			.device;
	} catch (error) {
		if (
			error instanceof GqlError &&
			error.code !== 'A-AUTH' &&
			error.code !== 'RATE_LIMIT'
		)
			return null;
		throw error;
	}
}

/// Puts a device that went out or came back into the shown lists: out of its row,
/// or off the list and where it lies `now`.
function storeAssignment(
	spaceId: string,
	a: Assignment,
	now?: DeviceAnswer['device'] | null
) {
	const { lot, product, returnedAt } = a;
	writeRows(
		spaceId,
		returnedAt
			? { returnedAssignmentIds: [a.id] }
			: {
					assignments: [a],
					lots: [{ ...lot, productId: product.id, kind: 'serial' }],
					stockItems: copyStock(spaceId, { productId: product.id })
						.filter((r) => r.lotId === lot.id)
						.map((r) => ({ ...r, quantity: '0' })),
				}
	);
	queryClient.setQueryData<Assignment[]>(
		assignmentsKey(spaceId),
		(list) =>
			list && [
				...list.filter((o) => o.id !== a.id),
				...(returnedAt ? [] : [a]),
			]
	);
	if (now?.stockItem?.spaceId === spaceId)
		storeRows(spaceId, [now.stockItem]);
	// Handed out again since.
	if (now?.assignment?.spaceId === spaceId && !now.assignment.returnedAt)
		storeAssignment(spaceId, now.assignment);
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

/// The server does not know in which unit a minimum was entered, and a new base
/// unit does not change the setting's revision. Asked for right before sending:
/// the copy is synced only after the queue.
/// shortcut: a change between the two requests goes unnoticed, give the server
/// the unit when that matters.
async function checkUnit({ edit, variables }: QueueEntry, signal: AbortSignal) {
	const { product } = await gql(productDocument, variables as never, signal);
	if (product.baseUnit !== edit!.product.baseUnit)
		throw new GqlError('UNIT', product.baseUnit);
}

let sync: (spaceId: string) => void = () => undefined;
/// What loads a space again once something of it was sent. `copySync.ts` sets
/// it, as it needs the queue itself.
export const onSent = (load: typeof sync) => void (sync = load);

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
			const drop = () => {
				save((s) => ({
					...s,
					pending: without(s.pending, entry.id),
				}));
				changed.add(entry.spaceId);
			};
			const undoneAt = entry.undo?.at ?? entry.mark?.undone;
			if (
				undoneAt !== undefined &&
				Math.abs(Date.now() - undoneAt) > MAX_UNDO_MS
			) {
				drop();
				continue;
			}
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
				save((s) => settled(s, entry, row, done));
				changed.add(entry.spaceId);
			};
			try {
				if (entry.mutation === 'setSetting')
					await checkUnit(entry, abort.signal);
				if (entry.mark && !entry.mark.known) {
					const { shoppingList } = await gql(
						openLinesDocument,
						{ spaceId: entry.spaceId },
						abort.signal
					);
					// Taken back meanwhile.
					if (!pendingEntry(entry.id)) continue;
					change({
						mark: {
							...entry.mark,
							known: shoppingList.map((l) => l.id),
						},
					});
				}
				if (entry.undo) {
					const { shoppingList } = await gql(
						openLinesDocument,
						{ spaceId: entry.spaceId },
						abort.signal
					);
					const line = shoppingList.find(
						(l) => l.id === entry.variables.id
					);
					// Gone, or somebody edited it: it is theirs now.
					if (
						line?.source !== 'almostEmpty' ||
						line.revision !== entry.undo.revision
					) {
						drop();
						continue;
					}
				}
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
				if (entry.mark) {
					const { markAlmostEmpty } = answer as unknown as ResultOf<
						typeof almostEmptyDocument
					>;
					marked(entry, markAlmostEmpty);
					changed.add(entry.spaceId);
					continue;
				}
				if (entry.line) {
					const { countLine } = answer as unknown as ResultOf<
						typeof countLineDocument
					>;
					if (isMine(entry)) {
						try {
							storeLine(
								entry.spaceId,
								countOf(entry)!,
								countLine
							);
						} catch {
							// E.g. a full disk: the entry must go all the same.
						}
					}
					// No stock changed, so nothing has to be loaded.
					save((s) => ({
						...s,
						pending: without(s.pending, entry.id),
					}));
					continue;
				}
				const { issueDevice, returnDevice } = answer as Partial<
					ResultOf<typeof issueDeviceDocument> &
						ResultOf<typeof returnDeviceDocument>
				>;
				const device =
					returnDevice &&
					(await deviceNow(
						entry.spaceId,
						returnDevice,
						abort.signal
					));
				// Booked now or before (a replay): done either way. The rows and
				// the entry change in one step, so the shown amount never jumps.
				if (isMine(entry)) {
					try {
						storeRows(entry.spaceId, rowsAfter(answer));
						const moved = issueDevice ?? returnDevice;
						if (moved)
							storeAssignment(entry.spaceId, moved, device);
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
				const now = pendingEntry(entry.id);
				// A mark taken back before it was sent.
				if (!now) continue;
				// Taken back and refused, or a line that is gone already.
				if (
					REJECTED.has(code) &&
					(now.mark?.undone ||
						(entry.mutation === 'removeShopping' &&
							code === 'NOT_FOUND'))
				) {
					drop();
					continue;
				}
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
					...now,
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
						reason:
							error instanceof GqlError
								? error.reason
								: undefined,
						fieldId:
							error instanceof GqlError
								? error.fieldId
								: undefined,
						expiresOn:
							error instanceof GqlError
								? error.expiresOn
								: undefined,
						codes:
							error instanceof GqlError ? error.codes : undefined,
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
			sync(spaceId);
			// Only without a copy it is asked for.
			void queryClient.invalidateQueries({
				queryKey: ['stock', spaceId],
			});
			// What is on a project is never in the copy.
			void queryClient.invalidateQueries({
				queryKey: projectKey(spaceId),
			});
			for (const queryKey of [
				assignmentsKey(spaceId),
				deviceKey(spaceId),
			])
				void queryClient.invalidateQueries({ queryKey });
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
