import type { VariablesOf } from '@graphql-typed-document-node/core';
import { graphql } from '@wirestock/api-types';
import {
	formatQuantity,
	formatUnits,
	inUnit,
	toBaseQuantity,
} from '@wirestock/client';
import { useMemo, useSyncExternalStore } from 'react';
import { t, type Locale } from '../i18n';
import { GqlError, gqlWithin } from './api';
import { receiptKey } from './auth';
import { inDays, toQuantity } from './booking';
import { locationsKey, ordersKey, shoppingKey } from './context';
import { copyLots, foldCode } from './copy';
import { syncSpace } from './copySync';
import { MAX_SERIALS, takenSerials } from './devices';
import {
	readIn,
	readingNotice,
	resolveLabel,
	targetNotice,
	type Notice,
	type Source,
} from './labels';
import { asksSerials, dateConflict, type LotEntry } from './lots';
import type { Order, OrderLine } from './orders';
import { queryClient } from './queryClient';
import { errorText, resolveCode } from './resolveCode';
import { spaceKey } from './spaces';
import { dateText } from './stock';
import { storage } from './storage';

export const receiveOrderDocument = graphql(`
	mutation AppReceiveOrder(
		$spaceId: ID!
		$id: ID!
		$input: ReceiveOrderInput!
	) {
		receiveOrder(spaceId: $spaceId, id: $id, input: $input) {
			order {
				...AppOrderFields
			}
		}
	}
`);

export type ReceiveInput = VariablesOf<typeof receiveOrderDocument>['input'];

/// What is typed for a line of an order. Null or 0: it did not come.
export type ReceiptRow = {
	lineId: string;
	/// What was open when the person looked, in base units.
	open: string;
	quantity: number | null;
	/// The amount is in the unit the line was ordered in.
	inUnit: boolean;
	locationId: string | null;
	lot: LotEntry;
	/// The serial numbers; null: it goes without.
	serials: string[] | null;
};

/// A goods receipt that is not booked yet. It is on the device from the first
/// change on until it is booked, and never in the queue.
export type Draft = {
	/// Of the receipt: however often it is sent, it is booked once.
	id: string;
	orderId: string;
	/// For the list, where the order may be missing by now.
	order: { number: string | null; supplier: string };
	note: string;
	rows: ReceiptRow[];
	/// Sent without an answer: it may be booked. The same form sends the same
	/// again, as what is open may have changed by it.
	sent?: { form: string; input: ReceiveInput };
	/// Booked with other content than the form has now.
	stored?: true;
	/// Two different ones were sent without an answer: one of them may be booked.
	mixed?: true;
};

type Space = { modules: string[] } | null | undefined;
type Places = { id: string }[] | undefined;

// The store, as the one of the scan mode.

type Stored = [spaceId: string, draft: Draft][];
let raw: string | null = null;
let stored: Stored = [];
const listeners = new Set<() => void>();

/// The same object while nothing changed.
function drafts(): Stored {
	const key = receiptKey();
	const now = key && storage.getItemSync(key);
	if (now !== raw) {
		raw = now;
		stored = [];
		try {
			const read = JSON.parse(now ?? '[]') as Stored;
			if (Array.isArray(read)) stored = read;
		} catch {
			// A damaged one counts as none.
		}
	}
	return stored;
}

function save(next: Stored) {
	const key = receiptKey();
	if (!key) return;
	storage.setItemSync(key, JSON.stringify(next));
	listeners.forEach((listener) => listener());
}

const others = (spaceId: string, orderId: string) =>
	drafts().filter(([id, d]) => id !== spaceId || d.orderId !== orderId);

export const draftsOf = (spaceId: string): Draft[] =>
	drafts()
		.filter(([id]) => id === spaceId)
		.map(([, draft]) => draft);

export const storedDraft = (spaceId: string, orderId: string) =>
	draftsOf(spaceId).find((d) => d.orderId === orderId);

export const editDraft = (spaceId: string, draft: Draft) =>
	save([...others(spaceId, draft.orderId), [spaceId, draft]]);

export const dropDraft = (spaceId: string, orderId: string) =>
	save(others(spaceId, orderId));

/// The receipts that are not booked yet in all spaces: a sign-out deletes them.
export const draftCount = (): number => drafts().length;

