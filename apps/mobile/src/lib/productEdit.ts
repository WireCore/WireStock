import type { ResultOf } from '@graphql-typed-document-node/core';
import { graphql } from '@wirestock/api-types';
import { formatQuantity, parseQuantity } from '@wirestock/client';
import { t, type Locale, type TextKey } from '../i18n';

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

export type Field =
	'name' | 'category' | 'shelfLifeDays' | 'openedLifeDays' | 'minQuantity';
export type Value = string | number | null;

/// One changed field; what is not in the list was not touched, `mine: null`
/// clears it.
export type FieldEdit = {
	field: Field;
	/// What was shown before; in a conflict what the server has now.
	before: Value;
	mine: Value;
	/// Values that an attempt without an answer may have written.
	sent?: Value[];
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
export type ServerValues = { revision: number } & Partial<Record<Field, Value>>;

export const valueOf = (
	row: Partial<Record<Field, Value>>,
	field: Field
	// eslint-disable-next-line security/detect-object-injection -- closed union
): Value => row[field] ?? null;

/// Whether two values are the same; amounts by number ("2" and "2.000").
export const sameValue = (field: Field, a: Value, b: Value): boolean =>
	a === b ||
	(field === 'minQuantity' &&
		a !== null &&
		b !== null &&
		Number(a) === Number(b));

/// The fields as the variables of the request, or over the values of a row.
export const valuesOf = (fields: FieldEdit[]) =>
	Object.fromEntries(fields.map((f) => [f.field, f.mine]));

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
		fields.flatMap(({ field, before, mine, sent = [] }): FieldEdit[] => {
			const value = now.has(field)
				? now.get(field)!
				: valueOf(server, field);
			// A later edit decides anew about a field.
			conflicts.delete(field);
			// Also an edit whose answer got lost.
			if (sameValue(field, value, mine)) return [];
			if (![before, ...sent].some((v) => sameValue(field, v, value))) {
				conflicts.set(field, { field, before: value, mine });
				return [];
			}
			now.set(field, mine);
			return [{ field, before: value, mine }];
		})
	);
	return { left, conflicts: [...conflicts.values()] };
}

export const FIELD_LABELS: Record<Field, TextKey> = {
	name: 'product.name',
	category: 'product.category',
	shelfLifeDays: 'product.shelfLife',
	openedLifeDays: 'product.openedLife',
	minQuantity: 'product.minStock',
};

/// A value in words, e.g. "21 Tage".
export function valueText(
	field: Field,
	value: Value,
	baseUnit: string,
	locale: Locale
): string {
	if (value === null) return t('product.noValue');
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
