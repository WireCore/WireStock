import type { ResultOf } from '@graphql-typed-document-node/core';
import { graphql } from '@wirestock/api-types';
import { formatQuantity, parseQuantity } from '@wirestock/client';
import { t, type Locale, type TextKey } from '../i18n';
import type { CopyProduct, CustomField } from './copy';
import { customText, savedValue } from './customFields';

export const productDocument = graphql(`
	query AppProduct($spaceId: ID!, $id: ID!) {
		product(spaceId: $spaceId, id: $id) {
			...CopyProduct
		}
	}
`);

export const updateProductDocument = graphql(`
	mutation AppUpdateProduct(
		$spaceId: ID!
		$id: ID!
		$input: UpdateProductInput!
	) {
		updateProduct(spaceId: $spaceId, id: $id, input: $input) {
			...CopyProduct
		}
	}
`);

export const settingFragment = graphql(`
	fragment CopySetting on ProductSpaceSetting {
		productId
		minQuantity
		reorderQuantity
		reorderUnitId
		defaultLocationId
		revision
	}
`);

export const setSettingDocument = graphql(`
	mutation AppSetProductSetting(
		$spaceId: ID!
		$id: ID!
		$input: ProductSettingInput!
	) {
		setProductSetting(spaceId: $spaceId, productId: $id, input: $input) {
			...CopySetting
		}
	}
`);

export const settingDocument = graphql(`
	query AppProductSetting($spaceId: ID!, $id: ID!) {
		productSetting(spaceId: $spaceId, productId: $id) {
			...CopySetting
		}
	}
`);

/// What became of a product that cannot be edited any more.
export const keptProductDocument = graphql(`
	query AppKeptProduct($spaceId: ID!, $id: ID!) {
		productChanges(spaceId: $spaceId, productId: $id) {
			product {
				id
				name
			}
		}
	}
`);

/// Who gave the fields the values they have now.
export const productChangesDocument = graphql(`
	query AppProductChanges($spaceId: ID!, $id: ID!) {
		productChanges(spaceId: $spaceId, productId: $id) {
			product {
				id
				name
				category
				shelfLifeDays
				openedLifeDays
				customFields {
					fieldId
					value
				}
			}
			fields {
				field
				person
				at
			}
		}
		productSetting(spaceId: $spaceId, productId: $id) {
			minQuantity
		}
	}
`);

type ProductChanges = ResultOf<typeof productChangesDocument>;

export type CopySetting = ResultOf<typeof settingFragment>;

type OwnField =
	'name' | 'category' | 'shelfLifeDays' | 'openedLifeDays' | 'minQuantity';
/// A custom field by its id, as the change log names it.
export type CustomKey = `custom:${string}`;
export type Field = OwnField | CustomKey;
export type Value = string | number | null;

const isCustom = (field: Field): field is CustomKey =>
	field.startsWith('custom:');
const idOf = (field: CustomKey) => field.slice('custom:'.length);
export const definitionOf = (
	field: Field,
	fields: CustomField[] | undefined
): CustomField | undefined =>
	fields?.find((f) => isCustom(field) && f.id === idOf(field));

/// Whether an edit is of a custom field that was deleted since: the server then
/// shows no value, which is not one to choose.
export const isGone = (
	{ field }: Pick<FieldEdit, 'field'>,
	fields: CustomField[] | undefined
) => isCustom(field) && !!fields && !definitionOf(field, fields);

/// One changed field; what is not in the list was not touched, `mine: null`
/// clears it.
export type FieldEdit = {
	field: Field;
	/// What was shown before; in a conflict what the server has now.
	before: Value;
	mine: Value;
	/// Values that an attempt without an answer may have written.
	sent?: Value[];
	/// Of a custom field, as it was when it was edited: to name it when it is
	/// gone.
	custom?: CustomField;
};

/// An edit of a product or of its setting in the space.
export type ProductEdit = {
	product: { id: string; name: string; baseUnit: string };
	/// The one the values before belong to, or an older one: then the server
	/// answers CONFLICT and the values are compared.
	revision: number;
	fields: FieldEdit[];
};

/// A product or a setting as the server has it.
type Values = Partial<Record<OwnField, Value>> &
	Partial<Pick<CopyProduct, 'customFields'>>;
export type ServerValues = { revision: number } & Values;

export const valueOf = (row: Values, field: Field): Value =>
	isCustom(field)
		? savedValue(row.customFields ?? [], idOf(field))
		: // eslint-disable-next-line security/detect-object-injection -- closed union
			(row[field] ?? null);

/// Whether two values are the same; amounts by number ("2" and "2.000").
export const sameValue = (field: Field, a: Value, b: Value): boolean =>
	a === b ||
	(field === 'minQuantity' &&
		a !== null &&
		b !== null &&
		Number(a) === Number(b));

const customOf = (fields: FieldEdit[]) =>
	fields.flatMap(({ field, mine }) =>
		isCustom(field)
			? [{ fieldId: idOf(field), value: mine as string | null }]
			: []
	);
const ownOf = (fields: FieldEdit[]) =>
	Object.fromEntries(
		fields.filter((f) => !isCustom(f.field)).map((f) => [f.field, f.mine])
	);

/// The fields as the input of the request: of the custom ones only these, the
/// server leaves the others as they are.
export function inputOf(fields: FieldEdit[]) {
	const customFields = customOf(fields);
	return { ...ownOf(fields), ...(customFields.length && { customFields }) };
}