function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

/// `draftsOf` for screens.
export function useDrafts(spaceId: string): Draft[] {
	const all = useSyncExternalStore(subscribe, drafts);
	return useMemo(
		() => all.filter(([id]) => id === spaceId).map(([, draft]) => draft),
		[all, spaceId]
	);
}

// The form.

export const draftOf = (id: string, order: Order): Draft => ({
	id,
	orderId: order.id,
	order: { number: order.number, supplier: order.supplier.name },
	note: '',
	rows: [],
});

/// The unit a line was ordered in, with its content of then.
export const lineUnit = ({ unitName, unitQuantity, quantity }: OrderLine) =>
	unitName && unitQuantity
		? {
				id: 'unit',
				name: unitName,
				factor: String(Number(quantity) / Number(unitQuantity)),
			}
		: undefined;

/// What is open, in the unit it was ordered in when that is an even number.
export function newRow(line: OrderLine, now = new Date()): ReceiptRow {
	const unit = lineUnit(line);
	const units = unit && inUnit(line.open, unit.factor);
	const open = units || Number(line.open);
	return {
		lineId: line.id,
		open: line.open,
		quantity: open && !line.gone ? open : null,
		inUnit: !!units,
		locationId: line.suggestedLocationId,
		lot: {
			code: '',
			expiresOn:
				line.shelfLifeDays === null
					? null
					: inDays(line.shelfLifeDays, now),
		},
		serials: [],
	};
}

/// The form with a row for each open line. Rows that are there stay as they are,
/// whatever a later answer says; a line that is open again is added without an
/// amount, as nobody looked at it. The same object when none is missing.
export function withAllRows(draft: Draft, order: Order, now?: Date): Draft {
	const known = new Set(draft.rows.map((r) => r.lineId));
	const added = order.lines.filter((l) => Number(l.open) && !known.has(l.id));
	return added.length
		? {
				...draft,
				rows: [
					...draft.rows,
					...added.map((l) => ({
						...newRow(l, now),
						...(draft.rows.length && { quantity: null }),
					})),
				],
			}
		: draft;
}

const hasPlace = (row: ReceiptRow, places: Places) =>
	!!row.locationId &&
	(!places || places.some((p) => p.id === row.locationId));

/// The form with a changed or new row. Many lines go to one place: chosen for
/// one, it is taken for all without any.
export function withRow(draft: Draft, row: ReceiptRow, places: Places): Draft {
	const before = draft.rows.find((r) => r.lineId === row.lineId);
	const chosen = before && before.locationId !== row.locationId;
	const rows = before
		? draft.rows.map((r) => (r.lineId === row.lineId ? row : r))
		: [...draft.rows, row];
	return {
		...draft,
		rows:
			chosen && hasPlace(row, places)
				? rows.map((r) =>
						hasPlace(r, places)
							? r
							: { ...r, locationId: row.locationId }
					)
				: rows,
	};
}

/// The amount in base units, 0 for none; null when the server would refuse it.
/// Of a deleted article nothing can be received.
export function baseOf(row: ReceiptRow, line: OrderLine): number | null {
	if (!row.quantity || line.gone) return 0;
	const quantity = toQuantity(row.quantity);
	return (
		(quantity &&
			toBaseQuantity(
				quantity,
				(row.inUnit && lineUnit(line)?.factor) || 1
			)) ||
		null
	);
}

/// The lines with their row, in the order of the order.
const pairs = ({ rows }: Draft, { lines }: Order) =>
	lines.flatMap((line) => {
		const row = rows.find((r) => r.lineId === line.id);
		return row ? [{ row, line, base: baseOf(row, line) }] : [];
	});

/// What came, also an amount that is none yet: it has to be looked at.
export const arrivedRows = (draft: Draft, order: Order): ReceiptRow[] =>
	pairs(draft, order)
		.filter((p) => p.base !== 0)
		.map((p) => p.row);

/// "2 Ring (100 m)", or "70 m" when it is no even number of them.
export function openText(line: OrderLine, locale: Locale): string {
	const unit = lineUnit(line);
	const units = unit && inUnit(line.open, unit.factor);
	const base = formatQuantity(Number(line.open), line.baseUnit, locale);
	return units ? `${formatUnits(units, unit.name, locale)} (${base})` : base;
}

