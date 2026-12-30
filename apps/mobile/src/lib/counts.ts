import { useQuery } from '@tanstack/react-query';
import { graphql } from '@wirestock/api-types';
import type { Unit } from '@wirestock/client';
import { useMemo } from 'react';
import { t, type TextKey } from '../i18n';
import { gql, GqlError, gqlWithin } from './api';
import { getAccount } from './auth';
import { amountText, inBase, readAmount, unitInput, type Row } from './booking';
import { countsKey } from './context';
import { copyProducts, fold, useCopy } from './copy';
import { syncSpace } from './copySync';
import {
	fetchCounts,
	storeStatus,
	submitCountDocument,
	type CountLine,
	type CountSession,
} from './countData';
import {
	readIn,
	readingNotice,
	resolveLabel,
	targetNotice,
	type Notice,
	type Source,
} from './labels';
import { canCreate } from './products';
import { queryClient } from './queryClient';
import {
	countOf,
	enqueue,
	flush,
	isMine,
	queueState,
	useQueue,
	type QueueEntry,
	type QueueState,
} from './queue';
import { errorKey, errorText, resolveCode, scanNotice } from './resolveCode';
import { labelProduct, unitIn, type ScanProduct } from './scanList';
import { useStock } from './shownStock';

/// A line as the app shows it; `waiting`: its count was not sent yet.
export type ShownLine = CountLine & { waiting?: true };
export type ShownCount = Omit<CountSession, 'lines'> & { lines: ShownLine[] };
/// A best-before date and an opening day; both null: neither.
export type RowKey = Pick<Row, 'expiresOn' | 'openedOn'>;

const day = (date?: string | null) => date?.slice(0, 10) ?? null;
export const rowKey = (r: Partial<RowKey>) =>
	`${day(r.expiresOn) ?? ''}|${day(r.openedOn) ?? ''}`;
const placeKey = (l: { location: { id: string }; product: { id: string } }) =>
	`${l.location.id}:${l.product.id}`;
/// In thousandths, so no float error shows.
const sum = (values: (string | number)[]) =>
	values.reduce<number>((a, b) => a + Math.round(Number(b) * 1000), 0) / 1000;

/// What the stock has of a product at a place, by date and opening. The rows of
/// a line nobody counted.
const stockRows = (rows: Row[]): CountLine['rows'] =>
	rows.map((r) => ({
		expiresOn: day(r.expiresOn),
		openedOn: day(r.openedOn),
		expected: r.quantity,
		counted: null,
	}));

/// A count with its lines: what was counted, also what waits to be sent, and
/// what is in stock at its places (`stock` with the waiting bookings), as the
/// server works them out (`openLines` in CountState.ts).
export function shownCount(
	count: CountSession,
	stock: Row[],
	{ pending }: QueueState
): ShownCount {
	const lines = new Map<string, ShownLine>(
		count.lines.map((l) => [placeKey(l), l])
	);
	for (const e of pending) {
		if (!e.line || countOf(e) !== count.id || !isMine(e)) continue;
		const before = lines.get(placeKey(e.line))?.entries ?? [];
		// Its answer got lost, or is being stored.
		if (before.some((b) => b.id === e.id)) continue;
		// Made after everything that is known here, whatever the clocks say.
		lines.set(placeKey(e.line), {
			...e.line,
			entries: [...e.line.entries, ...before],
			waiting: true,
		});
	}
	const open = new Map<string, Row[]>();
	const places = new Set(count.locationIds);
	for (const row of stock) {
		const key = placeKey(row);
		if (!places.has(row.location.id) || lines.has(key)) continue;
		const rows = open.get(key);
		if (rows) rows.push(row);
		else open.set(key, [row]);
	}
	return {
		...count,
		lines: [
			...lines.values(),
			...[...open].map(([key, rows]) => ({
				id: `${count.id}:${key}`,
				product: rows[0]!.product,
				location: rows[0]!.location,
				expected: String(sum(rows.map((r) => r.quantity))),
				counted: null,
				rows: stockRows(rows),
				entries: [],
			})),
		],
	};
}

export const differenceOf = (line: CountLine) =>
	sum([line.counted ?? 0, -Number(line.expected ?? 0)]);

/// Whether a counted line has anything to correct, in any of its rows.
export const differs = (line: CountLine): boolean =>
	line.counted != null &&
	(differenceOf(line) !== 0 ||
		line.rows.some(
			(r) => r.counted != null && Number(r.counted) !== Number(r.expected)
		));

export const isCounted = (line: CountLine) => line.counted != null;

