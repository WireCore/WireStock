import { randomUUID } from 'node:crypto';
import prisma from '../database.js';
import { type CustomFieldType, Prisma } from '../generated/prisma/client.js';
import { conflictError } from '../graphql/errors.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';
import { type By, changed, record } from './AuditService.js';
import {
	type Choice,
	choicesOf,
	liveFields,
	type FieldDefinition,
} from './customFieldValues.js';
import { type OwnerKey, ownerWhere, sameName, text } from './ProductService.js';
import { inCatalog } from './SupplierService.js';

type Tx = Prisma.TransactionClient;

export const MAX_FIELDS = 50;
const MAX_CHOICES = 100;

function invalid(message: string, reason?: string): never {
	throw Object.assign(new HttpError(400, ErrorCodes.VALIDATION, reason), {
		message,
	});
}

type ChoiceInput = { id?: string | null; name: string };
export type FieldInput = {
	name?: string | null;
	choices?: ChoiceInput[] | null;
	categories?: string[] | null;
	required?: boolean | null;
};

const clean = (name: string, what: string, max: number) =>
	text(name.normalize('NFC'), what, max);
/// A name on one line, also in the header of a file.
const cleanName = (name: string, what: string) =>
	clean(name.replace(/[\p{Cc}\u2028\u2029]+/gu, ' '), what, 64);

const twice = (names: string[]) =>
	new Set(names.map((n) => n.toLowerCase())).size < names.length;

function columns({ name, categories, required }: FieldInput) {
	const names = categories?.map((c) => clean(c, 'category', 255));
	return {
		...(name != null && { name: cleanName(name, 'name') }),
		...(names && {
			categories: names.filter(
				(c, i) => names.findIndex((other) => sameName(other, c)) === i
			),
		}),
		...(required != null && { required }),
	};
}

/// How many live products have each value of a field.
async function counts(db: Tx, ownerKey: OwnerKey, fieldId: string) {
	const { ownerUserId, organizationId } = ownerWhere(ownerKey);
	const rows = await db.$queryRaw<{ value: string; n: bigint }[]>`
		SELECT JSON_VALUE(customFields, ${`$."${fieldId}"`}) AS value,
			COUNT(*) AS n
		FROM Product WHERE deletedAt IS NULL AND ${
			organizationId
				? Prisma.sql`organizationId = ${organizationId}`
				: Prisma.sql`ownerUserId = ${ownerUserId}`
		}
		GROUP BY value HAVING value IS NOT NULL`;
	return new Map(rows.map((r) => [r.value, Number(r.n)]));
}

/// The choices after an edit: `input` in its order, then those left out that
/// products still have. A new one with the name of one that is left out or was
/// removed is that one again.
function mergeChoices(
	old: Choice[],
	input: ChoiceInput[],
	used: ReadonlyMap<string, number>
): Choice[] {
	const names = input.map((c) => cleanName(c.name, 'choice'));
	if (!names.length || names.length > MAX_CHOICES || twice(names))
		invalid('Invalid choices', 'FIELD_CHOICES');
	const ids = new Set(input.map((c) => c.id));
	const choices = input.map(({ id }, i) => {
		const name = names.at(i)!;
		if (id && !old.some((c) => c.id === id && !c.removed))
			invalid('Invalid choices', 'FIELD_CHOICES');
		const back = old.filter(
			(c) => !ids.has(c.id) && sameName(c.name, name)
		);
		const again = back.find((c) => !c.removed) ?? back[0];
		return { id: id ?? again?.id ?? randomUUID(), name };
	});
	if (new Set(choices.map((c) => c.id)).size < choices.length)
		invalid('Invalid choices', 'FIELD_CHOICES');
	return [
		...choices,
		...old
			.filter(
				(c) => used.has(c.id) && !choices.some((now) => now.id === c.id)
			)
			.map(({ id, name }) => ({ id, name, removed: true as const })),
	];
}

const view = (
	f: FieldDefinition & { required: boolean; revision: number }
) => ({
	id: f.id,
	name: f.name,
	type: f.type,
	choices: choicesOf(f).map((c) => ({ ...c, removed: !!c.removed })),
	categories: f.categories,
	required: f.required,
	revision: f.revision,
});

/// As the change log names it.
const told = (f: {
	name: string;
	choices: unknown;
	categories: unknown;
	required: boolean;
}) => ({
	name: f.name,
	choices: choicesOf(f)
		.filter((c) => !c.removed)
		.map((c) => c.name),
	appliesTo: f.categories,
	required: f.required,
});

const recordField = (
	tx: Tx,
	by: By,
	ownerKey: OwnerKey,
	{ id, name }: { id: string; name: string },
	change: {
		action: string;
		before?: Record<string, unknown>;
		after?: Record<string, unknown>;
	}
) =>
	record(
		tx,
		ownerKey,
		{ userId: by.userId, viaSpaceId: by.spaceId },
		{ area: 'catalog', kind: 'customField', id, name, ...change }
	);

