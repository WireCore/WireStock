import type { ResultOf } from '@graphql-typed-document-node/core';
import { graphql } from '@wirestock/api-types';
import { toast } from '@wirecore/wirelayer-vue';
import { i18n } from '../i18n';

export const suppliersQuery = graphql(`
	query Suppliers($spaceId: ID!, $search: String, $take: Int, $skip: Int) {
		suppliers(
			spaceId: $spaceId
			search: $search
			take: $take
			skip: $skip
		) {
			suppliers {
				id
				name
				customerNumber
				email
				leadTimeDays
				productCount
				revision
			}
			hasMore
		}
	}
`);
export type SupplierRow = ResultOf<
	typeof suppliersQuery
>['suppliers']['suppliers'][number];

export const supplierProductsQuery = graphql(`
	query SupplierProducts(
		$spaceId: ID!
		$supplierId: ID
		$productId: ID
		$take: Int
		$skip: Int
	) {
		supplierProducts(
			spaceId: $spaceId
			supplierId: $supplierId
			productId: $productId
			take: $take
			skip: $skip
		) {
			entries {
				supplier {
					id
					name
					leadTimeDays
				}
				product {
					id
					name
					baseUnit
				}
				orderNumber
				price
				leadTimeDays
				preferred
			}
			hasMore
		}
	}
`);
export type SupplierEntry = ResultOf<
	typeof supplierProductsQuery
>['supplierProducts']['entries'][number];

/// How many products a supplier has by now.
export const supplierCountQuery = graphql(`
	query SupplierCount($spaceId: ID!, $id: ID!) {
		supplier(spaceId: $spaceId, id: $id) {
			productCount
		}
	}
`);

export const createSupplierMutation = graphql(`
	mutation CreateSupplier($spaceId: ID!, $input: CreateSupplierInput!) {
		createSupplier(spaceId: $spaceId, input: $input) {
			id
			name
			customerNumber
			email
			leadTimeDays
			productCount
			revision
		}
	}
`);
export const updateSupplierMutation = graphql(`
	mutation UpdateSupplier(
		$spaceId: ID!
		$id: ID!
		$input: UpdateSupplierInput!
	) {
		updateSupplier(spaceId: $spaceId, id: $id, input: $input) {
			id
			name
			customerNumber
			email
			leadTimeDays
			productCount
			revision
		}
	}
`);
export const deleteSupplierMutation = graphql(`
	mutation DeleteSupplier($spaceId: ID!, $id: ID!, $revision: Int!) {
		deleteSupplier(spaceId: $spaceId, id: $id, revision: $revision)
	}
`);
export const setSupplierProductMutation = graphql(`
	mutation SetSupplierProduct($spaceId: ID!, $input: SupplierProductInput!) {
		setSupplierProduct(spaceId: $spaceId, input: $input) {
			preferred
		}
	}
`);
export const removeSupplierProductMutation = graphql(`
	mutation RemoveSupplierProduct(
		$spaceId: ID!
		$supplierId: ID!
		$productId: ID!
	) {
		removeSupplierProduct(
			spaceId: $spaceId
			supplierId: $supplierId
			productId: $productId
		)
	}
`);
export const setPreferredSupplierMutation = graphql(`
	mutation SetPreferredSupplier(
		$spaceId: ID!
		$supplierId: ID!
		$productId: ID!
	) {
		setPreferredSupplier(
			spaceId: $spaceId
			supplierId: $supplierId
			productId: $productId
		) {
			preferred
		}
	}
`);

export const setLotSupplierMutation = graphql(`
	mutation SetLotSupplier($spaceId: ID!, $lotId: ID!, $supplierId: ID) {
		setLotSupplier(
			spaceId: $spaceId
			lotId: $lotId
			supplierId: $supplierId
		) {
			id
		}
	}
`);

/// After a receipt that named another supplier than the batch has.
export function tellKept(kept?: { name: string }[] | null) {
	const { t } = i18n.global;
	if (kept?.length)
		toast({
			type: 'warn',
			title: t('suppliers.keptTitle'),
			description: t('suppliers.keptText', {
				name: kept.map((s) => s.name).join(', '),
			}),
		});
}

/// The query keys that show suppliers and what they sell.
export const SUPPLIER_KEYS = ['suppliers', 'supplierProducts'];

/// "2 Tage" of the entry, else what is usual for the supplier.
export function leadTimeText(entry: SupplierEntry) {
	const days = entry.leadTimeDays ?? entry.supplier.leadTimeDays;
	return days == null ? '–' : i18n.global.t('suppliers.days', days);
}
