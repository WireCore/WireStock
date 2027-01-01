import type { ResultOf } from '@graphql-typed-document-node/core';
import { useQuery } from '@tanstack/react-query';
import { graphql } from '@wirestock/api-types';
import { t, type Locale } from '../i18n';
import { gql } from './api';
import { todayIn } from './booking';
import { ordersKey } from './context';
import { useSpace } from './spaces';
import { dateText } from './stock';

/// The most the server gives at once.
const PAGE = 100;

export const ordersDocument = graphql(`
	query AppOrders($spaceId: ID!, $take: Int!, $skip: Int!) {
		orders(
			spaceId: $spaceId
			status: [ordered, partial]
			take: $take
			skip: $skip
		) {
			orders {
				id
				number
				status
				supplier {
					name
				}
				deliveryOn
				overdue
				lineCount
				receivedCount
				lines {
					productId
					open
				}
			}
			hasMore
		}
	}
`);

export const orderFragment = graphql(`
	fragment AppOrderFields on PurchaseOrder {
		id
		number
		status
		supplier {
			name
		}
		lines {
			id
			productId
			product {
				id
				codes
			}
			name
			baseUnit
			gone
			quantity
			unitName
			unitQuantity
			open
			closed
			stockUnit
			tracking
			shelfLifeDays
			suggestedLocationId
			orderNumber
		}
		receipts {
			id
		}
	}
`);

export const orderDocument = graphql(`
	query AppOrder($spaceId: ID!, $id: ID!) {
		order(spaceId: $spaceId, id: $id) {
			...AppOrderFields
		}
	}
`);

export type OpenOrder = ResultOf<
	typeof ordersDocument
>['orders']['orders'][number];
export type Order = ResultOf<typeof orderDocument>['order'];
export type OrderLine = Order['lines'][number];

/// The ordered and partly delivered orders of a space, the newest first.
export async function fetchOrders(spaceId: string): Promise<OpenOrder[]> {
	// By id: one that comes in meanwhile moves the others to the next page.
	const found = new Map<string, OpenOrder>();
	for (let skip = 0; ; skip += PAGE) {
		const { orders, hasMore } = (
			await gql(ordersDocument, { spaceId, take: PAGE, skip })
		).orders;
		for (const order of orders) found.set(order.id, order);
		if (!hasMore) return [...found.values()];
	}
}

/// The orders that are on their way; they are not kept on the device. Also with
/// the module off while the space has orders: the goods come all the same.
/// `fresh`: not those of a minute ago.
export function useOrders(spaceId: string, fresh = false) {
	const space = useSpace(spaceId).data;
	return useQuery({
		queryKey: ordersKey(spaceId, 'open'),
		queryFn: () => fetchOrders(spaceId),
		enabled:
			!!space && (space.modules.includes('orders') || !!space.hasOrders),
		staleTime: 60_000,
		refetchOnMount: fresh ? 'always' : true,
	});
}

/// An order with its lines. It needs the network: what is open may have changed.
export const useOrder = (spaceId: string, id: string) =>
	useQuery({
		queryKey: ordersKey(spaceId, 'one', id),
		queryFn: async () => (await gql(orderDocument, { spaceId, id })).order,
		refetchOnMount: 'always',
	});

const day = (order: OpenOrder) => order.deliveryOn?.slice(0, 10) ?? '9999';

/// `next`: the overdue ones and those of the next day something is expected.
/// `later`: the others, those without a date last.
export function openOrders(orders: OpenOrder[]): {
	next: OpenOrder[];
	later: OpenOrder[];
} {
	const sorted = [...orders].sort(
		(a, b) =>
			day(a).localeCompare(day(b)) ||
			(a.number ?? '').localeCompare(b.number ?? '')
	);
	const first = sorted.find((o) => o.deliveryOn && !o.overdue);
	const isNext = (o: OpenOrder) =>
		o.overdue || (!!first && day(o) === day(first));
	return {
		next: sorted.filter(isNext),
		later: sorted.filter((o) => !isNext(o)),
	};
}

/// "1 Lieferung morgen erwartet": what comes next, by the day of the space.
export function nextText(
	orders: OpenOrder[],
	timeZone: string | undefined,
	locale: Locale,
	now = new Date()
): string {
	if (!orders.length) return t('orders.none');
	const late = orders.filter((o) => o.overdue).length;
	if (late) return t('orders.overdueCount', { count: String(late) });
	const { next } = openOrders(orders);
	const [first] = next;
	if (!first) return t('orders.open', { count: String(orders.length) });
	const on = day(first);
	const tomorrow = new Date(now.getTime() + 86_400_000);
	const when =
		on === todayIn(timeZone, now)
			? t('orders.today')
			: on === todayIn(timeZone, tomorrow)
				? t('orders.tomorrow')
				: t('orders.onDay', { date: dateText(on, locale) });
	return next.length === 1
		? t('orders.expectedOne', { when })
		: t('orders.expectedMany', { count: String(next.length), when });
}

/// The orders in which something of an article is open.
export const waitingFor = (orders: OpenOrder[], productId: string) =>
	orders.filter((o) =>
		o.lines.some((l) => l.productId === productId && Number(l.open) > 0)
	);
