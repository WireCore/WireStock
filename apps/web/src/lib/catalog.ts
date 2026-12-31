import type { VariablesOf } from '@graphql-typed-document-node/core';
import { graphql } from '@wirestock/api-types';
import type { Unit } from '@wirestock/client';
import type { Tracking } from './lots';

export const catalogQuery = graphql(`
	query Catalog(
		$spaceId: ID!
		$search: String
		$customField: CustomFieldFilter
		$take: Int
	) {
		products(
			spaceId: $spaceId
			search: $search
			customField: $customField
			take: $take
		) {
			id
			name
			category
			baseUnit
			tracking
			manufacturer
			manufacturerNumber
			shelfLifeDays
			openedLifeDays
			customFields {
				fieldId
				value
			}
			codes
			units {
				id
				name
				factor
				codes
			}
			imageUrl
			wcpdProductId
			revision
		}
	}
`);

/// What the list asks of one custom field.
export type FieldFilter = NonNullable<
	VariablesOf<typeof catalogQuery>['customField']
>;

/// One product as the list has it, e.g. for the link of its label.
export const catalogProductQuery = graphql(`
	query CatalogProduct($spaceId: ID!, $id: ID!) {
		product(spaceId: $spaceId, id: $id) {
			id
			name
			category
			baseUnit
			tracking
			manufacturer
			manufacturerNumber
			shelfLifeDays
			openedLifeDays
			customFields {
				fieldId
				value
			}
			codes
			units {
				id
				name
				factor
				codes
			}
			imageUrl
			wcpdProductId
			revision
		}
	}
`);

export const lookupCodeQuery = graphql(`
	query LookupCode($spaceId: ID!, $code: String!) {
		lookupCode(spaceId: $spaceId, code: $code) {
			existsInCatalog
			product {
				id
				name
				baseUnit
				tracking
				shelfLifeDays
				imageUrl
				codes
				units {
					id
					name
					factor
				}
			}
			device {
				lot {
					id
					code
				}
				product {
					id
					name
				}
			}
			unit {
				id
				name
				factor
			}
			suggestion {
				name
				manufacturer
				gtin
				wcpdProductId
				imageUrl
			}
		}
	}
`);

/// Products of the product database (WCPD), without those already in the catalog
/// unless `includeKnown`.
export const productDatabaseQuery = graphql(`
	query ProductDatabase(
		$spaceId: ID!
		$search: String!
		$includeKnown: Boolean
	) {
		searchProductDatabase(
			spaceId: $spaceId
			search: $search
			includeKnown: $includeKnown
		) {
			name
			manufacturer
			gtin
			wcpdProductId
			imageUrl
		}
	}
`);

/// What saving only the days after opening needs.
export const productOpenedDaysQuery = graphql(`
	query ProductOpenedDays($spaceId: ID!, $id: ID!) {
		product(spaceId: $spaceId, id: $id) {
			id
			openedLifeDays
			revision
		}
	}
`);

export const updateProductMutation = graphql(`
	mutation UpdateProduct(
		$spaceId: ID!
		$id: ID!
		$input: UpdateProductInput!
	) {
		updateProduct(spaceId: $spaceId, id: $id, input: $input) {
			id
			name
			category
			baseUnit
			tracking
			manufacturer
			manufacturerNumber
			shelfLifeDays
			openedLifeDays
			customFields {
				fieldId
				value
			}
			codes
			units {
				id
				name
				factor
				codes
			}
			imageUrl
			revision
		}
	}
`);

export const addProductCodeMutation = graphql(`
	mutation AddProductCode(
		$spaceId: ID!
		$id: ID!
		$code: String!
		$unitId: ID
	) {
		addProductCode(
			spaceId: $spaceId
			id: $id
			code: $code
			unitId: $unitId
		) {
			id
			name
			category
			baseUnit
			tracking
			manufacturer
			manufacturerNumber
			shelfLifeDays
			openedLifeDays
			customFields {
				fieldId
				value
			}
			codes
			units {
				id
				name
				factor
				codes
			}
			imageUrl
			revision
		}
	}
`);

export const removeProductCodeMutation = graphql(`
	mutation RemoveProductCode($spaceId: ID!, $id: ID!, $code: String!) {
		removeProductCode(spaceId: $spaceId, id: $id, code: $code) {
			id
			name
			category
			baseUnit
			tracking
			manufacturer
			manufacturerNumber
			shelfLifeDays
			openedLifeDays
			customFields {
				fieldId
				value
			}
			codes
			units {
				id
				name
				factor
				codes
			}
			imageUrl
			revision
		}
	}
`);

export const addProductUnitMutation = graphql(`
	mutation AddProductUnit(
		$spaceId: ID!
		$productId: ID!
		$input: AddProductUnitInput!
	) {
		addProductUnit(
			spaceId: $spaceId
			productId: $productId
			input: $input
		) {
			id
			name
			category
			baseUnit
			tracking
			manufacturer
			manufacturerNumber
			shelfLifeDays
			openedLifeDays
			customFields {
				fieldId
				value
			}
			codes
			units {
				id
				name
				factor
				codes
			}
			imageUrl
			revision
		}
	}
`);

export const removeProductUnitMutation = graphql(`
	mutation RemoveProductUnit($spaceId: ID!, $productId: ID!, $unitId: ID!) {
		removeProductUnit(
			spaceId: $spaceId
			productId: $productId
			unitId: $unitId
		) {
			id
			name
			category
			baseUnit
			tracking
			manufacturer
			manufacturerNumber
			shelfLifeDays
			openedLifeDays
			customFields {
				fieldId
				value
			}
			codes
			units {
				id
				name
				factor
				codes
			}
			imageUrl
			revision
		}
	}
`);

