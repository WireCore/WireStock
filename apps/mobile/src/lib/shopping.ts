import { newMovementId, type Unit } from '@wirestock/client';
import { t } from '../i18n';
import { shoppingKey } from './context';
import type { CopyProduct } from './copy';
import { queryClient } from './queryClient';
import { enqueue, flush, isMine, type QueueState } from './queue';

/// A line of the shopping list (`AppShopping`).
export type ShoppingRow = {
	id: string;
	name: string;
	quantity?: string | null;
	note?: string | null;
	/// Free-text lines only; a product line uses `product.baseUnit`.
	unit?: string | null;
	checkedAt?: string | null;
	/// The chat client that added it for the person.
	clientName?: string | null;
	revision: number;
	product?: {
		id: string;
		name: string;
		baseUnit: string;
		shelfLifeDays?: number | null;
		tracking?: CopyProduct['tracking'];
		/// Missing in a list that an app before 0.3 stored.
		units?: Unit[];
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
	/// In the unit, else in base units.
	quantity: string;
	unitId?: string;
	/// The factor that was shown.
	unitFactor?: string;
	expiresOn?: string;
	lotCode?: string;
	lotCodes?: string[];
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

/// Queues the mark of a product as almost empty and sends it. The server adds a
/// line, or keeps the one the product has. The id is for `undoMark`.
export function markAlmostEmpty(
	spaceId: string,
	product: { id: string; name: string }
): string {
	const id = newMovementId();
	enqueue({
		id,
		spaceId,
		mutation: 'almostEmpty',
		variables: { spaceId, productId: product.id },
		label: `${t('shopping.almostEmpty')} · ${product.name}`,
		mark: { name: product.name },
	});
	void flush();
	return id;
}

/// The products marked as almost empty that wait to be sent and are not in the
/// list yet. Their lines have no id before, so they cannot be checked off.
export function markedLines(
	spaceId: string,
	{ pending }: QueueState,
	open: ShoppingRow[]
): { id: string; name: string }[] {
	const listed = new Set(open.map((r) => r.product?.id));
	return pending.flatMap((e) => {
		const productId = e.variables.productId as string;
		if (!e.mark || e.mark.undone || e.spaceId !== spaceId || !isMine(e))
			return [];
		if (listed.has(productId)) return [];
		listed.add(productId);
		return [{ id: e.id, name: e.mark.name }];
	});
}

/// The lines that go once an undo was sent: the list leaves them out already.
export const removedLines = ({ pending }: QueueState) =>
	new Set(
		pending
			.filter((e) => e.mutation === 'removeShopping' && isMine(e))
			.map((e) => e.variables.id as string)
	);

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
