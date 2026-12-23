import { useMutation, useQuery } from '@tanstack/react-query';
import { graphql } from '@wirestock/api-types';
import { gql } from './api';

export const lookupCodeDocument = graphql(`
	query AppLookupCode($spaceId: ID!, $code: String!) {
		lookupCode(spaceId: $spaceId, code: $code) {
			existsInCatalog
			product {
				id
				name
				baseUnit
				codes
				shelfLifeDays
				imageUrl
			}
			suggestion {
				name
				manufacturer
				gtin
				wcpdProductId
			}
		}
	}
`);

export const productDocument = graphql(`
	query AppProduct($spaceId: ID!, $id: ID!) {
		product(spaceId: $spaceId, id: $id) {
			id
			name
			baseUnit
			codes
			shelfLifeDays
			imageUrl
		}
	}
`);

export const createProductDocument = graphql(`
	mutation AppCreateProduct($spaceId: ID!, $input: CreateProductInput!) {
		createProduct(spaceId: $spaceId, input: $input) {
			id
			name
			baseUnit
			codes
			shelfLifeDays
			imageUrl
		}
	}
`);

/// The units offered when creating a product; the server takes any text up to
/// 32 characters, these are the common ones (default Stück). The shopping
/// units of the server (`KNOWN_UNITS` in ShoppingService.ts) are the same list.
export const UNITS = ['Stück', 'Packung', 'kg', 'g', 'l', 'ml', 'm'] as const;

// Keyed by space: the product of another space never shows here.
export const productKey = (spaceId: string, id: string) => [
	'product',
	spaceId,
	id,
];

export const useProduct = (spaceId: string, id: string) =>
	useQuery({
		queryKey: productKey(spaceId, id),
		queryFn: async () =>
			(await gql(productDocument, { spaceId, id })).product,
	});

export const useCreateProduct = (spaceId: string) =>
	useMutation({
		mutationFn: async (input: {
			name: string;
			baseUnit: string;
			code: string;
			wcpdProductId: string | null;
		}) =>
			(
				await gql(createProductDocument, {
					spaceId,
					input: {
						name: input.name,
						baseUnit: input.baseUnit,
						codes: input.code ? [input.code] : [],
						wcpdProductId: input.wcpdProductId,
					},
				})
			).createProduct,
	});

/// Creating needs a writable space and at least the member role.
export const canCreate = (
	space: { readOnlyReason?: string | null; myRole: string } | null | undefined
) => !!space && !space.readOnlyReason && space.myRole !== 'viewer';