/// What the space keeps of a product; revision 0 while nothing was set.
export const productSettingQuery = graphql(`
	query ProductSetting($spaceId: ID!, $productId: ID!) {
		productSetting(spaceId: $spaceId, productId: $productId) {
			productId
			minQuantity
			reorderQuantity
			reorderUnitId
			defaultLocationId
			revision
		}
	}
`);

export const setProductSettingMutation = graphql(`
	mutation SetProductSetting(
		$spaceId: ID!
		$productId: ID!
		$input: ProductSettingInput!
	) {
		setProductSetting(
			spaceId: $spaceId
			productId: $productId
			input: $input
		) {
			productId
			minQuantity
			reorderQuantity
			reorderUnitId
			defaultLocationId
			revision
		}
	}
`);

export const setProductImageMutation = graphql(`
	mutation SetProductImage($spaceId: ID!, $id: ID!, $fileId: ID!) {
		setProductImage(spaceId: $spaceId, id: $id, fileId: $fileId) {
			id
			name
			category
			baseUnit
			tracking
			manufacturer
			manufacturerNumber
			shelfLifeDays
			openedLifeDays
			customFields {
				fieldId
				value
			}
			codes
			units {
				id
				name
				factor
				codes
			}
			imageUrl
			revision
		}
	}
`);

export const linkProductMutation = graphql(`
	mutation LinkProduct($spaceId: ID!, $id: ID!, $input: LinkProductInput!) {
		linkProductToWcpd(spaceId: $spaceId, id: $id, input: $input) {
			id
			name
			category
			baseUnit
			tracking
			manufacturer
			manufacturerNumber
			shelfLifeDays
			openedLifeDays
			customFields {
				fieldId
				value
			}
			codes
			units {
				id
				name
				factor
				codes
			}
			imageUrl
			wcpdProductId
			revision
		}
	}
`);

export const mergePreviewQuery = graphql(`
	query MergePreview($spaceId: ID!, $keepId: ID!, $dropId: ID!) {
		mergePreview(spaceId: $spaceId, keepId: $keepId, dropId: $dropId) {
			keep {
				product {
					id
					name
					baseUnit
				}
				stock
				codes
				movements
			}
			drop {
				product {
					id
					name
					baseUnit
				}
				stock
				codes
				movements
			}
			result {
				product {
					baseUnit
				}
				stock
				codes
				movements
			}
			sharedSuppliers
			batchSuppliers {
				code
				keep
				drop
			}
			sharedDrafts
			sharedOrders
			customFieldsFilled {
				fieldId
				value
				hidden
			}
			customFieldsKept {
				fieldId
				keep
				drop
				hidden
			}
		}
	}
`);

export const mergeProductsMutation = graphql(`
	mutation MergeProducts($spaceId: ID!, $keepId: ID!, $dropId: ID!) {
		mergeProducts(spaceId: $spaceId, keepId: $keepId, dropId: $dropId) {
			id
		}
	}
`);

export const updateProductsMutation = graphql(`
	mutation UpdateProducts(
		$spaceId: ID!
		$ids: [ID!]!
		$input: UpdateProductsInput!
	) {
		updateProducts(spaceId: $spaceId, ids: $ids, input: $input) {
			id
		}
	}
`);

export const deleteProductMutation = graphql(`
	mutation DeleteProduct($spaceId: ID!, $id: ID!, $revision: Int!) {
		deleteProduct(spaceId: $spaceId, id: $id, revision: $revision)
	}
`);

export type ProductRow = {
	id: string;
	name: string;
	category?: string | null;
	baseUnit: string;
	tracking?: Tracking;
	manufacturer?: string | null;
	manufacturerNumber?: string | null;
	shelfLifeDays?: number | null;
	openedLifeDays?: number | null;
	customFields?: { fieldId: string; value: string }[];
	codes: string[];
	/// Smallest first.
	units?: ProductUnitRow[];
	imageUrl?: string | null;
	wcpdProductId?: string | null;
	revision: number;
};

export type ProductUnitRow = Unit & { codes: string[] };

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

/// Early check for the user; the server stays authoritative (also for pixels).
export function imageProblem(file: File): 'HEIC' | 'TYPE' | 'SIZE' | null {
	if (/^image\/hei[cf]$/.test(file.type) || /\.hei[cf]$/i.test(file.name))
		return 'HEIC';
	if (!IMAGE_TYPES.includes(file.type)) return 'TYPE';
	return file.size > MAX_IMAGE_BYTES ? 'SIZE' : null;
}

/// Uploads an image to the owner of the space's catalog; returns the file id.
export async function uploadImage(
	spaceId: string,
	file: File
): Promise<string> {
	const form = new FormData();
	form.append('file', file);
	const response = await fetch(
		`/api/v1/files?spaceId=${encodeURIComponent(spaceId)}`,
		{ method: 'POST', credentials: 'include', body: form }
	);
	if (!response.ok) {
		const failure = (await response.json().catch(() => ({}))) as {
			code?: string;
			reason?: string;
			limit?: string;
			max?: number;
		};
		throw Object.assign(new Error('upload'), {
			code: failure.code ?? 'INTERNAL',
			reason: failure.reason,
			limit: failure.limit,
			max: failure.max,
		});
	}
	return ((await response.json()) as { id: string }).id;
}
