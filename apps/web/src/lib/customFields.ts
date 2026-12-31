import type { ResultOf } from '@graphql-typed-document-node/core';
import { graphql } from '@wirestock/api-types';
import { i18n } from '../i18n';

export const customFieldFields = graphql(`
	fragment CustomFieldFields on CustomFieldDefinition {
		id
		name
		type
		choices {
			id
			name
			removed
		}
		categories
		required
		revision
	}
`);
export type CustomField = ResultOf<typeof customFieldFields>;
export type CustomValue = { fieldId: string; value: string };

/// The fields of a catalog; the key is `['customFields', spaceId]`, though all
/// spaces of an owner share them: invalidate `['customFields']`.
export const customFieldsQuery = graphql(`
	query CustomFields($spaceId: ID!) {
		customFields(spaceId: $spaceId) {
			...CustomFieldFields
		}
	}
`);

export const customFieldUsageQuery = graphql(`
	query CustomFieldUsage($spaceId: ID!, $id: ID!) {
		customFieldUsage(spaceId: $spaceId, id: $id) {
			products
			choices {
				id
				products
			}
		}
	}
`);

export const productCategoriesQuery = graphql(`
	query ProductCategories($spaceId: ID!) {
		productCategories(spaceId: $spaceId)
	}
`);

export const createCustomFieldMutation = graphql(`
	mutation CreateCustomField($spaceId: ID!, $input: CreateCustomFieldInput!) {
		createCustomField(spaceId: $spaceId, input: $input) {
			...CustomFieldFields
		}
	}
`);

export const updateCustomFieldMutation = graphql(`
	mutation UpdateCustomField(
		$spaceId: ID!
		$id: ID!
		$input: UpdateCustomFieldInput!
	) {
		updateCustomField(spaceId: $spaceId, id: $id, input: $input) {
			...CustomFieldFields
		}
	}
`);

export const deleteCustomFieldMutation = graphql(`
	mutation DeleteCustomField($spaceId: ID!, $id: ID!, $revision: Int!) {
		deleteCustomField(spaceId: $spaceId, id: $id, revision: $revision)
	}
`);

export const moveCustomFieldMutation = graphql(`
	mutation MoveCustomField($spaceId: ID!, $id: ID!, $down: Boolean!) {
		moveCustomField(spaceId: $spaceId, id: $id, down: $down) {
			...CustomFieldFields
		}
	}
`);

/// Whether articles of this category have the field, as on the server.
export const appliesTo = (
	{ categories }: Pick<CustomField, 'categories'>,
	category: string
) =>
	!categories.length ||
	categories.some((c) => c.toLowerCase() === category.trim().toLowerCase());

/// A value as people read it.
export function valueText(field: CustomField, value: string): string {
	const { t, locale } = i18n.global;
	switch (field.type) {
		case 'number':
			return new Intl.NumberFormat(locale.value, {
				maximumFractionDigits: 3,
			}).format(Number(value));
		case 'date':
			return new Intl.DateTimeFormat(locale.value, {
				dateStyle: 'medium',
				timeZone: 'UTC',
			}).format(new Date(value));
		case 'choice':
			return field.choices.find((c) => c.id === value)?.name ?? value;
		case 'boolean':
			return t(value === 'true' ? 'customFields.yes' : 'customFields.no');
		default:
			return value;
	}
}

/// What a choice or yes/no field offers. A removed choice is only among them
/// where `removed` says so.
export const options = (
	field: CustomField,
	removed: (id: string) => boolean
): { value: string; label: string }[] =>
	field.type === 'boolean'
		? ['true', 'false'].map((value) => ({
				value,
				label: valueText(field, value),
			}))
		: field.choices
				.filter((c) => !c.removed || removed(c.id))
				.map((c) => ({
					value: c.id,
					label: c.removed
						? i18n.global.t('customFields.removedChoice', {
								name: c.name,
							})
						: c.name,
				}));
