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

/// What is under a field. In words, as screen readers do not read the star of
/// the label.
export const fieldHint = (
	{ required }: Pick<CustomField, 'required'>,
	value: string | null
) =>
	required
		? t(value?.trim() ? 'fields.required' : 'fields.missing')
		: undefined;

/// The typed or pasted text: on one line, as the field of the web has it. Breaks
/// the saved value has (the server keeps them) are not taken out.
export const textEdit = (next: string, saved: string | null) =>
	saved?.includes('\n') ? next : next.replace(/\s*[\r\n]\s*/g, ' ');

/// Exact in every client, as the server takes it.
// eslint-disable-next-line security/detect-unsafe-regex -- bounded, no nesting
const NUMBER = /^-?\d{1,12}(\.\d{1,3})?$/;
// eslint-disable-next-line security/detect-unsafe-regex -- three digits a step
const GROUPED = /^-?[1-9]\d{0,2}(,\d{3})+(\.\d+)?$/;

/// "1.234,5" to "1,234.5" and back.
const swap = (text: string) =>
	text.replace(/[.,]/g, (sign) => (sign === ',' ? '.' : ','));
/// A number as it is written in English, with or without groups, or null.
function english(text: string): string | null {
	const plain = GROUPED.test(text) ? text.replaceAll(',', '') : text;
	// Not "-0".
	return NUMBER.test(plain) ? String(Number(plain) + 0) : null;
}
const clean = (typed: string) => typed.trim().replace('\u2212', '-');

/// A typed number as the server stores it, or null. It is read as the app shows
/// it: "12.500" is 12500 in German and 12.5 in English. The other sign is taken
/// where it cannot separate thousands ("12.5", "0.125").
function readNumber(typed: string, locale: Locale): string | null {
	const text = clean(typed);
	const [own, other] =
		locale === 'de' ? [swap(text), text] : [text, swap(text)];
	return (
		english(own) ??
		(/^-?(\d+\.\d{1,2}|0\.\d{3})$/.test(other) ? english(other) : null)
	);
}

/// Why a typed number is not taken.
export function numberError(typed: string, locale: Locale): string {
	const text = clean(typed);
	// Right in the other language: nobody knows which one was meant.
	return english(locale === 'de' ? text : swap(text))
		? t('fields.numberUnclear', {
				example: new Intl.NumberFormat(locale).format(1234.5),
			})
		: t('fields.numberInvalid');
}

/// The changed values of the form (by field id, null: cleared) as the API takes
/// them, and the ids of the fields that are not valid. Fields that do not apply
/// to the typed category stay as they are, and a missing required one does not
/// count as invalid.
export function readCustom(
	fields: CustomField[],
	category: string,
	saved: CopyProduct['customFields'],
	form: ReadonlyMap<string, string | null>,
	locale: Locale
) {
	const values: Partial<Record<CustomKey, Value>> = {};
	const invalid: string[] = [];
	for (const field of fields) {
		if (!form.has(field.id) || !appliesTo(field, category)) continue;
		const typed = form.get(field.id)?.normalize('NFC').trim() || null;
		const value =
			typed && field.type === 'number'
				? readNumber(typed, locale)
				: typed;
		if (typed && !value) invalid.push(field.id);
		else if (value !== savedValue(saved, field.id))
			values[`custom:${field.id}`] = value;
	}
	return { values, invalid };
}
