import { newMovementId } from '@wirestock/client';
import { t } from '../i18n';
import { shoppingKey } from './context';
import { queryClient } from './queryClient';
import { enqueue, flush } from './queue';

/// A line of the shopping list (`AppShopping`).
export type ShoppingRow = {
	id: string;
	name: string;
	quantity?: string | null;
	note?: string | null;
	/// Free-text lines only; a product line uses `product.baseUnit`.
	unit?: string | null;
	checkedAt?: string | null;
	revision: number;
	product?: {
		id: string;
		name: string;
		baseUnit: string;
		shelfLifeDays?: number | null;
	} | null;
};

export { shoppingKey };

/// Open items first-come order; the checked ones are listed apart.
export function splitItems(rows: ShoppingRow[]) {
	return {
		open: rows.filter((r) => !r.checkedAt),
		done: rows.filter((r) => r.checkedAt),
	};
}

/// The receipt booked together with the check-off (`ShoppingReceiveInput`).
export type Receive = {
	movementId: string;
	locationId: string;
	quantity: string;
	expiresOn?: string;
};

const update = (
	spaceId: string,
	change: (rows: ShoppingRow[]) => ShoppingRow[]
) =>
	queryClient.setQueryData<ShoppingRow[]>(
		shoppingKey(spaceId),
		(rows) => rows && change(rows)
	);

/// Queues a new item (free text, or a product of the catalog), shows it at
/// once and sends it; returns its client id. The same `id` again (a double
/// tap) is queued and shown once.
export function addItem(
	spaceId: string,
	item: {
		name?: string;
		productId?: string;
		productName?: string;
		quantity?: string;
		unit?: string;
	},
	id = newMovementId()
): string {
	const added = enqueue({
		id,
		spaceId,
		mutation: 'addShopping',
		variables: {
			input: {
				id,
				spaceId,
				...(item.productId
					? { productId: item.productId }
					: { name: item.name }),
				...(item.quantity && { quantity: item.quantity }),
				...(!item.productId && item.unit && { unit: item.unit }),
			},
		},
		label: [t('shopping.add'), item.productName ?? item.name]
			.filter(Boolean)
			.join(' · '),
	});
	if (!added) return id;
	update(spaceId, (rows) => [
		...rows,
		{
			id,
			name: (item.productName ?? item.name)!,
			quantity: item.quantity ?? null,
			note: null,
			unit: (!item.productId && item.unit) || null,
			checkedAt: null,
			revision: 0,
		},
	]);
	void flush();
	return id;
}

/// Queues the check-off (with `receive`: and the receipt, one transaction on
/// the server) and shows it at once, the receipt at `location` in the stock
/// too; false when it is queued already.
export function checkItem(
	spaceId: string,
	row: ShoppingRow,
	receive?: Receive,
	location?: { id: string; name: string }
): boolean {
	const added = enqueue({
		// The movement id makes a retry of the receipt book once.
		id: receive?.movementId ?? `check-${row.id}`,
		spaceId,
		mutation: 'checkShopping',
		variables: {
			input: {
				id: row.id,
				// When the person confirmed it, also offline.
				...(receive && {
					receive: {
						...receive,
						occurredAt: new Date().toISOString(),
					},
				}),
			},
		},
		label: [t('shopping.checkOff'), row.name].join(' · '),
		// A free-text line has no product yet that the stock could show.
		...(row.product &&
			location && { names: { product: row.product, location } }),
	});
	if (!added) return false;
	update(spaceId, (rows) =>
		rows.map((r) =>
			r.id === row.id ? { ...r, checkedAt: new Date().toISOString() } : r
		)
	);
	void flush();
	return true;
}
