import type { ResultOf } from '@graphql-typed-document-node/core';
import { graphql } from '@wirestock/api-types';
import {
	formatQuantity,
	formatUnits,
	inUnit,
	parseQuantity,
	toBaseQuantity,
	type Unit,
} from '@wirestock/client';
import type { QueryClient } from '@tanstack/vue-query';
import { confirm, toast } from '@wirecore/wirelayer-vue';
import { i18n } from '../i18n';
import { errorText } from './errorText';
import { gql, type GqlError } from './graphql';
import { removeShoppingItemMutation, shoppingListQuery } from './shopping';
import { supplierProductsQuery, type SupplierEntry } from './suppliers';

export const ordersQuery = graphql(`
	query Orders(
		$spaceId: ID!
		$search: String
		$status: [OrderStatus!]
		$take: Int
		$skip: Int
	) {
		orders(
			spaceId: $spaceId
			search: $search
			status: $status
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
				total
			}
			hasMore
		}
	}
`);
export type OrderRow = ResultOf<typeof ordersQuery>['orders']['orders'][number];

export const orderQuery = graphql(`
	query Order($spaceId: ID!, $id: ID!) {
		order(spaceId: $spaceId, id: $id) {
			id
			number
			status
			supplier {
				id
				name
				customerNumber
				gone
			}
			deliveryOn
			overdue
			location {
				id
				name
				path {
					id
					name
				}
			}
			note
			createdBy {
				name
			}
			createdAt
			orderedBy {
				name
			}
			orderedAt
			cancelledBy {
				name
			}
			cancelledAt
			lines {
				id
				productId
				product {
					id
					units {
						id
						name
						factor
					}
				}
				name
				baseUnit
				gone
				quantity
				unitId
				unitName
				unitQuantity
				received
				open
				closed
				stockUnit
				tracking
				shelfLifeDays
				suggestedLocationId
				orderNumber
				price
				sum
			}
			total
			unpricedLines
			receipts {
				id
				user {
					name
				}
				createdAt
				receivedOn
				deliveryNote
				positions {
					name
					baseUnit
					over
					movement {
						id
						quantity
						unitName
						unitQuantity
						toLocation {
							name
						}
						parts {
							lot {
								id
								code
								kind
							}
							quantity
						}
					}
				}
			}
			closings {
				at
				user {
					name
				}
				closed
				lines
			}
			revision
		}
	}
`);
export type Order = ResultOf<typeof orderQuery>['order'];
export type OrderLine = Order['lines'][number];
export type Receipt = Order['receipts'][number];

export const createOrderMutation = graphql(`
	mutation CreateOrder(
		$spaceId: ID!
		$input: CreateOrderInput!
		$place: Boolean!
	) {
		createOrder(spaceId: $spaceId, input: $input, place: $place) {
			id
			number
			status
			revision
		}
	}
`);
export const updateOrderMutation = graphql(`
	mutation UpdateOrder(
		$spaceId: ID!
		$id: ID!
		$input: UpdateOrderInput!
		$place: Boolean!
	) {
		updateOrder(spaceId: $spaceId, id: $id, input: $input, place: $place) {
			id
			number
			status
			revision
		}
	}
`);
export type SavedOrder = Pick<
	ResultOf<typeof updateOrderMutation>['updateOrder'],
	'id' | 'number'
>;
export const deleteOrderMutation = graphql(`
	mutation DeleteOrder($spaceId: ID!, $id: ID!, $revision: Int!) {
		deleteOrder(spaceId: $spaceId, id: $id, revision: $revision)
	}
`);
export const cancelOrderMutation = graphql(`
	mutation CancelOrder($spaceId: ID!, $id: ID!, $revision: Int!) {
		cancelOrder(spaceId: $spaceId, id: $id, revision: $revision) {
			id
		}
	}
`);

export const receiveOrderMutation = graphql(`
	mutation ReceiveOrder($spaceId: ID!, $id: ID!, $input: ReceiveOrderInput!) {
		receiveOrder(spaceId: $spaceId, id: $id, input: $input) {
			receipt {
				id
			}
			keptSuppliers {
				name
			}
		}
	}
`);
export const closeOrderLinesMutation = graphql(`
	mutation CloseOrderLines(
		$spaceId: ID!
		$id: ID!
		$revision: Int!
		$lineIds: [ID!]
		$closed: Boolean!
	) {
		closeOrderLines(
			spaceId: $spaceId
			id: $id
			revision: $revision
			lineIds: $lineIds
			closed: $closed
		) {
			id
		}
	}
`);

