import { useMutation, useQuery } from '@tanstack/react-query';
import { graphql } from '@wirestock/api-types';
import { useMemo } from 'react';
import { gql } from './api';
import {
	copyDb,
	copyProduct,
	useCopy,
	writeRows,
	type CopyProduct,
} from './copy';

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
			...CopyProduct
		}
	}
`);

export const createProductDocument = graphql(`
	mutation AppCreateProduct($spaceId: ID!, $input: CreateProductInput!) {
		createProduct(spaceId: $spaceId, input: $input) {
			...CopyProduct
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

/// Puts a product of an answer into the copy that was open when it was asked
/// for (`file`), not into one of another account.
function store(
	file: ReturnType<typeof copyDb>,
	spaceId: string,
	product: CopyProduct
) {
	if (copyDb() !== file) return;
	try {
		writeRows(spaceId, { products: [product] });
	} catch {
		// E.g. a full disk: the next sync brings it.
	}
}

/// A product from the copy; one it does not have (yet) from the server, which
/// then goes into the copy.
export function useProduct(spaceId: string, id: string) {
	const version = useCopy(spaceId)?.version;
	const local = useMemo(
		() => (version === undefined ? null : copyProduct(spaceId, id)),
		[version, spaceId, id]
	);
	const query = useQuery({
		queryKey: productKey(spaceId, id),
		queryFn: async () => {
			const file = copyDb();
			const { product } = await gql(productDocument, { spaceId, id });
			store(file, spaceId, product);
			return product;
		},
		enabled: !local,
	});
	return {
		data: local ?? query.data,
		isPending: !local && query.isPending,
		isError: !local && query.isError,
	};
}

export const useCreateProduct = (spaceId: string) =>
	useMutation({
		mutationFn: async (input: {
			name: string;
			baseUnit: string;
			code: string;
			wcpdProductId: string | null;
		}) => {
			const file = copyDb();
			const { createProduct } = await gql(createProductDocument, {
				spaceId,
				input: {
					name: input.name,
					baseUnit: input.baseUnit,
					codes: input.code ? [input.code] : [],
					wcpdProductId: input.wcpdProductId,
				},
			});
			store(file, spaceId, createProduct);
			return createProduct;
		},
	});

/// Creating needs a writable space and at least the member role.
export const canCreate = (
	space: { readOnlyReason?: string | null; myRole: string } | null | undefined
) => !!space && !space.readOnlyReason && space.myRole !== 'viewer';
