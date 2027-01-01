import { graphql } from '@wirestock/api-types';
import type { Unit } from '@wirestock/client';
import type { Tracking } from './lots';

export const shoppingListQuery = graphql(`
	query ShoppingList($spaceId: ID!, $includeChecked: Boolean) {
		shoppingList(spaceId: $spaceId, includeChecked: $includeChecked) {
			id
			name
			quantity
			note
			unit
			source
			clientName
			onHand
			minQuantity
			onOrder
			checkedAt
			revision
			product {
				id
				name
				baseUnit
				tracking
				shelfLifeDays
				units {
					id
					name
					factor
				}
			}
		}
	}
`);

export const addShoppingItemMutation = graphql(`
	mutation AddShoppingItem($input: AddShoppingItemInput!) {
		addShoppingItem(input: $input) {
			id
		}
	}
`);

export const updateShoppingItemMutation = graphql(`
	mutation UpdateShoppingItem($id: ID!, $input: UpdateShoppingItemInput!) {
		updateShoppingItem(id: $id, input: $input) {
			id
		}
	}
`);

/// Products below the space's minimum stock, with what to buy.
export const lowStockQuery = graphql(`
	query LowStock($spaceId: ID!) {
		lowStock(spaceId: $spaceId) {
			product {
				id
				name
				baseUnit
			}
			onHand
			minQuantity
			onOrder
			suggestedQuantity
			suggestedUnit {
				id
				name
				factor
			}
			location {
				id
				name
			}
		}
	}
`);

export const checkShoppingItemMutation = graphql(`
	mutation CheckShoppingItem($input: CheckShoppingItemInput!) {
		checkShoppingItem(input: $input) {
			id
			keptSuppliers {
				name
			}
		}
	}
`);

export const uncheckShoppingItemMutation = graphql(`
	mutation UncheckShoppingItem($id: ID!) {
		uncheckShoppingItem(id: $id) {
			id
		}
	}
`);

export const removeShoppingItemMutation = graphql(`
	mutation RemoveShoppingItem($id: ID!, $ordered: Boolean) {
		removeShoppingItem(id: $id, ordered: $ordered)
	}
`);

export const clearCheckedShoppingItemsMutation = graphql(`
	mutation ClearCheckedShoppingItems($spaceId: ID!) {
		clearCheckedShoppingItems(spaceId: $spaceId)
	}
`);

export type ShoppingRow = {
	id: string;
	name: string;
	quantity?: string | null;
	note?: string | null;
	/// Free-text lines only; a product line uses the product's baseUnit.
	unit?: string | null;
	source?: 'manual' | 'minStock' | 'almostEmpty';
	/// The chat client that put it there for a person.
	clientName?: string | null;
	/// Automatic lines only: the stock and the minimum, in base units.
	onHand?: string | null;
	minQuantity?: string | null;
	/// On open orders, in base units; null without any.
	onOrder?: string | null;
	checkedAt?: string | null;
	revision: number;
	product?: {
		id: string;
		name: string;
		baseUnit: string;
		tracking?: Tracking;
		shelfLifeDays?: number | null;
		units?: Unit[];
	} | null;
};

/// Units of a free-text line; the server accepts only these. Keep in step with
/// `KNOWN_UNITS` in apps/server/src/services/ShoppingService.ts.
export const SHOPPING_UNITS = ['Stück', 'Packung', 'kg', 'g', 'l', 'ml', 'm'];
