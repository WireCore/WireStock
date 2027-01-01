import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import {
	applyBookings,
	inBase,
	inOrder,
	type BookingKind,
	type Row,
	type StockChange,
} from './booking';
import type { StockFilter } from './context';
import {
	copyLocations,
	copyMatches,
	copyProduct,
	copyStock,
	lotFinder,
	useCopy,
} from './copy';
import { syncSpace } from './copySync';
import {
	flush,
	isMine,
	mayBeBooked,
	NEW,
	queueState,
	useQueue,
	waitingLotId,
	withEdits,
	type QueueEntry,
	type QueueState,
} from './queue';
import { stockQuery } from './spaces';

type Input = {
	type: BookingKind;
	productId?: string;
	locationId: string;
	toLocationId?: string;
	stockItemId?: string;
	quantity?: string;
	unitFactor?: string;
	expiresOn?: string | null;
	openedOn?: string;
	lotCode?: string;
	lotId?: string;
};

/// The receipts with their batches: the known one, else one that only waits here.
function withLots(
	spaceId: string,
	changes: (StockChange & { lotCode?: string })[]
): StockChange[] {
	const coded = changes.filter((c) => c.lotCode);
	if (!coded.length) return changes;
	const find = lotFinder(
		spaceId,
		coded.map((c) => c.product.id)
	);
	return changes.map((c) => {
		if (!c.lotCode) return c;
		const { id, ...lot } = find(c.product.id, c.lotCode) ?? {
			id: waitingLotId(c.lotCode),
			code: c.lotCode,
			kind: 'batch' as const,
			expiresOn: c.expiresOn ?? null,
		};
		return { ...c, lotId: id, lot };
	});
}

/// A row only a waiting booking made; the server does not know it yet.
export const isNew = (row: { id: string }) => row.id.startsWith(NEW);

/// The change of the stock an entry stands for; null when it has none, or
/// nothing is known about its product or place.
function changeOf(
	entry: QueueEntry
): (StockChange & { lotCode?: string }) | null {
	const variables = entry.variables.input as
		(Input & { receive?: Omit<Input, 'type'> }) | undefined;
	const input: Input | undefined =
		entry.mutation === 'book'
			? variables
			: entry.mutation === 'checkShopping' && variables?.receive
				? { ...variables.receive, type: 'receive' }
				: undefined;
	if (!input) return null;
	const names = entry.names ?? namesOf(entry.spaceId, input);
	if (!names) return null;
	const { quantity, unitFactor } = input;
	return {
		...input,
		...names,
		id: entry.id,
		...(quantity && { quantity: String(inBase(quantity, unitFactor)) }),
	};
}

/// The names of an entry that an app before 0.3 stored without them.
function namesOf(spaceId: string, input: Input): QueueEntry['names'] | null {
	const product = input.productId && copyProduct(spaceId, input.productId);
	const places = copyLocations(spaceId);
	const location = places.find((l) => l.id === input.locationId);
	return product && location
		? {
				product,
				location,
				toLocation: places.find((l) => l.id === input.toLocationId),
			}
		: null;
}

/// The rows with the bookings and new product names that still wait. Refused
/// ones („Prüfen“) do not count.
export function withWaiting(
	rows: Row[],
	spaceId: string,
	queue: QueueState
): Row[] {
	const changes = queue.pending
		.filter((e) => e.spaceId === spaceId && isMine(e))
		.map(changeOf)
		.filter((c) => c !== null);
	const booked = changes.length
		? inOrder(applyBookings(rows, withLots(spaceId, changes)))
		: rows;
	const edits = queue.pending.filter((e) => e.mutation === 'updateProduct');
	if (!edits.length) return booked;
	const edited = new Set(edits.map((e) => e.edit?.product.id));
	return booked.map((r) =>
		edited.has(r.product.id)
			? {
					...r,
					product: {
						...r.product,
						name: withEdits(
							{ name: r.product.name },
							'updateProduct',
							spaceId,
							r.product.id,
							queue
						).name,
					},
				}
			: r
	);
}

/// The ids of a place and everything below it.
function placesBelow(spaceId: string, rootId: string): Set<string> {
	const ids = new Set([rootId]);
	const locations = copyLocations(spaceId);
	// A set also iterates over what is added on the way.
	for (const id of ids)
		for (const l of locations) if (l.parent?.id === id) ids.add(l.id);
	return ids;
}

export type ShownFilter = Partial<
	Pick<StockFilter, 'locationId' | 'search'>
> & { productId?: string };

/// The stock of a space with a readable copy as it is shown: the copy plus the
/// waiting bookings. The place counts after them: they move stock.
export function stockOf(
	spaceId: string,
	{ locationId, search, productId }: ShownFilter = {},
	queue = queueState()
): Row[] {
	const rows = withWaiting(
		copyStock(spaceId, { search, productId }),
		spaceId,
		queue
	);
	const places = locationId ? placesBelow(spaceId, locationId) : null;
	// A waiting receipt may be of a product that was not searched for.
	const found =
		search && rows.some(isNew) ? copyMatches(spaceId, search) : null;
	return rows.filter(
		(r) =>
			(!places || places.has(r.location.id)) &&
			(!productId || r.product.id === productId) &&
			(!found || !isNew(r) || found.has(r.product.id))
	);
}

/// The shown stock for screens: from the copy, else the server's answer; the
/// waiting bookings are in it either way.
export function useStock(
	spaceId: string,
	filter: StockFilter & { productId?: string }
) {
	const { locationId, search, productId } = filter;
	const copy = useCopy(spaceId);
	const queue = useQueue();
	const server = stockQuery(spaceId, filter);
	const query = useQuery({
		...server,
		// First the waiting bookings, else the answer may contain one of them.
		queryFn: async () => {
			await flush();
			if (mayBeBooked(spaceId)) throw new Error('A booking waits');
			return server.queryFn();
		},
		enabled: !copy,
	});
	const version = copy?.version;
	const data = useMemo(() => {
		if (version !== undefined)
			return stockOf(spaceId, { locationId, search, productId }, queue);
		return (
			query.data &&
			withWaiting(inOrder(query.data), spaceId, queue).filter(
				(r) =>
					(!productId || r.product.id === productId) &&
					// Nobody here knows whether a new row fits the filter.
					!(isNew(r) && (locationId || search))
			)
		);
	}, [version, spaceId, locationId, search, productId, queue, query.data]);
	return {
		data,
		isPending: !data && query.isPending,
		isError: !copy && query.isError,
		isRefetching: copy ? copy.syncing : query.isRefetching,
		/// When the shown data was loaded.
		updatedAt: copy ? (copy.syncedAt ?? 0) : query.dataUpdatedAt,
		refetch: () => void (copy ? syncSpace(spaceId) : query.refetch()),
	};
}