/// What is low, with whom it is bought from.
export const orderProposalQuery = graphql(`
	query OrderProposal($spaceId: ID!) {
		lowStock(spaceId: $spaceId) {
			product {
				id
				name
				baseUnit
				units {
					id
					name
					factor
				}
			}
			onHand
			minQuantity
			onOrder
			inDrafts
			suggestedQuantity
			suggestedUnit {
				id
				factor
			}
			preferredSupplier {
				supplier {
					id
					name
					leadTimeDays
				}
			}
		}
	}
`);
export type ProposalRow = ResultOf<
	typeof orderProposalQuery
>['lowStock'][number];

export const ORDER_STATUS = [
	'draft',
	'ordered',
	'partial',
	'delivered',
	'cancelled',
] as const satisfies readonly OrderRow['status'][];
export const orderBadge = {
	draft: 'outline',
	ordered: 'info',
	partial: 'warn',
	delivered: 'success',
	cancelled: 'outline',
} as const;

/// A line while an order is written. `text` is what was typed; the row stays as
/// long as the page, `on` says whether it is part of the order.
export type DraftLine = {
	productId: string;
	name: string;
	baseUnit: string;
	units: Unit[];
	gone: boolean;
	on: boolean;
	text: string;
	unitId: string;
	/// Of the proposal: the stock and its minimum, what is on its way and what is
	/// in drafts.
	low?: { onHand: number; min: number; onOrder: number; inDrafts: number };
};

/// An amount as it would be typed: no grouping, which would read as decimals.
export const typedAmount = (n: number) =>
	new Intl.NumberFormat(i18n.global.locale.value, {
		useGrouping: false,
		maximumFractionDigits: 3,
	}).format(n);

/// An amount with the unit it was entered in.
type Entered = {
	quantity?: string | null;
	unitName?: string | null;
	unitQuantity?: string | null;
};
/// "2 Ring (100 m)", without a unit "100 m".
export function orderedText(of: Entered & { baseUnit: string }) {
	const locale = i18n.global.locale.value;
	const base = formatQuantity(Number(of.quantity), of.baseUnit, locale);
	return of.unitName && of.unitQuantity
		? `${formatUnits(Number(of.unitQuantity), of.unitName, locale)} (${base})`
		: base;
}

/// How much of the base unit one of the unit is that the line was ordered in;
/// null without a unit. What the unit is today does not matter.
export const lineFactor = (l: OrderLine) =>
	l.unitName && l.unitQuantity
		? Number(l.quantity) / Number(l.unitQuantity)
		: null;
/// What is open: "2 Ring (100 m)", or "70 m" when it is no even number of them.
export function openText(l: OrderLine) {
	const factor = lineFactor(l);
	const n = factor && inUnit(l.open, factor);
	return orderedText({
		baseUnit: l.baseUnit,
		quantity: l.open,
		...(n && { unitName: l.unitName, unitQuantity: String(n) }),
	});
}

/// What is typed for a line of an order. An empty amount or 0: it did not
/// come.
export type ReceiveRow = {
	lineId: string;
	text: string;
	/// The amount is in the unit the line was ordered in.
	inUnit: boolean;
	locationId: string;
	expiresOn: string | null;
	/// The rest is not expected any more.
	close: boolean;
};
/// The amount as the API takes it, '0' for none; null when it is no number.
export const typedQuantity = (row: ReceiveRow) =>
	row.text.trim() ? parseQuantity(row.text) : '0';
/// The same in base units. Of a deleted product nothing can be received.
export function baseOf(row: ReceiveRow, line: OrderLine) {
	if (line.gone) return 0;
	const q = typedQuantity(row);
	return q === null
		? null
		: toBaseQuantity(q, (row.inUnit && lineFactor(line)) || 1);
}
/// What the page asks of the form of a line.
export type ReceiveLineForm = {
	focus: () => void;
	/// Whether it can be sent; says what is missing.
	check: () => boolean;
	input: () => { lotCode?: string; lotCodes?: string[] };
	/// Says why the server refused it.
	refuse: (e: unknown) => Promise<void>;
};

/// "Nordfisch, Lieferschein 88213"; without a number the one of the order.
export const receiptText = (r: {
	deliveryNote?: string | null;
	orderNumber: string;
	supplierName: string;
}) => {
	const { t } = i18n.global;
	return `${r.supplierName}, ${
		r.deliveryNote
			? t('receipts.note', { number: r.deliveryNote })
			: t('receipts.order', { number: r.orderNumber })
	}`;
};

