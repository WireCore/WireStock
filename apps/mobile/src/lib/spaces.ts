import { useQuery } from '@tanstack/react-query';
import { graphql } from '@wirestock/api-types';
import { gql } from './api';
import {
	locationsKey,
	shoppingKey,
	spacesKey,
	stockKey,
	type Choice,
	type StockFilter,
} from './context';

export const spacesDocument = graphql(`
	query AppSpaces($organizationId: ID) {
		spaces(organizationId: $organizationId) {
			id
			name
			mode
			modules
			myRole
			readOnlyReason
			owner {
				kind
				id
				name
			}
		}
	}
`);

export const spaceDocument = graphql(`
	query AppSpace($id: ID!) {
		space(id: $id) {
			id
			name
			mode
			modules
			myRole
			readOnlyReason
			owner {
				kind
				id
				name
			}
		}
	}
`);

export const locationsDocument = graphql(`
	query AppLocations($spaceId: ID!) {
		locations(spaceId: $spaceId) {
			id
			name
			parent {
				id
			}
		}
	}
`);

export const stockDocument = graphql(`
	query AppStock(
		$spaceId: ID!
		$locationId: ID
		$search: String
		$expiringWithinDays: Int
	) {
		stock(
			spaceId: $spaceId
			locationId: $locationId
			search: $search
			expiringWithinDays: $expiringWithinDays
		) {
			id
			expiresOn
			quantity
			needsReview
			updatedAt
			product {
				id
				name
				baseUnit
				imageUrl
			}
			location {
				id
				name
			}
		}
	}
`);

export const bookDocument = graphql(`
	mutation AppBook($input: BookingInput!) {
		book(input: $input) {
			movement {
				id
			}
		}
	}
`);

export const shoppingDocument = graphql(`
	query AppShopping($spaceId: ID!) {
		shoppingList(spaceId: $spaceId, includeChecked: true) {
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

export const addShoppingDocument = graphql(`
	mutation AppAddShopping($input: AddShoppingItemInput!) {
		addShoppingItem(input: $input) {
			id
		}
	}
`);

export const checkShoppingDocument = graphql(`
	mutation AppCheckShopping($input: CheckShoppingItemInput!) {
		checkShoppingItem(input: $input) {
			id
		}
	}
`);

export const settingsDocument = graphql(`
	query AppSettings {
		mySettings {
			expiryDays
		}
	}
`);

export const spacesQuery = (choice: Choice) => ({
	queryKey: spacesKey(choice),
	queryFn: async () =>
		(
			await gql(spacesDocument, {
				organizationId:
					choice.kind === 'organization' ? choice.id : undefined,
			})
		).spaces,
});

export const useSpaces = (choice: Choice) => useQuery(spacesQuery(choice));

export const useSpace = (id: string) =>
	useQuery({
		queryKey: ['space', id],
		queryFn: async () => (await gql(spaceDocument, { id })).space,
	});

export const useLocations = (spaceId: string) =>
	useQuery({
		queryKey: locationsKey(spaceId),
		queryFn: async () =>
			(await gql(locationsDocument, { spaceId })).locations,
	});

export const stockQuery = (spaceId: string, filter: StockFilter) => ({
	queryKey: stockKey(spaceId, filter),
	queryFn: async () =>
		(
			await gql(stockDocument, {
				spaceId,
				locationId: filter.locationId,
				search: filter.search || undefined,
				expiringWithinDays: filter.expiringWithinDays,
			})
		).stock,
});

export const useStock = (spaceId: string, filter: StockFilter) =>
	useQuery(stockQuery(spaceId, filter));

export const expiryDaysQuery = {
	queryKey: ['settings', 'expiry'],
	queryFn: async () => (await gql(settingsDocument)).mySettings.expiryDays,
};

export const useExpiryDays = () => useQuery(expiryDaysQuery);

export const useShopping = (spaceId: string, enabled = true) =>
	useQuery({
		queryKey: shoppingKey(spaceId),
		queryFn: async () =>
			(await gql(shoppingDocument, { spaceId })).shoppingList,
		enabled,
	});