export const progressOf = ({ lines }: ShownCount) => ({
	counted: lines.filter(isCounted).length,
	total: lines.length,
	differences: lines.filter(differs).length,
});

/// Who counted; the signed-in account has its own words.
export function countersOf({ lines }: ShownCount) {
	const people = new Map(
		lines.flatMap((l) => l.entries.map((e) => [e.user.id, e.user.name]))
	);
	const me = getAccount() ?? '';
	const mine = people.delete(me);
	return { mine, others: [...people.values()] };
}

/// The lines by place, in the order of `placeIds`, and by name within.
export function linesByPlace<L extends CountLine>(
	lines: L[],
	placeIds: string[]
): { placeId: string; data: L[] }[] {
	const groups = new Map<string, { name: string; line: L }[]>();
	for (const line of lines) {
		const named = { name: fold(line.product.name), line };
		const group = groups.get(line.location.id);
		if (group) group.push(named);
		else groups.set(line.location.id, [named]);
	}
	const at = new Map(placeIds.map((id, i) => [id, i]));
	return [...groups]
		.sort(([a], [b]) => (at.get(a) ?? Infinity) - (at.get(b) ?? Infinity))
		.map(([placeId, group]) => ({
			placeId,
			data: group
				.sort((a, b) =>
					a.name < b.name ? -1 : Number(a.name > b.name)
				)
				.map((g) => g.line),
		}));
}

/// Counting needs a running count, a writable space and the member role.
export const canCount = (
	space: Parameters<typeof canCreate>[0],
	count: Pick<CountSession, 'status'>
) => canCreate(space) && count.status === 'running';

/// The value of an amount field; 0 is a count, an empty field is none. Null
/// also when the server would refuse it.
export const readCount = (value: number | null, unit?: Unit) =>
	value === 0 ? { quantity: '0', base: 0 } : readAmount(value, unit);

/// The rows a product can be counted by at a place: what is in stock there now,
/// what was counted before, and those something was typed for (by `rowKey`),
/// which may be gone from the stock since.
export function rowsToCount(
	stock: Row[],
	place: { productId: string; locationId: string },
	counted?: CountLine,
	typed: string[] = []
): (RowKey & { counted: string | null })[] {
	const before = new Map(
		counted?.rows
			.filter((r) => r.counted != null)
			.map((r) => [rowKey(r), r.counted!])
	);
	const keys = new Set([
		...rowsAt(stock, place).map(rowKey),
		...before.keys(),
		...typed,
	]);
	return (
		[...keys]
			.map((key) => {
				const [expiresOn, openedOn] = key.split('|');
				return {
					expiresOn: expiresOn || null,
					openedOn: openedOn || null,
					counted: before.get(key) ?? null,
				};
			})
			// Opened ones first, then by date, as bookings take them.
			.sort(
				(a, b) =>
					Number(!a.openedOn) - Number(!b.openedOn) ||
					(a.expiresOn ?? '9').localeCompare(b.expiresOn ?? '9')
			)
	);
}

const rowsAt = (
	stock: Row[],
	{ productId, locationId }: { productId: string; locationId: string }
) =>
	stock.filter(
		(r) => r.product.id === productId && r.location.id === locationId
	);

/// What somebody counted: all of a product at a place, or row by row.
export type Counted = {
	id: string;
	spaceId: string;
	countId: string;
	product: { id: string; name: string; baseUnit: string };
	location: { id: string; name: string };
	/// The unit of the amounts as it was shown; none is the base unit.
	unit?: Unit;
} & (
	| { quantity: string; rows?: undefined }
	| { rows: (RowKey & { quantity: string })[]; quantity?: undefined }
);

