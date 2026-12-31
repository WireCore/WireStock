import {
	type CustomFieldDefinition,
	type CustomFieldType,
	Prisma,
} from '../generated/prisma/client.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';

/// The values of custom fields. Imports no other service: products, import,
/// export and merge all use it.

/// `removed`: products still have it, nobody can choose it any more.
export type Choice = { id: string; name: string; removed?: true };
export type FieldDefinition = Pick<
	CustomFieldDefinition,
	'id' | 'name' | 'type' | 'choices' | 'categories'
>;
export type FieldValueInput = { fieldId: string; value?: string | null };

export const choicesOf = (field: { choices: unknown }) =>
	field.choices as Choice[];

type Owner = { ownerUserId?: string; organizationId?: string };

/// The live fields of a catalog in their order.
export const liveFields = (db: Prisma.TransactionClient, owner: Owner) =>
	db.customFieldDefinition.findMany({
		where: { ...owner, deletedAt: null },
		orderBy: [{ position: 'asc' }, { id: 'asc' }],
	});

/// All stored values, also of deleted fields, by field.
export const valuesOf = (product: { customFields: unknown }) =>
	new Map(Object.entries(product.customFields as Record<string, string>));

/// Whether products of this category have the field.
export function appliesTo(
	{ categories }: { categories: unknown },
	category: string | null
) {
	const names = categories as string[];
	const own = category?.toLowerCase();
	return !names.length || names.some((c) => c.toLowerCase() === own);
}

/// The values a product shows: of live fields that apply to its category.
export function shownValues<T extends FieldDefinition>(
	fields: readonly T[],
	product: { customFields: unknown; category: string | null }
) {
	const values = valuesOf(product);
	return fields.flatMap((field) => {
		const value = values.get(field.id);
		return value !== undefined && appliesTo(field, product.category)
			? [{ field, value }]
			: [];
	});
}

export const choiceName = (field: { choices: unknown }, id: string) =>
	choicesOf(field).find((c) => c.id === id)?.name ?? id;

/// How a field and its value are written in the change log; `id` of a choice.
export const toldValue = (field: FieldDefinition, value: string) => ({
	field: field.name,
	type: field.type,
	...(field.type === 'choice'
		? { value: choiceName(field, value), id: value }
		: { value }),
});

/// What of it stays when the field or the choice is renamed.
export function toldStored(told: unknown) {
	if (!told) return null;
	const { type, value, id } = told as ReturnType<typeof toldValue> & {
		id?: string;
	};
	return `${type}:${id ?? value}`;
}

const MAX_TEXT = 1000;
/// Exact in every client, also as a floating-point number.
// eslint-disable-next-line security/detect-unsafe-regex -- bounded, no nesting
const NUMBER = /^-?\d{1,12}(\.\d{1,3})?$/;

/// `value` as it is stored, or null when it is none of the field. `stored` is
/// what the product has: a choice that was removed since may stay.
export function normalValue(
	field: Pick<FieldDefinition, 'type' | 'choices'>,
	value: string,
	stored?: string
): string | null {
	switch (field.type) {
		case 'text': {
			const text = value.normalize('NFC').trim();
			return text && text.length <= MAX_TEXT ? text : null;
		}
		case 'number':
			return NUMBER.test(value)
				? new Prisma.Decimal(value).toString()
				: null;
		case 'date': {
			const day = new Date(`${value}T00:00:00Z`);
			return /^[1-9]\d{3}-\d{2}-\d{2}$/.test(value) &&
				!Number.isNaN(day.getTime()) &&
				day.toISOString().slice(0, 10) === value
				? value
				: null;
		}
		case 'choice':
			return choicesOf(field).some(
				(c) => c.id === value && (!c.removed || value === stored)
			)
				? value
				: null;
		case 'boolean':
			return value === 'true' || value === 'false' ? value : null;
	}
}

