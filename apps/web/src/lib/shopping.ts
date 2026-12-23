import { graphql } from '@wirestock/api-types';

export const shoppingListQuery = graphql(`
	query ShoppingList($spaceId: ID!, $includeChecked: Boolean) {
		shoppingList(spaceId: $spaceId, includeChecked: $includeChecked) {
			id
			name
			quantity
			note
			unit
			checkedAt
			revision
			product {
				id
				name
				baseUnit
				shelfLifeDays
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

export const checkShoppingItemMutation = graphql(`
	mutation CheckShoppingItem($input: CheckShoppingItemInput!) {
		checkShoppingItem(input: $input) {
			id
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
	mutation RemoveShoppingItem($id: ID!) {
		removeShoppingItem(id: $id)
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
	checkedAt?: string | null;
	revision: number;
	product?: {
		id: string;
		name: string;
		baseUnit: string;
		shelfLifeDays?: number | null;
	} | null;
};

/// Units of a free-text line; the server accepts only these. Keep in step with
/// `KNOWN_UNITS` in apps/server/src/services/ShoppingService.ts.
export const SHOPPING_UNITS = ['Stück', 'Packung', 'kg', 'g', 'l', 'ml', 'm'];