/// Queues a count and sends it. What was expected is the stock at this moment
/// (`stock` with the waiting bookings): a later booking does not change it. The
/// same id again (a double tap) counts once.
export function countItem(c: Counted, stock: Row[], locale: string): void {
	const { product, location, unit } = c;
	const countedAt = new Date().toISOString();
	const base = (quantity: string) => inBase(quantity, unit?.factor);
	const byRow = new Map(c.rows?.map((r) => [rowKey(r), base(r.quantity)]));
	const rows = stockRows(
		rowsAt(stock, { productId: product.id, locationId: location.id })
	);
	for (const r of c.rows ?? [])
		if (!rows.some((known) => rowKey(known) === rowKey(r)))
			rows.push({
				expiresOn: r.expiresOn,
				openedOn: r.openedOn,
				expected: '0',
				counted: null,
			});
	const counted = rows.map((r) => {
		const amount = byRow.get(rowKey(r));
		return amount === undefined ? r : { ...r, counted: String(amount) };
	});
	// Rows nobody counted stay as they are.
	const expected = String(
		sum(
			counted
				.filter((r) => !c.rows || r.counted != null)
				.map((r) => r.expected)
		)
	);
	const entered =
		c.quantity ?? String(sum(c.rows.map(({ quantity }) => quantity)));
	const total = String(c.rows ? sum([...byRow.values()]) : base(c.quantity));
	enqueue({
		id: c.id,
		spaceId: c.spaceId,
		mutation: 'countLine',
		variables: {
			input: {
				id: c.id,
				countId: c.countId,
				productId: product.id,
				locationId: location.id,
				...(c.rows ? { rows: c.rows } : { quantity: c.quantity }),
				...unitInput(unit),
				countedAt,
				expectedSeen: expected,
			},
		},
		label: [
			t('count.counted'),
			product.name,
			amountText(entered, unit, product.baseUnit, locale),
			location.name,
		].join(' · '),
		line: {
			id: `${c.countId}:${location.id}:${product.id}`,
			product,
			location,
			expected,
			counted: total,
			rows: counted,
			entries: [
				{
					id: c.id,
					quantity: total,
					unitName: unit?.name ?? null,
					unitQuantity: unit ? entered : null,
					countedAt,
					user: { id: getAccount()!, name: '' },
				},
			],
		},
	});
	void flush();
}

/// The place a product is counted at when it was not tapped in the list: the one
/// whose label was scanned; the only one that has it; the last one something was
/// counted at, unless the product is known to be elsewhere; the only one there
/// is. Undefined: the person has to choose.
export function presetPlace(
	count: ShownCount,
	productId: string,
	scanned?: string,
	last?: string
): string | undefined {
	const { locationIds } = count;
	if (scanned && locationIds.includes(scanned)) return scanned;
	const known = count.lines
		.filter((l) => l.product.id === productId)
		.map((l) => l.location.id);
	if (known.length === 1) return known[0];
	if (last && (known.length ? known : locationIds).includes(last))
		return last;
	return locationIds.length === 1 ? locationIds[0] : undefined;
}

export type CountScan =
	| { kind: 'product'; product: ScanProduct; unit?: Unit }
	/// The label of a place of the count: what follows is counted there.
	| { kind: 'place'; place: { id: string; name: string } }
	/// Nobody knows the code yet; the product can be created.
	| {
			kind: 'new';
			code: string;
			suggestion?: { name: string; wcpdProductId: string };
	  }
	| { kind: 'notice'; notice: Notice };

const notice = (notice: Notice): CountScan => ({ kind: 'notice', notice });

/// What a scan at the shelf stands for. Never throws an API error.
export async function scanToCount(
	spaceId: string,
	space: Parameters<typeof scanNotice>[1] & { modules: string[] },
	count: Pick<CountSession, 'locationIds'>,
	content: string,
	online: boolean,
	source: Source
): Promise<CountScan> {
	const reading = readIn(spaceId, content, source);
	try {
		if (reading.kind === 'label') {
			const target = await resolveLabel(spaceId, reading.label, online);
			if (target.kind === 'product')
				return await labelProduct(spaceId, target.product.id, online);
			if (target.kind !== 'place') return notice(targetNotice(target));
			const { id, name } = target.place;
			return count.locationIds.includes(id)
				? { kind: 'place', place: { id, name } }
				: notice({ text: t('count.placeElsewhere', { place: name }) });
		}
		if (reading.kind !== 'code') return notice(readingNotice(reading));
		const found = await resolveCode(spaceId, reading.code, online);
		if (found.kind === 'product')
			return {
				kind: 'product',
				product: found.product,
				unit: unitIn(space, found),
			};
		if (found.kind === 'offline')
			return notice({
				title: 'net.offline',
				text: t('count.codeOffline'),
			});
		const refused = scanNotice(found, space);
		if (refused)
			return notice({ title: refused.title, text: t(refused.text) });
		return {
			kind: 'new',
			code: reading.code.replace(/\s+/g, ''),
			...(found.kind === 'suggestion' && { suggestion: found.wcpd }),
		};
	} catch (error) {
		return notice({ text: errorText(error) });
	}
}

/// Loads the counts and the stock of a space again.
export const refreshCounts = (spaceId: string) =>
	Promise.all([
		// Only what is kept; the queries only run without a copy.
		syncSpace(spaceId),
		queryClient.invalidateQueries({ queryKey: countsKey(spaceId) }),
		queryClient.invalidateQueries({ queryKey: ['stock', spaceId] }),
	]);

