import { useQuery } from '@tanstack/react-query';
import { graphql } from '@wirestock/api-types';
import { useMemo } from 'react';
import { t, type Locale } from '../i18n';
import { gql } from './api';
import { fieldsKey } from './context';
import {
	copyFields,
	useCopy,
	type CopyProduct,
	type CustomField,
} from './copy';
import type { CustomKey, Value } from './productEdit';

export const fieldsDocument = graphql(`
	query AppCustomFields($spaceId: ID!) {
		customFields(spaceId: $spaceId) {
			...CopyField
		}
	}
`);

/// The custom fields of the space's catalog, from the copy when there is one;
/// undefined until they are known.
export function useFields(spaceId: string) {
	const version = useCopy(spaceId)?.version;
	const local = useMemo(
		() => (version === undefined ? undefined : copyFields(spaceId)),
		[version, spaceId]
	);
	const query = useQuery({
		queryKey: fieldsKey(spaceId),
		queryFn: async () =>
			(await gql(fieldsDocument, { spaceId })).customFields,
		enabled: !local,
	});
	return { data: local ?? query.data, isError: !local && query.isError };
}

/// Whether products of this category have the field, as on the server.
export const appliesTo = (
	{ categories }: Pick<CustomField, 'categories'>,
	category: string | null
) =>
	!categories.length ||
	categories.some(
		(c) => c.toLowerCase() === (category ?? '').trim().toLowerCase()
	);

/// A value as people read it.
export function customText(
	field: CustomField,
	value: string,
	locale: Locale
): string {
	switch (field.type) {
		case 'number':
			return new Intl.NumberFormat(locale, {
				maximumFractionDigits: 3,
			}).format(Number(value));
		case 'date':
			return new Intl.DateTimeFormat(locale, {
				day: '2-digit',
				month: '2-digit',
				year: 'numeric',
				timeZone: 'UTC',
			}).format(new Date(value));
		case 'choice': {
			const choice = field.choices.find((c) => c.id === value);
			return choice ? choiceText(choice) : value;
		}
		case 'boolean':
			return t(value === 'true' ? 'fields.yes' : 'fields.no');
		default:
			return value;
	}
}

const choiceText = ({ name, removed }: CustomField['choices'][number]) =>
	removed ? t('fields.removedChoice', { name }) : name;

/// What a choice or yes/no field offers, none first. A removed choice only
/// where the product has it: the server takes it from nobody else.
export const fieldOptions = (field: CustomField, saved: string | null) => [
	{ value: '', label: t('product.noValue') },
	...(field.type === 'boolean'
		? [
				{ value: 'true', label: t('fields.yes') },
				{ value: 'false', label: t('fields.no') },
			]
		: field.choices
				.filter((c) => !c.removed || c.id === saved)
				.map((c) => ({ value: c.id, label: choiceText(c) }))),
];

/// The value a product has in a field, null for none.
export const savedValue = (
	values: CopyProduct['customFields'],
	fieldId: string
) => values.find((v) => v.fieldId === fieldId)?.value ?? null;

/// What the product page shows: the fields that apply and have a value, and the
/// required ones without.
export const shownFields = (
	fields: CustomField[],
	product: Pick<CopyProduct, 'category' | 'customFields'>
) =>
	fields
		.filter((f) => appliesTo(f, product.category))
		.map((field) => ({
			field,
			value: savedValue(product.customFields, field.id),
		}))
		.filter(({ field, value }) => value !== null || field.required);

/// Exact in every client, as the server takes it.
// eslint-disable-next-line security/detect-unsafe-regex -- bounded, no nesting
const NUMBER = /^-?\d{1,12}(\.\d{1,3})?$/;

/// A typed number ("-1,5" or "-1.5") as the server stores it, or null.
function readNumber(typed: string): string | null {
	const text = typed.replace('\u2212', '-').replace(',', '.');
	// Not "-0".
	return NUMBER.test(text) ? String(Number(text) + 0) : null;
}

/// The changed values of the form (by field id, null: cleared) as the API takes
/// them, and the ids of the fields that are not valid. Fields that do not apply
/// to the typed category stay as they are, and a missing required one does not
/// count as invalid.
export function readCustom(
	fields: CustomField[],
	category: string,
	saved: CopyProduct['customFields'],
	form: ReadonlyMap<string, string | null>
) {
	const values: Partial<Record<CustomKey, Value>> = {};
	const invalid: string[] = [];
	for (const field of fields) {
		if (!form.has(field.id) || !appliesTo(field, category)) continue;
		const typed = form.get(field.id)?.normalize('NFC').trim() || null;
		const value =
			typed && field.type === 'number' ? readNumber(typed) : typed;
		if (typed && !value) invalid.push(field.id);
		else if (value !== savedValue(saved, field.id))
			values[`custom:${field.id}`] = value;
	}
	return { values, invalid };
}
