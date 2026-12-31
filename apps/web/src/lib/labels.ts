import { graphql } from '@wirestock/api-types';

export type LabelKind = 'location' | 'product';
export type LabelFormat = 'a4' | 'roll62';
/// What to tick when the page opens; travels in the state of the navigation.
export type LabelChoice = { kind: LabelKind; ids: string[] };

/// Labels on one sheet and in one print, as the server has it.
export const PER_SHEET = 14;
export const MAX_LABELS = 500;

export const labelsMutation = graphql(`
	mutation Labels(
		$spaceId: ID!
		$kind: LabelKind!
		$ids: [ID!]!
		$first: Int
	) {
		labels(spaceId: $spaceId, kind: $kind, ids: $ids, first: $first) {
			id
			name
			detail
			url
		}
	}
`);

export const labelProductsQuery = graphql(`
	query LabelProducts($spaceId: ID!, $search: String, $skip: Int) {
		products(spaceId: $spaceId, search: $search, take: 200, skip: $skip) {
			id
			name
		}
	}
`);

export const labelTargetQuery = graphql(`
	query LabelTarget($kind: LabelKind!, $code: String!) {
		labelTarget(kind: $kind, code: $code) {
			location {
				id
			}
			product {
				id
				name
			}
			spaces {
				id
				name
				mode
			}
		}
	}
`);

export async function labelsPdf(
	spaceId: string,
	body: {
		kind: LabelKind | 'device';
		ids: string[];
		format: LabelFormat;
		locale: string;
	}
): Promise<Blob> {
	const response = await fetch(`/api/v1/spaces/${spaceId}/labels.pdf`, {
		method: 'POST',
		credentials: 'include',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body),
	});
	if (!response.ok)
		throw Object.assign(
			new Error('labels'),
			await response.json().catch(() => ({}))
		);
	return response.blob();
}