/// The fields over the values of a row.
export function withValues<T extends object>(row: T, fields: FieldEdit[]): T {
	const custom = customOf(fields);
	const { customFields = [] } = row as Values;
	return {
		...row,
		...ownOf(fields),
		...(custom.length && {
			customFields: [
				...customFields.filter(
					(v) => !custom.some((c) => c.fieldId === v.fieldId)
				),
				...custom.filter((c) => c.value !== null),
			],
		}),
	};
}

/// A later edit joins one that waits. `unanswered`: the server may have the
/// waiting one already. A field back at its first value goes, unless the server
/// may have another one.
export function joinEdits(
	waiting: FieldEdit[],
	next: FieldEdit[],
	unanswered: boolean
): FieldEdit[] {
	const joined = next.map((n) => {
		const w = waiting.find((f) => f.field === n.field);
		if (!w) return n;
		const sent = [...(w.sent ?? []), ...(unanswered ? [w.mine] : [])];
		return {
			...n,
			before: w.before,
			...(sent.length && { sent }),
		};
	});
	return [
		...waiting.filter((w) => !next.some((n) => n.field === w.field)),
		...joined,
	].filter((f) => f.sent || !sameValue(f.field, f.before, f.mine));
}

/// Compares the waiting edits of one product, in order, with what the server
/// has now. `left`: per edit what still has to be sent, against that state.
/// `conflicts`: what was changed differently on both sides, with the last value
/// from here.
export function settleEdits(edits: FieldEdit[][], server: ServerValues) {
	/// As the server will have it once the edits before were sent.
	const now = new Map<Field, Value>();
	const conflicts = new Map<Field, FieldEdit>();
	const left = edits.map((fields) =>
		fields.flatMap(({ sent = [], ...edit }): FieldEdit[] => {
			const { field, before, mine } = edit;
			const value = now.has(field)
				? now.get(field)!
				: valueOf(server, field);
			// A later edit decides anew about a field.
			conflicts.delete(field);
			// Also an edit whose answer got lost.
			if (sameValue(field, value, mine)) return [];
			if (![before, ...sent].some((v) => sameValue(field, v, value))) {
				conflicts.set(field, { ...edit, before: value });
				return [];
			}
			now.set(field, mine);
			return [{ ...edit, before: value }];
		})
	);
	return { left, conflicts: [...conflicts.values()] };
}

const FIELD_LABELS: Record<OwnField, TextKey> = {
	name: 'product.name',
	category: 'product.category',
	shelfLifeDays: 'product.shelfLife',
	openedLifeDays: 'product.openedLife',
	minQuantity: 'product.minStock',
};

/// The name of an edited field; `fields` are the custom ones as far as known.
export function fieldLabel(
	{ field, custom }: FieldEdit,
	fields: CustomField[] | undefined
): string {
	return isCustom(field)
		? ((definitionOf(field, fields) ?? custom)?.name ?? t('fields.title'))
		: // eslint-disable-next-line security/detect-object-injection -- closed union
			t(FIELD_LABELS[field]);
}

/// A value in words, e.g. "21 Tage"; `custom` of a custom field.
export function valueText(
	field: Field,
	value: Value,
	baseUnit: string,
	locale: Locale,
	custom?: CustomField
): string {
	if (value === null) return t('product.noValue');
	if (custom) return customText(custom, String(value), locale);
	if (field === 'minQuantity')
		return formatQuantity(Number(value), baseUnit, locale);
	if (field === 'shelfLifeDays' || field === 'openedLifeDays')
		return value === 1
			? t('product.day')
			: t('product.days', { count: String(value) });
	return String(value);
}

/// The limits of the server: an Int, and what a date still holds.
export const MAX_DAYS = {
	shelfLifeDays: 2_147_483_647,
	openedLifeDays: 36_500,
};

/// What the edit form holds; empty numbers are null.
export type EditForm = {
	name: string;
	category: string;
	shelfLifeDays: number | null;
	openedLifeDays: number | null;
	minQuantity: number | null;
};

/// The form as the API takes it, and which fields are not valid. For the
/// minimum 0 and empty both mean none, like in the web app.
export function readForm(form: EditForm) {
	const name = form.name.trim();
	const daysBad = (field: keyof typeof MAX_DAYS) => {
		// eslint-disable-next-line security/detect-object-injection -- closed union
		const [days, max] = [form[field], MAX_DAYS[field]];
		return (
			days !== null &&
			!(Number.isInteger(days) && days >= 0 && days <= max)
		);
	};
	const min = form.minQuantity || null;
	const minQuantity = min && parseQuantity(String(min));
	const values = {
		name,
		category: form.category.trim() || null,
		shelfLifeDays: form.shelfLifeDays,
		openedLifeDays: form.openedLifeDays,
		minQuantity,
	};
	const invalid = [
		...(name ? [] : ['name' as const]),
		...(['shelfLifeDays', 'openedLifeDays'] as const).filter(daysBad),
		...(min && !minQuantity ? ['minQuantity' as const] : []),
	];
	return { values, invalid };
}

/// Who gave a field in conflict the server's value, and when; undefined when
/// that is not known, or the server has yet another value by now.
export function lastChange(
	{ field, before }: Pick<FieldEdit, 'field' | 'before'>,
	changes: ProductChanges | undefined
) {
	const now = {
		...changes?.productChanges.product,
		...changes?.productSetting,
	};
	return sameValue(field, valueOf(now, field), before)
		? changes?.productChanges.fields.find((c) => c.field === field)
		: undefined;
}
