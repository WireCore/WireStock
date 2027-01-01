import { formatShortExpiry } from '@wirestock/client';
import { t, type Locale } from '../i18n';
import { inTakingOrder, type LotName, type Row } from './booking';
import { fold, foldCode, type CopyLot, type CopyProduct } from './copy';
import { NEW } from './queue';
import { expiryOf } from './stock';

const day = (date: string) => date.slice(0, 10);

type Tracked = { tracking?: CopyProduct['tracking'] };

/// "Charge L26-1207".
export const lotText = ({ kind, code }: Pick<LotName, 'kind' | 'code'>) =>
	t(`lot.${kind}`, { code });

/// "Charge L26-1207", "ohne Charge"; nothing for a product that is not tracked.
export function lotLabel(row: {
	lot?: LotName | null;
	product: Tracked;
}): string {
	if (row.lot) return lotText(row.lot);
	const { tracking } = row.product;
	return tracking && tracking !== 'none' ? t(`lot.without.${tracking}`) : '';
}

/// What tells the rows of a product at a place apart: "Charge L26-1207, geöffnet
/// 02.01., abgelaufen 10.01.".
export function rowText(
	row: Pick<Row, 'expiresOn' | 'openedOn' | 'lot'> & { product: Tracked },
	today: string,
	locale: Locale
): string {
	const date = (iso: string) => formatShortExpiry(iso, today, locale);
	const until = expiryOf(row);
	return (
		[
			lotLabel(row),
			row.openedOn && t('stock.opened', { date: date(row.openedOn) }),
			until &&
				t(day(until) < today ? 'stock.expired' : 'stock.bestBefore', {
					date: date(until),
				}),
		]
			.filter(Boolean)
			.join(', ') || t('booking.noDate')
	);
}

/// Whether a receipt asks for a batch, and a withdrawal for which one.
export const asksLot = (
	space: { modules: string[] } | null | undefined,
	product: Tracked
) => !!space?.modules.includes('batches') && product.tracking === 'batch';

/// Serial numbers as people list them: SN-2 before SN-10.
export const byCode = (a: { code: string }, b: { code: string }) =>
	a.code.localeCompare(b.code, undefined, { numeric: true });

/// Whether a receipt asks for a serial number for each piece.
export const asksSerials = (
	space: { modules: string[] } | null | undefined,
	product: Tracked
) => !!space?.modules.includes('serials') && product.tracking === 'serial';

/// What was typed about the batch of a receipt. `before`: the date the field had
/// until a known batch brought its own.
export type LotEntry = {
	code: string;
	expiresOn: string | null;
	before?: string | null;
};

/// The known batch with that code, as the server finds it.
export const lotByCode = <L extends Pick<CopyLot, 'code'>>(
	lots: L[],
	code: string
): L | undefined => {
	const clean = foldCode(code);
	return clean ? lots.find((l) => foldCode(l.code) === clean) : undefined;
};

/// As the lookup of a code, and accents do not matter.
const searchKey = (text: string) => fold(foldCode(text));
export const findItems = <T extends { label: string }>(
	items: T[],
	search: string
) => items.filter((i) => searchKey(i.label).includes(searchKey(search)));

/// What a batch can be chosen from: the one entered (`current`) and the known
/// ones, or those `search` finds and what was typed as a new one.
export function codeItems(
	lots: Pick<CopyLot, 'code'>[],
	search: string,
	current: string
): { value: string; label: string }[] {
	const typed = search.trim();
	const item = (code: string) => ({ value: code, label: code });
	if (!typed)
		return [
			...(current ? [item(current)] : []),
			...lots
				.filter((l) => foldCode(l.code) !== foldCode(current))
				.map((l) => item(l.code)),
		];
	return [
		...(lotByCode(lots, typed)
			? []
			: [{ value: typed, label: t('lot.new', { code: typed }) }]),
		...findItems(
			lots.map((l) => item(l.code)),
			typed
		),
	];
}

/// A batch has one date: a known one brings it, another code gives back what was
/// there before.
export function withCode(
	entry: LotEntry,
	code: string,
	lots: CopyLot[]
): LotEntry {
	const before = entry.before === undefined ? entry.expiresOn : entry.before;
	const known = lotByCode(lots, code)?.expiresOn;
	return known
		? { code, expiresOn: day(known), before }
		: { code, expiresOn: before };
}

export const withDate = (
	{ code }: LotEntry,
	expiresOn: string | null
): LotEntry => ({ code, expiresOn });

/// The known batch that has another date than the typed one: the server would
/// refuse it (LOT_DATE).
export function dateConflict(
	{ code, expiresOn }: LotEntry,
	lots: CopyLot[]
): CopyLot | undefined {
	const lot = lotByCode(lots, code);
	return expiresOn && lot?.expiresOn && day(lot.expiresOn) !== day(expiresOn)
		? lot
		: undefined;
}

/// What a withdrawal can take from at a place.
export type Take = {
	key: string;
	rows: Row[];
	/// Of the booking; empty: the oldest first.
	source: { row?: Row; lotId?: string };
};
const lotKey = (row: Row) => `lot:${row.lotId}`;
const rowKey = (row: Row) => `row:${row.id}`;
const isBatch = (row: Row) => row.lot?.kind === 'batch';

/// All of the product at the place, each batch as a whole, each row without one,
/// and the row `own` that was tapped when its batch has more. The chosen one is
/// missing when it is gone: never another one instead.
export function takes(rows: Row[], own: Row, chosen: string): Take[] {
	const options = new Map<string, Take>([
		['oldest', { key: 'oldest', rows, source: {} }],
	]);
	const add = (key: string, rows: Row[], source: Take['source']) =>
		options.set(key, { key, rows, source });
	for (const row of inTakingOrder(rows)) {
		const batch = isBatch(row)
			? rows.filter((r) => r.lotId === row.lotId)
			: [];
		// The server cannot be told about one that only waits here.
		if (batch.length && !row.lotId!.startsWith(NEW))
			add(lotKey(row), batch, { lotId: row.lotId! });
		if (
			!row.id.startsWith(NEW) &&
			(!batch.length ||
				(row.id === own.id &&
					(batch.length > 1 || chosen === rowKey(own))))
		)
			add(rowKey(row), [row], { row });
	}
	return [...options.values()];
}

/// What is chosen when the withdrawal of a row was tapped: the oldest first when
/// it is the one that goes first, else that one. The server cannot be told about
/// a row that only waits here.
export function firstTake(rows: Row[], own: Row): string {
	const first = inTakingOrder(rows).find((r) => Number(r.quantity) > 0);
	if (first?.id === own.id || own.id.startsWith(NEW)) return 'oldest';
	return isBatch(own) &&
		!rows.some((r) => r.id !== own.id && r.lotId === own.lotId)
		? lotKey(own)
		: rowKey(own);
}