/// The same with all it can be found by.
export const receiptFullText = (r: Parameters<typeof receiptText>[0]) =>
	[
		r.supplierName,
		i18n.global.t('receipts.order', { number: r.orderNumber }),
		...(r.deliveryNote
			? [i18n.global.t('receipts.note', { number: r.deliveryNote })]
			: []),
	].join(', ');

const supplierLeadTimeQuery = graphql(`
	query SupplierLeadTime($spaceId: ID!, $id: ID!) {
		supplier(spaceId: $spaceId, id: $id) {
			leadTimeDays
		}
	}
`);

/// Money as whole cents, exact: amount (3 decimals) times price (4 decimals),
/// rounded half up as the server does.
export const lineCents = (base: number, price: string) => {
	const [whole = '0', part = ''] = price.split('.');
	const price4 = BigInt(whole + part.padEnd(4, '0'));
	return (BigInt(Math.round(base * 1000)) * price4 + 50_000n) / 100_000n;
};
/// "246,60 €" of cents or of an amount of the API.
export const moneyText = (value: bigint | string) =>
	new Intl.NumberFormat(i18n.global.locale.value, {
		style: 'currency',
		currency: 'EUR',
	}).format(typeof value === 'bigint' ? Number(value) / 100 : Number(value));

/// Who sells it: how long it takes, and everything there is, by product.
/// shortcut: 200 per request one after the other, a filter by products once
/// suppliers have thousands.
export async function supplierOffer(spaceId: string, supplierId: string) {
	const TAKE = 200;
	const { supplier } = await gql(supplierLeadTimeQuery, {
		spaceId,
		id: supplierId,
	});
	const found = new Map<string, SupplierEntry>();
	for (let skip = 0; ; skip += TAKE) {
		const { entries, hasMore } = (
			await gql(supplierProductsQuery, {
				spaceId,
				supplierId,
				take: TAKE,
				skip,
			})
		).supplierProducts;
		for (const entry of entries) found.set(entry.product.id, entry);
		if (!hasMore)
			return { leadTimeDays: supplier.leadTimeDays, entries: found };
	}
}

/// Ordering takes nothing off the shopping list by itself but the automatic
/// entries: asks about the others for the ordered products.
export async function askShoppingList(
	queryClient: QueryClient,
	spaceId: string,
	productIds: string[]
) {
	const { t } = i18n.global;
	try {
		const { shoppingList } = await gql(shoppingListQuery, { spaceId });
		const left = shoppingList.filter(
			(i) =>
				i.source !== 'minStock' &&
				i.product &&
				productIds.includes(i.product.id)
		);
		if (
			!left.length ||
			!(await confirm({
				title: t('orders.listTitle'),
				description: t('orders.listText', {
					names: left.map((i) => i.name).join(', '),
				}),
				status: 'info',
				confirmLabel: t('orders.listRemove'),
				cancelLabel: t('orders.listKeep'),
			}))
		)
			return;
		for (const { id } of left)
			await gql(removeShoppingItemMutation, { id, ordered: true });
	} catch (e) {
		toast({ type: 'error', title: errorText(e) });
	}
	await queryClient.invalidateQueries({ queryKey: ['shopping', spaceId] });
}

/// `extensions.current` when somebody else saved the draft.
export type SavedDraft = {
	revision: number;
	supplier: { id: string; name: string };
	deliveryOn: string | null;
	locationId: string | null;
	note: string | null;
	lines: {
		productId: string;
		name: string;
		baseUnit: string;
		quantity: string;
		unitId: string | null;
		unitName: string | null;
		unitQuantity: string | null;
	}[];
};
export const savedDraft = (error: unknown) =>
	(error as GqlError | null)?.code === 'CONFLICT'
		? ((error as GqlError).current as SavedDraft)
		: undefined;

/// The query keys that change with a goods receipt.
export const receiptKeys = (spaceId: string) => [
	...orderKeys(spaceId),
	['stock'],
	['movements'],
	['lots'],
];

/// The query keys that change with an order.
export const orderKeys = (spaceId: string) => [
	['orders', spaceId],
	['shopping', spaceId],
];

export const pdfLink = (spaceId: string, id: string) =>
	`/api/v1/spaces/${spaceId}/orders/${id}/order.pdf?locale=${i18n.global.locale.value}`;