/// What is still missing after this receipt: "50 m Kabel".
export const restsOf = (draft: Draft, order: Order, locale: Locale) =>
	pairs(draft, order).flatMap(({ line, base }) => {
		const rest = Number(line.open) - (base ?? 0);
		return base !== null && rest > 0
			? [`${formatQuantity(rest, line.baseUnit, locale)} ${line.name}`]
			: [];
	});

/// The lines of which more came than is open, as the question names them.
export const overLines = (draft: Draft, order: Order, locale: Locale) =>
	pairs(draft, order).flatMap(({ line, base }) =>
		base !== null && base > Number(line.open)
			? [
					{
						id: line.id,
						text: t('receipt.overItem', {
							name: line.name,
							amount: formatQuantity(base, line.baseUnit, locale),
							open: formatQuantity(
								Number(line.open),
								line.baseUnit,
								locale
							),
						}),
					},
				]
			: []
	);

/// What is open now of the lines that came, where the person saw another amount;
/// undefined when nothing changed.
export const changedText = (draft: Draft, order: Order, locale: Locale) =>
	pairs(draft, order)
		.filter(
			({ row, line, base }) =>
				base !== 0 && Number(row.open) !== Number(line.open)
		)
		.map(({ line }) => `${openText(line, locale)} ${line.name}`)
		.join(', ') || undefined;

/// The person was told what is open now.
export const seenBy = (draft: Draft, order: Order): Draft => ({
	...draft,
	rows: draft.rows.map((row) => ({
		...row,
		open: order.lines.find((l) => l.id === row.lineId)?.open ?? row.open,
	})),
});

/// What was typed, to compare; what was open is not typed, and a line of which
/// nothing came is not sent.
export const formOf = ({ note, rows }: Draft): string =>
	JSON.stringify([
		note.trim(),
		rows
			.filter((r) => r.quantity || r.serials?.length)
			.map((r) => ({ ...r, open: undefined })),
	]);

/// The serial numbers of a row, when they make up its amount.
export const serialsOf = (space: Space, line: OrderLine, row: ReceiptRow) =>
	asksSerials(space, line) || row.serials?.length ? row.serials : null;

/// The serial numbers in the other lines of the same article.
export const otherSerials = (
	{ rows }: Draft,
	{ lines }: Order,
	{ id, productId }: OrderLine
): string[] =>
	lines
		.filter((l) => l.productId === productId && l.id !== id)
		.flatMap((l) => rows.find((r) => r.lineId === l.id)?.serials ?? []);

/// Why a line cannot be sent like this. `others`: `otherSerials`.
export function rowProblem(
	spaceId: string,
	space: Space,
	line: OrderLine,
	row: ReceiptRow,
	places: Places,
	locale: Locale,
	others: string[] = []
): string | undefined {
	const base = baseOf(row, line);
	if (base === null) return t('count.invalid');
	const codes = serialsOf(space, line, row);
	if (codes && codes.length > base)
		return t('receipt.serialsMore', { count: String(codes.length) });
	if (!base) return undefined;
	if (!hasPlace(row, places)) return t('booking.locationMissing');
	if (line.tracking === 'serial' && !Number.isInteger(base))
		return t('receipt.whole');
	if (codes) {
		if (base > MAX_SERIALS)
			return t('serials.tooMany', { max: String(MAX_SERIALS) });
		if (codes.length < base)
			return t('serials.ofCount', {
				count: String(codes.length),
				all: String(base),
			});
		const elsewhere = new Set(others.map(foldCode));
		const twice = codes.filter((c) => elsewhere.has(foldCode(c)));
		if (twice.length)
			return t('receipt.serialsTwice', { codes: twice.join(', ') });
		const { inStock, issued } = takenSerials(
			spaceId,
			line.productId,
			codes
		);
		if (inStock.length)
			return t('serials.inStock', { codes: inStock.join(', ') });
		if (issued.length)
			return t('serials.issued', { codes: issued.join(', ') });
	}
	const batch =
		row.lot.code &&
		dateConflict(
			row.lot,
			copyLots(spaceId, { productId: line.productId }).filter(
				(l) => l.kind === 'batch'
			)
		);
	return batch
		? t('lot.dateDiffers', {
				code: batch.code,
				date: dateText(batch.expiresOn!, locale),
			})
		: undefined;
}