/// Hands a count in for the check. The counts that wait go first; while one does
/// not get through, or was refused and needs a look, nothing is handed in. Null
/// when it is done, else what to say. Repeating it is harmless.
export async function handIn(
	spaceId: string,
	{ id, revision }: Pick<CountSession, 'id' | 'revision'>,
	online: boolean
): Promise<TextKey | null> {
	if (!online) return 'count.handInOffline';
	await flush();
	const { pending, failed } = queueState();
	const here = (e: QueueEntry) => countOf(e) === id && isMine(e);
	if (pending.some(here)) return 'count.handInWaiting';
	if (failed.some(here)) return 'count.handInReview';
	try {
		const { submitCount } = await gqlWithin(20_000, submitCountDocument, {
			id,
			revision,
		});
		storeStatus(spaceId, submitCount);
		return null;
	} catch (error) {
		if (!(error instanceof GqlError)) return 'count.handInNoAnswer';
		// Its state here is older than the server's.
		void refreshCounts(spaceId);
		if (error.reason === 'COUNT_CANCELLED') return 'count.cancelled';
		return error.code === 'CONFLICT' ? 'count.changed' : errorKey(error);
	}
}

/// Why the server will never take a count, and what happened to the number.
const REFUSALS = new Map<string | undefined, TextKey>([
	['COUNT_CLOSED', 'count.refused.closed'],
	['COUNT_CANCELLED', 'count.refused.cancelled'],
	['COUNT_SUBMITTED', 'count.refused.submitted'],
	['COUNT_PLACE', 'count.refused.place'],
	['COUNT_MERGED', 'count.refused.merged'],
	['PRODUCT_GONE', 'count.refused.gone'],
]);

export const countRefusal = (e: QueueEntry): TextKey | undefined =>
	e.line && REFUSALS.get(e.lastError?.reason);

/// Whether sending a refused count again can help: a submitted count takes it
/// once a manager reopened it, the other refusals are final.
export const canResendCount = (e: QueueEntry): boolean =>
	!countRefusal(e) || e.lastError?.reason === 'COUNT_SUBMITTED';

const ALL = { locationId: null, search: '', expiringWithinDays: null };

/// The open counts of a space as they were loaded; `enabled`: also without a
/// copy.
export function useOpenCounts(spaceId: string, enabled = true) {
	const copy = useCopy(spaceId);
	const query = useQuery({
		queryKey: countsKey(spaceId),
		queryFn: () => fetchCounts(spaceId),
		enabled: enabled && !copy,
	});
	const loaded = copy ? copy.counts : query.data;
	const data = useMemo(
		() =>
			loaded?.filter(
				(c) => c.status === 'running' || c.status === 'submitted'
			),
		[loaded]
	);
	return {
		data,
		isError: copy ? copy.failed && !copy.syncing : query.isError,
		isRefetching: query.isRefetching,
	};
}

/// The open counts of a space as shown, and the stock they were worked out with;
/// undefined until both were loaded once.
export function useCounts(spaceId: string) {
	const queue = useQueue();
	const stock = useStock(spaceId, ALL);
	const { data: counts, ...query } = useOpenCounts(spaceId);
	const rows = stock.data;
	const data = useMemo(
		() => rows && counts?.map((c) => shownCount(c, rows, queue)),
		[counts, rows, queue]
	);
	return {
		data,
		stock: rows ?? [],
		isError: !data && (query.isError || stock.isError),
		isRefetching: stock.isRefetching || query.isRefetching,
		updatedAt: stock.updatedAt,
	};
}

export const findProductsDocument = graphql(`
	query AppFindProducts($spaceId: ID!, $search: String!) {
		products(spaceId: $spaceId, search: $search, take: 20) {
			id
			name
			category
			baseUnit
			imageUrl
		}
	}
`);

/// Products of the catalog by a search, from the copy when there is one; at most
/// 20, none without a search.
export function useFoundProducts(spaceId: string, search: string) {
	const version = useCopy(spaceId)?.version;
	const local = useMemo(
		() =>
			version === undefined
				? undefined
				: search
					? copyProducts(spaceId, search, 20)
					: [],
		[version, spaceId, search]
	);
	const query = useQuery({
		queryKey: ['products', spaceId, search],
		queryFn: async () =>
			(await gql(findProductsDocument, { spaceId, search })).products,
		enabled: !local && !!search,
	});
	return local ?? query.data ?? [];
}