export function fieldError(
	reason: 'FIELD_GONE' | 'FIELD_VALUE',
	fieldId: string
): never {
	throw Object.assign(
		new HttpError(400, ErrorCodes.VALIDATION, reason, { fieldId }),
		{ message: 'Invalid customFields' }
	);
}

/// The stored values after `input`: fields it does not name stay, null or an
/// empty text clears one.
export function withValues(
	fields: readonly FieldDefinition[],
	stored: ReadonlyMap<string, string>,
	input: readonly FieldValueInput[]
) {
	const next = new Map(stored);
	for (const { fieldId, value } of input) {
		const field =
			fields.find((f) => f.id === fieldId) ??
			fieldError('FIELD_GONE', fieldId);
		if (!value?.trim()) next.delete(fieldId);
		else
			next.set(
				fieldId,
				normalValue(field, value, stored.get(fieldId)) ??
					fieldError('FIELD_VALUE', fieldId)
			);
	}
	return next;
}

/// The fields that differ, for the change log: `custom:<id>` with name, type
/// and value, null for none.
export const toldValues = (
	fields: readonly FieldDefinition[],
	values: ReadonlyMap<string, string>
) =>
	Object.fromEntries(
		fields.map((f) => {
			const value = values.get(f.id);
			return [
				`custom:${f.id}`,
				value === undefined ? null : toldValue(f, value),
			];
		})
	);

/// What the filter of the catalog asks of one field. Without a condition: has
/// a value.
export type FieldFilter = {
	fieldId: string;
	empty?: boolean | null;
	equals?: string | null;
	contains?: string | null;
	from?: string | null;
	to?: string | null;
};

const CONDITIONS: Record<CustomFieldType, readonly string[]> = {
	text: ['contains'],
	number: ['from', 'to'],
	date: ['from', 'to'],
	choice: ['equals'],
	boolean: ['equals'],
};

/// The filter as SQL over the columns of `Product`: only products the field
/// applies to.
export function fieldCondition(
	field: FieldDefinition,
	{ fieldId, empty, ...asked }: FieldFilter
): Prisma.Sql {
	const { type } = field;
	const given = Object.entries(asked).filter(([, v]) => v != null) as [
		string,
		string,
	][];
	const value = Prisma.sql`JSON_VALUE(customFields, ${`$."${field.id}"`})`;
	const read = (text: string) =>
		(type === 'number' || type === 'date'
			? normalValue(field, text)
			: text) ?? fieldError('FIELD_VALUE', fieldId);
	const all = given.map(([key, text]) => {
		// eslint-disable-next-line security/detect-object-injection -- closed union
		if (empty || !CONDITIONS[type].includes(key))
			fieldError('FIELD_VALUE', fieldId);
		if (key === 'equals') return Prisma.sql`${value} = ${text}`;
		if (key === 'contains') {
			const like = `%${text
				.normalize('NFC')
				.trim()
				.replace(/[\\%_]/g, '\\$&')}%`;
			// As names are searched: without case and accents.
			return Prisma.sql`${value} COLLATE utf8mb4_unicode_ci LIKE ${like}`;
		}
		const [left, right] =
			type === 'number'
				? [
						Prisma.sql`CAST(${value} AS DECIMAL(18, 3))`,
						Prisma.sql`CAST(${read(text)} AS DECIMAL(18, 3))`,
					]
				: [value, Prisma.sql`${read(text)}`];
		return key === 'from'
			? Prisma.sql`${left} >= ${right}`
			: Prisma.sql`${left} <= ${right}`;
	});
	all.push(
		empty ? Prisma.sql`${value} IS NULL` : Prisma.sql`${value} IS NOT NULL`
	);
	const categories = field.categories as string[];
	if (categories.length)
		all.push(
			Prisma.sql`LOWER(category) COLLATE utf8mb4_bin IN (${Prisma.join(
				categories.map((c) => c.toLowerCase())
			)})`
		);
	return Prisma.join(all, ' AND ');
}