/// The request; `over`: the lines for which more than is open was confirmed.
export const inputOf = (
	draft: Draft,
	order: Order,
	space: Space,
	over: string[]
): ReceiveInput => ({
	id: draft.id,
	deliveryNote: draft.note.trim() || null,
	lines: pairs(draft, order)
		.filter((p) => p.base)
		.map(({ row, line }) => {
			const lotCode = row.lot.code.trim();
			const lotCodes = serialsOf(space, line, row);
			return {
				lineId: line.id,
				open: line.open,
				quantity: toQuantity(row.quantity)!,
				inUnit: row.inUnit && !!lineUnit(line),
				over: over.includes(line.id),
				locationId: row.locationId!,
				expiresOn: row.lot.expiresOn,
				...(lotCode && { lotCode }),
				...(lotCodes?.length && { lotCodes }),
			};
		}),
});

// Booking.

/// Without an answer for this long it is not certain.
const TIMEOUT_MS = 30_000;

export type Outcome =
	| { kind: 'booked' }
	/// No answer: it may be booked. The same goes out again.
	| { kind: 'unsure' }
	/// Nothing was booked, or with RECEIPT_STORED something else before.
	| { kind: 'refused'; error: GqlError };

/// Everything a receipt changes; the copy is brought up to date.
function refresh(spaceId: string) {
	void syncSpace(spaceId);
	for (const queryKey of [
		ordersKey(spaceId),
		shoppingKey(spaceId),
		locationsKey(spaceId),
		spaceKey(spaceId),
		...['stock', 'lowStock', 'device'].map((key) => [key, spaceId]),
	])
		void queryClient.invalidateQueries({ queryKey });
}

/// Books what came of an order, all lines or none. The request is kept before it
/// goes out, and until the server said what became of it: then the same one is
/// sent again, which books it once.
export async function bookReceipt(
	spaceId: string,
	{ id: orderId }: Pick<Order, 'id'>,
	draft: Draft,
	input: ReceiveInput
): Promise<Outcome> {
	const owner = receiptKey();
	const orderKey = ordersKey(spaceId, 'one', orderId);
	const form = formOf(draft);
	editDraft(spaceId, {
		...draft,
		sent: { form, input },
		...(draft.sent && draft.sent.form !== form && { mixed: true }),
	});
	try {
		const { order } = (
			await gqlWithin(TIMEOUT_MS, receiveOrderDocument, {
				spaceId,
				id: orderId,
				input,
			})
		).receiveOrder;
		if (receiptKey() !== owner) return { kind: 'booked' };
		// One that was asked for before must not come behind it.
		await queryClient.cancelQueries({ queryKey: orderKey });
		queryClient.setQueryData<Order>(orderKey, order);
		dropDraft(spaceId, orderId);
		refresh(spaceId);
		return { kind: 'booked' };
	} catch (error) {
		if (
			!(error instanceof GqlError) ||
			error.code === 'INTERNAL' ||
			error.code === 'NETWORK'
		)
			return { kind: 'unsure' };
		if (receiptKey() !== owner) return { kind: 'refused', error };
		const { reason, lines } = error;
		if (reason === 'RECEIPT_STORED')
			editDraft(spaceId, { ...draft, stored: true });
		// With a reason the server looked and did not have it. Without one, or from
		// the policy, which comes before, an earlier try may still be booked.
		else
			editDraft(
				spaceId,
				reason && error.code === 'VALIDATION'
					? { ...draft, sent: undefined, mixed: undefined }
					: draft
			);
		if (lines) {
			await queryClient.cancelQueries({ queryKey: orderKey });
			const open = new Map(lines.map((l) => [l.lineId, l.open]));
			queryClient.setQueryData<Order>(
				orderKey,
				(now) =>
					now && {
						...now,
						lines: now.lines.map((l) => ({
							...l,
							open: open.get(l.id) ?? l.open,
						})),
					}
			);
		}
		if (reason) refresh(spaceId);
		return { kind: 'refused', error };
	}
}

