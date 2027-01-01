import { graphql } from '@wirestock/api-types';

export const locationsQuery = graphql(`
	query Locations($spaceId: ID!) {
		locations(spaceId: $spaceId) {
			id
			name
			type
			movable
			imageUrl
			revision
			parent {
				id
			}
			path {
				id
				name
			}
		}
	}
`);

export const createLocationMutation = graphql(`
	mutation CreateLocation($input: CreateLocationInput!) {
		createLocation(input: $input) {
			id
		}
	}
`);

export const updateLocationMutation = graphql(`
	mutation UpdateLocation($id: ID!, $input: UpdateLocationInput!) {
		updateLocation(id: $id, input: $input) {
			id
			revision
		}
	}
`);

export const deleteLocationMutation = graphql(`
	mutation DeleteLocation($id: ID!, $revision: Int!) {
		deleteLocation(id: $id, revision: $revision)
	}
`);

export const moveLocationMutation = graphql(`
	mutation MoveLocation($input: MoveLocationInput!) {
		moveLocation(input: $input) {
			id
			revision
		}
	}
`);

export const setLocationImageMutation = graphql(`
	mutation SetLocationImage($id: ID!, $fileId: ID) {
		setLocationImage(id: $id, fileId: $fileId) {
			id
			imageUrl
			revision
		}
	}
`);

export const stockQuery = graphql(`
	query Stock(
		$spaceId: ID!
		$locationId: ID
		$search: String
		$expiringWithinDays: Int
		$sort: StockSort
		$includeSublocations: Boolean
		$productId: ID
		$lotKind: LotKind
	) {
		stock(
			spaceId: $spaceId
			locationId: $locationId
			includeSublocations: $includeSublocations
			productId: $productId
			lotKind: $lotKind
			search: $search
			expiringWithinDays: $expiringWithinDays
			sort: $sort
		) {
			id
			expiresOn
			openedOn
			quantity
			needsReview
			updatedAt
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
				category
				baseUnit
				tracking
				shelfLifeDays
				openedLifeDays
				units {
					id
					name
					factor
				}
			}
			location {
				id
				name
			}
		}
	}
`);

export const productsQuery = graphql(`
	query Products($spaceId: ID!, $search: String) {
		products(spaceId: $spaceId, search: $search) {
			id
			name
			category
			baseUnit
			tracking
			shelfLifeDays
			imageUrl
			units {
				id
				name
				factor
			}
		}
	}
`);

/// On-hand quantity per product, for the receive search results.
export const stockTotalsQuery = graphql(`
	query StockTotals($spaceId: ID!, $search: String) {
		stockTotals(spaceId: $spaceId, search: $search) {
			product {
				id
			}
			quantity
		}
	}
`);

export const productByCodeQuery = graphql(`
	query ProductByCode($spaceId: ID!, $code: String!) {
		productByCode(spaceId: $spaceId, code: $code) {
			id
			name
			baseUnit
			shelfLifeDays
		}
	}
`);

export const bookMutation = graphql(`
	mutation Book($input: BookingInput!) {
		book(input: $input) {
			movement {
				id
				parts {
					lot {
						id
						code
						kind
					}
					quantity
				}
			}
			lotMissing
			keptSuppliers {
				name
			}
		}
	}
`);

export const moveStockMutation = graphql(`
	mutation MoveStock($input: MoveStockInput!) {
		moveStock(input: $input) {
			movements {
				id
			}
			skippedStockItemIds
		}
	}
`);

export const movementsQuery = graphql(`
	query Movements(
		$spaceId: ID!
		$productId: ID
		$locationId: ID
		$userId: ID
		$projectId: ID
		$kinds: [MovementKind!]
		$reference: String
		$from: Date
		$to: Date
		$take: Int
		$before: ID
	) {
		movements(
			spaceId: $spaceId
			productId: $productId
			locationId: $locationId
			userId: $userId
			projectId: $projectId
			kinds: $kinds
			reference: $reference
			from: $from
			to: $to
			take: $take
			before: $before
		) {
			id
			type
			quantity
			unitName
			unitQuantity
			expiresOn
			note
			userId
			user {
				id
				name
			}
			occurredAt
			clientName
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
			}
			project {
				id
				name
				number
			}
			product {
				id
				name
				baseUnit
				tracking
			}
			parts {
				lot {
					id
					code
					kind
				}
				quantity
			}
			fromLocation {
				id
				name
			}
			toLocation {
				id
				name
			}
			movedLocation {
				id
				name
			}
		}
	}
`);

export const movementUsersQuery = graphql(`
	query MovementUsers($spaceId: ID!) {
		movementUsers(spaceId: $spaceId) {
			id
			name
		}
	}
`);

export type LocationRow = {
	id: string;
	name: string;
	type: string;
	movable: boolean;
	imageUrl?: string | null;
	revision: number;
	parent?: { id: string } | null;
	path?: { id: string; name: string }[];
};

/// "House / Kitchen / Box" for a location.
export const locationLabel = (l: Pick<LocationRow, 'name' | 'path'>) =>
	[...(l.path ?? []).map((p) => p.name), l.name].join(' / ');

/// The locations in tree order, each with its depth.
export function locationTree(locations: LocationRow[]) {
	const out: { location: LocationRow; depth: number }[] = [];
	const walk = (parent: string | null, depth: number) => {
		for (const location of locations.filter(
			(l) => (l.parent?.id ?? null) === parent
		)) {
			out.push({ location, depth });
			walk(location.id, depth + 1);
		}
	};
	walk(null, 0);
	return out;
}

export const canBook = (role: string | undefined) =>
	role === 'member' || role === 'manager';

/// The day of a moment, as it was here.
export const localDayText = (iso: string, locale: string) =>
	new Intl.DateTimeFormat(locale, {
		day: '2-digit',
		month: '2-digit',
		year: 'numeric',
	}).format(new Date(iso));

/// dd.mm.yyyy, hh:mm in the user's time zone.
export const dateTimeText = (iso: string, locale: string) =>
	new Intl.DateTimeFormat(locale, {
		day: '2-digit',
		month: '2-digit',
		year: 'numeric',
		hour: '2-digit',
		minute: '2-digit',
	}).format(new Date(iso));
