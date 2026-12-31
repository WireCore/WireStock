import type { ResultOf } from '@graphql-typed-document-node/core';
import { graphql } from '@wirestock/api-types';
import { formatQuantity } from '@wirestock/client';
import { i18n } from '../i18n';

export type Tracking = 'none' | 'batch' | 'serial';

/// A batch or a device.
export type LotRow = {
	id: string;
	code: string;
	kind: 'batch' | 'serial';
	expiresOn?: string | null;
	supplier?: { id: string; name: string } | null;
};

/// The known lots of a product, the newest first.
export const lotsQuery = graphql(`
	query Lots($spaceId: ID!, $productId: ID!) {
		lots(spaceId: $spaceId, productId: $productId, take: 200) {
			id
			code
			kind
			expiresOn
			supplier {
				id
				name
			}
		}
	}
`);

/// What a withdrawal of the amount would take now.
export const withdrawalPlanQuery = graphql(`
	query WithdrawalPlan(
		$spaceId: ID!
		$productId: ID!
		$locationId: ID!
		$quantity: Decimal!
	) {
		withdrawalPlan(
			spaceId: $spaceId
			productId: $productId
			locationId: $locationId
			quantity: $quantity
		) {
			lot {
				id
				code
				kind
				expiresOn
			}
			quantity
		}
	}
`);

export const lotTraceQuery = graphql(`
	query LotTrace($spaceId: ID!, $lotId: ID!) {
		lotTrace(spaceId: $spaceId, lotId: $lotId) {
			lot {
				id
				code
				kind
				expiresOn
				supplier {
					id
					name
				}
			}
			product {
				id
				name
				baseUnit
			}
			spaces {
				id
				name
			}
			elsewhere
			received
			corrected
			used
			inStock
			steps {
				quantity
				movement {
					id
					spaceId
					type
					quantity
					note
					occurredAt
					countSessionId
					receipt {
						deliveryNote
						orderId
						orderNumber
						supplierName
					}
					assignment {
						person {
							name
						}
						dueOn
					}
					project {
						id
						name
						number
					}
					user {
						id
						name
					}
					fromLocation {
						id
						name
					}
					toLocation {
						id
						name
					}
				}
			}
			places {
				quantity
				location {
					id
					spaceId
					name
					path {
						id
						name
					}
				}
			}
			uses {
				project {
					id
					name
					number
				}
				note
				quantity
			}
		}
	}
`);
export type LotTrace = ResultOf<typeof lotTraceQuery>['lotTrace'];

export const isTracked = (product: { tracking?: Tracking }) =>
	!!product.tracking && product.tracking !== 'none';

/// The date of a row; one booked before its batch had a date has only that of
/// the batch.
export const bestBefore = (row: {
	expiresOn?: string | null;
	lot?: Pick<LotRow, 'expiresOn'> | null;
}): string | null => row.expiresOn ?? row.lot?.expiresOn ?? null;

/// "Charge L26-1207".
export const lotText = (lot: Pick<LotRow, 'code' | 'kind'>) =>
	i18n.global.t(`lots.name.${lot.kind}`, { code: lot.code });

/// "Charge L26-1207", "ohne Charge"; nothing for a product that is not tracked.
export function lotLabel(row: {
	lot?: LotRow | null;
	product: { tracking?: Tracking };
}): string {
	if (row.lot) return lotText(row.lot);
	return isTracked(row.product) ? withoutText(row.product.tracking) : '';
}

/// "ohne Charge", "ohne Seriennummer".
export const withoutText = (tracking?: Tracking) =>
	i18n.global.t(`lots.without.${tracking === 'serial' ? 'serial' : 'batch'}`);

/// The page of a lot: of the device, or the way of the batch.
export const lotRoute = (
	spaceId: string,
	lot: Pick<LotRow, 'id' | 'kind'>
) => ({
	name: lot.kind === 'serial' ? 'space-device' : 'space-batch',
	params: { id: spaceId, lotId: lot.id },
});

type Part = {
	lot?: Pick<LotRow, 'id' | 'code' | 'kind'> | null;
	quantity: string;
};
/// Goods in stock got their serial numbers: stored as an adjust of nothing that
/// changed its lots (`changed`). A count by hand that was right changed none.
export const isNaming = (
	m: {
		type: string;
		quantity?: string | null;
		countSessionId?: string | null;
	},
	changed: boolean
) =>
	m.type === 'adjust' &&
	!m.countSessionId &&
	Number(m.quantity) === 0 &&
	changed;

/// The parts of an amount per lot, in their order.
export function byLot(parts: readonly Part[]) {
	const sums = new Map<string, { lot: Part['lot']; quantity: number }>();
	for (const { lot, quantity } of parts) {
		const sum = sums.get(lot?.id ?? '') ?? { lot, quantity: 0 };
		sum.quantity += Number(quantity);
		sums.set(lot?.id ?? '', sum);
	}
	return [...sums.values()];
}

/// "L26-1207: 4,2 kg, dann L26-1214: 0,8 kg".
export function partsText(
	parts: readonly Part[],
	{ baseUnit, tracking }: { baseUnit: string; tracking?: Tracking }
): string {
	const { t, locale } = i18n.global;
	return byLot(parts)
		.map(
			({ lot, quantity }) =>
				`${lot?.code ?? withoutText(tracking)}: ${formatQuantity(quantity, baseUnit, locale.value)}`
		)
		.join(t('lots.then'));
}

/// A calendar date as dd.mm.yyyy: UTC, so it never shifts a day.
export const dayText = (iso: string) =>
	new Intl.DateTimeFormat(i18n.global.locale.value, {
		day: '2-digit',
		month: '2-digit',
		year: 'numeric',
		timeZone: 'UTC',
	}).format(new Date(iso));