const assertFree = (fields: FieldDefinition[], name: string, ownId?: string) =>
	fields.some((f) => f.id !== ownId && sameName(f.name, name)) &&
	invalid('Name already used', 'FIELD_TAKEN');

export const listFields = (ownerKey: OwnerKey) =>
	liveFields(prisma, ownerWhere(ownerKey));

/// A live field of the catalog, else FIELD_GONE.
async function current(
	tx: Tx,
	ownerKey: OwnerKey,
	id: string,
	revision?: number
) {
	const field = await tx.customFieldDefinition.findFirst({
		where: { id, ...ownerWhere(ownerKey), deletedAt: null },
	});
	if (!field) invalid('Field is gone', 'FIELD_GONE');
	if (revision !== undefined && field.revision !== revision)
		throw conflictError(view(field));
	return field;
}

export async function createField(
	by: By,
	ownerKey: OwnerKey,
	input: FieldInput & { name: string; type: CustomFieldType }
) {
	const { type } = input;
	const data = columns(input);
	const name = data.name ?? invalid('Invalid name');
	if (type !== 'choice' && input.choices?.length)
		invalid('Invalid choices', 'FIELD_CHOICES');
	const choices =
		type === 'choice'
			? mergeChoices(
					[],
					(input.choices ?? []).map((c) => ({ name: c.name })),
					new Map()
				)
			: [];
	return inCatalog(ownerKey, async (tx) => {
		const fields = await liveFields(tx, ownerWhere(ownerKey));
		if (fields.length >= MAX_FIELDS)
			invalid('Too many fields', 'FIELD_LIMIT');
		assertFree(fields, name);
		const field = await tx.customFieldDefinition.create({
			data: {
				...ownerWhere(ownerKey),
				...data,
				name,
				type,
				choices,
				position: (fields.at(-1)?.position ?? 0) + 1,
			},
		});
		await recordField(tx, by, ownerKey, field, { action: 'create' });
		return field;
	});
}

export async function updateField(
	by: By,
	ownerKey: OwnerKey,
	id: string,
	input: FieldInput & { revision: number }
) {
	const data = columns(input);
	return inCatalog(ownerKey, async (tx) => {
		const now = await current(tx, ownerKey, id, input.revision);
		if (data.name)
			assertFree(
				await liveFields(tx, ownerWhere(ownerKey)),
				data.name,
				id
			);
		if (input.choices && now.type !== 'choice')
			invalid('Invalid choices', 'FIELD_CHOICES');
		const field = await tx.customFieldDefinition.update({
			where: { id },
			data: {
				...data,
				...(input.choices && {
					choices: mergeChoices(
						choicesOf(now),
						input.choices,
						await counts(tx, ownerKey, id)
					),
				}),
				revision: { increment: 1 },
			},
		});
		const diff = changed(told(now), told(field));
		if (diff)
			await recordField(tx, by, ownerKey, field, {
				action: 'update',
				...diff,
			});
		return field;
	});
}

/// Soft: the products keep their values, hidden.
export function deleteField(
	by: By,
	ownerKey: OwnerKey,
	id: string,
	revision: number
) {
	return inCatalog(ownerKey, async (tx) => {
		const field = await current(tx, ownerKey, id, revision);
		await tx.customFieldDefinition.update({
			where: { id },
			data: { deletedAt: new Date(), revision: { increment: 1 } },
		});
		await recordField(tx, by, ownerKey, field, { action: 'delete' });
		return true;
	});
}

/// Swaps the field with its neighbour; the first and the last stay. The same
/// revision: an open form has no order in it.
export function moveField(ownerKey: OwnerKey, id: string, down: boolean) {
	return inCatalog(ownerKey, async (tx) => {
		const { position } = await current(tx, ownerKey, id);
		const fields = await liveFields(tx, ownerWhere(ownerKey));
		const at = fields.findIndex((f) => f.id === id) + (down ? 1 : -1);
		const other = at < 0 ? undefined : fields.at(at);
		if (!other) return fields;
		for (const [fieldId, to] of [
			[id, other.position],
			[other.id, position],
		] as const)
			await tx.customFieldDefinition.update({
				where: { id: fieldId },
				data: { position: to },
			});
		return liveFields(tx, ownerWhere(ownerKey));
	});
}

/// How many products have a value of the field, in all and by choice.
export async function fieldUsage(ownerKey: OwnerKey, id: string) {
	const field = await current(prisma, ownerKey, id);
	const used = await counts(prisma, ownerKey, id);
	return {
		products: [...used.values()].reduce((a, b) => a + b, 0),
		choices: choicesOf(field).map((c) => ({
			id: c.id,
			products: used.get(c.id) ?? 0,
		})),
	};
}
