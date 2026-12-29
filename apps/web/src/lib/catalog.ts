import { graphql } from '@wirestock/api-types';

export const catalogQuery = graphql(`
	query Catalog($spaceId: ID!, $search: String) {
		products(spaceId: $spaceId, search: $search) {
			id
			name
			category
			baseUnit
			manufacturer
			manufacturerNumber
			shelfLifeDays
			codes
			imageUrl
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
				shelfLifeDays
				imageUrl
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

/// Products of the product database (WCPD) that are not in the catalog yet.
export const productDatabaseQuery = graphql(`
	query ProductDatabase($spaceId: ID!, $search: String!) {
		searchProductDatabase(spaceId: $spaceId, search: $search) {
			name
			manufacturer
			gtin
			wcpdProductId
			imageUrl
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
			manufacturer
			manufacturerNumber
			shelfLifeDays
			codes
			imageUrl
			revision
		}
	}
`);

export const addProductCodeMutation = graphql(`
	mutation AddProductCode($spaceId: ID!, $id: ID!, $code: String!) {
		addProductCode(spaceId: $spaceId, id: $id, code: $code) {
			id
			name
			category
			baseUnit
			manufacturer
			manufacturerNumber
			shelfLifeDays
			codes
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
			manufacturer
			manufacturerNumber
			shelfLifeDays
			codes
			imageUrl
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
			manufacturer
			manufacturerNumber
			shelfLifeDays
			codes
			imageUrl
			revision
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
	manufacturer?: string | null;
	manufacturerNumber?: string | null;
	shelfLifeDays?: number | null;
	codes: string[];
	imageUrl?: string | null;
	revision: number;
};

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
