import { useQueries, useQuery } from '@tanstack/react-query';
import { graphql } from '@wirestock/api-types';
import { useMemo } from 'react';
import { gql } from './api';
import {
	locationsKey,
	shoppingKey,
	spacesKey,
	stockKey,
	type Choice,
	type StockFilter,
} from './context';
import { copyLocations, readableCopy, useCopy } from './copy';
import { useMe } from './me';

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
			timezone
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
			...StockRow
		}
	}
`);

export const lowStockDocument = graphql(`
	query AppLowStock($spaceId: ID!) {
		lowStock(spaceId: $spaceId) {
			onHand
			minQuantity
			product {
				id
				name
				baseUnit
				imageUrl
			}
		}
	}
`);

export const stockRowFragment = graphql(`
	fragment StockRow on StockItem {
		id
		expiresOn
		openedOn
		quantity
		needsReview
		updatedAt
		lotId
		lot {
			kind
			expiresOn
		}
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
`);

export const bookDocument = graphql(`
	mutation AppBook($input: BookingInput!) {
		book(input: $input) {
			stockItems {
				...StockRow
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
			clientName
			revision
			product {
				id
				name
				baseUnit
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
			bookedStockItems {
				...StockRow
			}
		}
	}
`);

/// The open lines before a product is marked as almost empty: one of them may
/// be what the server answers with.
export const openLinesDocument = graphql(`
	query AppOpenLines($spaceId: ID!) {
		shoppingList(spaceId: $spaceId) {
			id
			source
			revision
		}
	}
`);

export const almostEmptyDocument = graphql(`
	mutation AppAlmostEmpty($spaceId: ID!, $productId: ID!) {
		markAlmostEmpty(spaceId: $spaceId, productId: $productId) {
			id
			source
			createdById
			revision
		}
	}
`);

export const removeShoppingDocument = graphql(`
	mutation AppRemoveShopping($id: ID!) {
		removeShoppingItem(id: $id)
	}
`);

export const createLocationDocument = graphql(`
	mutation AppCreateLocation($input: CreateLocationInput!) {
		createLocation(input: $input) {
			...CopyLocation
		}
	}
`);

export const moveLocationDocument = graphql(`
	mutation AppMoveLocation($input: MoveLocationInput!) {
		moveLocation(input: $input) {
			...CopyLocation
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

/// The lists of all spaces of the account, its own and per organisation.
export function useAllSpaces(signedIn: boolean) {
	const me = useMe(signedIn);
	const orgs = me.data?.organizations ?? [];
	const lists = useQueries({
		queries: [
			{ ...spacesQuery({ kind: 'personal' }), enabled: signedIn },
			...orgs.map((o) => ({
				...spacesQuery({
					kind: 'organization',
					id: o.organization.id,
				}),
				enabled: signedIn,
			})),
		],
	});
	const all = [me, ...lists];
	const known = all.every((q) => q.isSuccess);
	return {
		lists,
		spaces: lists.flatMap((l) => l.data ?? []),
		/// Everything is loaded: a space that is missing is not listed.
		known,
		/// By the server just now, not kept on the device from before.
		fresh:
			known && all.every((q) => q.isFetchedAfterMount && !q.isFetching),
	};
}

export const spaceKey = (id: string) => ['space', id];

/// The active modules of a space: as the server answered at `at`, or as its
/// offline copy has them when that is newer (or the only one). Everything that
/// depends on a module asks here; `useSpace` already did.
export function activeModules(
	spaceId: string,
	answer: { modules: string[]; at: number } | undefined
): string[] | undefined {
	const copy = readableCopy(spaceId);
	return copy?.modules && (copy.syncedAt ?? 0) > (answer?.at ?? 0)
		? copy.modules
		: answer?.modules;
}

/// A space with its active modules; one that is switched off while the app is
/// open goes with the next sync.
export function useSpace(id: string) {
	// Renders again with every sync.
	useCopy(id);
	const { data: space, dataUpdatedAt: at } = useQuery({
		queryKey: spaceKey(id),
		queryFn: async () => (await gql(spaceDocument, { id })).space,
	});
	// As a text, so a sync that changes nothing gives the same object.
	const on =
		space && activeModules(id, { modules: space.modules, at })!.join();
	const data = useMemo(
		() => space && { ...space, modules: on ? on.split(',') : [] },
		[space, on]
	);
	return { data };
}

/// The places of a space, from the copy when there is one.
export function useLocations(spaceId: string) {
	const version = useCopy(spaceId)?.version;
	const local = useMemo(
		() => (version === undefined ? undefined : copyLocations(spaceId)),
		[version, spaceId]
	);
	const query = useQuery({
		queryKey: locationsKey(spaceId),
		queryFn: async () =>
			(await gql(locationsDocument, { spaceId })).locations,
		enabled: !local,
	});
	return { data: local ?? query.data };
}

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

export const useLowStock = (spaceId: string) =>
	useQuery({
		queryKey: ['lowStock', spaceId],
		queryFn: async () =>
			(await gql(lowStockDocument, { spaceId })).lowStock,
	});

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