/// Why the server refused a line, and what helps, each as the row it makes.
export function refusalOfRow(
	row: ReceiptRow,
	error: GqlError,
	locale: Locale
): { text: string; ways: { label: string; row: ReceiptRow }[] } {
	const { reason, expiresOn, codes = [] } = error;
	const serials = row.serials?.length ? row.serials : undefined;
	const way = (label: string, change: Partial<ReceiptRow>) => ({
		label,
		row: { ...row, ...change },
	});
	const withoutLot = way(t('receipt.withoutLot'), {
		lot: { code: '', expiresOn: row.lot.expiresOn },
	});
	const without = serials
		? way(t('refused.withoutSerials'), { serials: null })
		: withoutLot;
	switch (reason) {
		case 'LOT_DATE':
			if (serials)
				return {
					text: t('refused.serialDate'),
					ways: [
						way(t('receipt.withoutDate'), {
							lot: { ...row.lot, expiresOn: null },
						}),
					],
				};
			if (!expiresOn)
				return { text: t('refused.lotDate'), ways: [withoutLot] };
			return {
				text: t('lot.dateDiffers', {
					code: row.lot.code.trim(),
					date: dateText(expiresOn, locale),
				}),
				ways: [
					way(
						t('lot.dateTake', {
							date: dateText(expiresOn, locale),
						}),
						{
							lot: {
								code: row.lot.code,
								expiresOn: expiresOn.slice(0, 10),
							},
						}
					),
					withoutLot,
				],
			};
		case 'NOT_TRACKED':
			return {
				text: t(serials ? 'refused.notSerial' : 'refused.notTracked'),
				ways: [without],
			};
		case 'MODULE_OFF':
			return {
				text: t(serials ? 'refused.serialsOff' : 'refused.lotsOff'),
				ways: [without],
			};
		case 'SERIAL_IN_STOCK':
		case 'SERIAL_ISSUED':
		case 'SERIAL_IN_OTHER_SPACE': {
			const gone = new Set(codes.map(foldCode));
			const left = serials?.filter((c) => !gone.has(foldCode(c))) ?? [];
			return {
				text: t(
					reason === 'SERIAL_IN_STOCK'
						? 'receipt.serialsInStock'
						: reason === 'SERIAL_ISSUED'
							? 'refused.serialIssued'
							: 'refused.serialElsewhere',
					{
						codes: (codes.length ? codes : (serials ?? [])).join(
							', '
						),
					}
				),
				ways:
					codes.length && left.length
						? [
								way(t('receipt.withoutThese'), {
									serials: left,
									quantity: left.length,
									inUnit: false,
								}),
							]
						: [],
			};
		}
		case 'WHOLE_NUMBER':
			return { text: t('receipt.whole'), ways: [] };
		case 'SERIAL_COUNT':
			return { text: t('receipt.serialsCount'), ways: [] };
		case 'PRODUCT_GONE':
			return { text: t('receipt.gone'), ways: [] };
		case 'LOCATION_GONE':
			return { text: t('refused.placeGone'), ways: [] };
		default:
			return { text: errorText(error), ways: [] };
	}
}

/// The article of a scan: of its code, of the code of a pack, of a label or of a
/// device. Without one and without a notice nobody knows the code.
export async function findArticle(
	spaceId: string,
	content: string,
	source: Source,
	online: boolean
): Promise<{
	code: string;
	product?: { id: string; name: string };
	notice?: Notice;
}> {
	const code = content.trim();
	const reading = readIn(spaceId, content, source);
	try {
		if (reading.kind === 'label') {
			const target = await resolveLabel(spaceId, reading.label, online);
			if (target.kind === 'product')
				return { code, product: target.product };
			return {
				code,
				notice:
					target.kind === 'place'
						? { text: t('receipt.isPlace') }
						: targetNotice(target),
			};
		}
		if (reading.kind !== 'code')
			return { code, notice: readingNotice(reading) };
		const found = await resolveCode(spaceId, reading.code, online);
		if (found.kind === 'product' || found.kind === 'device')
			return { code, product: found.product };
		return found.kind === 'offline'
			? {
					code,
					notice: {
						title: 'net.offline',
						text: t('receipt.codeOffline'),
					},
				}
			: { code };
	} catch (error) {
		return { code, notice: { text: errorText(error) } };
	}
}
