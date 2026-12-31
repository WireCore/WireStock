import prisma from '../database.js';
import { Prisma } from '../generated/prisma/client.js';
import { conflictError } from '../graphql/errors.js';
import { OPEN_COUNT } from './CountState.js';
import { type By, changed, record } from './AuditService.js';
import { createFile, imageUrl } from './FileService.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';
import {
	type FieldDefinition,
	fieldCondition,
	fieldError,
	type FieldFilter,
	type FieldValueInput,
	liveFields,
	toldValues,
	valuesOf,
	withValues,
} from './customFieldValues.js';
import { assertWithinLimit } from './LimitService.js';
import { dropAutomatic, isOnOrder, syncMinStock } from './MinStockService.js';
import { fetchWcpdImage, searchByGtin } from './WcpdClient.js';

function invalid(message: string, reason?: string): never {
	throw Object.assign(new HttpError(400, ErrorCodes.VALIDATION, reason), {
		message,
	});
}

/// A catalog: `u:<userId>` for a private account, `o:<organizationId>` for an
/// organization.
export type OwnerKey = string;

export type ProductInput = {
	name?: string | null;
	category?: string | null;
	tags?: string[] | null;
	baseUnit?: string | null;
	manufacturer?: string | null;
	manufacturerNumber?: string | null;
	shelfLifeDays?: number | null;
	openedLifeDays?: number | null;
	wcpdProductId?: string | null;
	tracking?: string | null;
};

/// The values the API shows, of live fields in their order; also those that do
/// not apply to the category, so a form that changes it can show them.
export function customFieldsOf(
	fields: readonly { id: string }[],
	product: { customFields: unknown }
) {
	const values = valuesOf(product);
	return fields.flatMap(({ id }) => {
		const value = values.get(id);
		return value === undefined ? [] : [{ fieldId: id, value }];
	});
}

export const withCodes = {
	codes: { orderBy: { code: 'asc' } },
} satisfies Prisma.ProductInclude;

export type ProductWithCodes = Prisma.ProductGetPayload<{
	include: typeof withCodes;
}>;

/// The catalog owner of a space (the space must exist). Inside a transaction
/// pass its client, so the query does not wait for a second pool connection.
export async function ownerOfSpace(
	spaceId: string,
	db: Prisma.TransactionClient = prisma
): Promise<OwnerKey> {
	const space = await db.space.findUniqueOrThrow({
		where: { id: spaceId },
		select: { ownerUserId: true, organizationId: true },
	});
	return space.organizationId
		? `o:${space.organizationId}`
		: `u:${space.ownerUserId}`;
}

/// The owner columns of a catalog, for `where` and `data`.
export function ownerWhere(ownerKey: OwnerKey): {
	ownerUserId?: string;
	organizationId?: string;
} {
	const id = ownerKey.slice(2);
	return ownerKey.startsWith('o:')
		? { organizationId: id }
		: { ownerUserId: id };
}

/// The product `id` or, after a merge, the one that took it over (combine with
/// `deletedAt: null`): requests of phones that were offline still name the old
/// one. One step is enough, a merge also moves on what was merged into the
/// dropped product. One query, so no merge can come between two.
export const idOrMerged = (id: string) =>
	({
		OR: [{ id }, { merged: { some: { id } } }],
	}) satisfies Prisma.ProductWhereInput;

export const keyOf = (p: {
	ownerUserId: string | null;
	organizationId: string | null;
}) => (p.organizationId ? `o:${p.organizationId}` : `u:${p.ownerUserId}`);

/// The product as the API returns it (the `extensions.current` of a CONFLICT).
export const view = (p: ProductWithCodes) => ({
	id: p.id,
	name: p.name,
	category: p.category,
	tags: p.tags,
	baseUnit: p.baseUnit,
	manufacturer: p.manufacturer,
	manufacturerNumber: p.manufacturerNumber,
	shelfLifeDays: p.shelfLifeDays,
	openedLifeDays: p.openedLifeDays,
	codes: p.codes.map((c) => c.code),
	imageUrl: imageUrl(p.imageFileId),
	wcpdProductId: p.wcpdProductId,
	tracking: p.tracking,
	labelCode: p.labelCode,
	revision: p.revision,
});

/// How units are read everywhere: with their codes, smallest first.
export const unitsQuery = {
	include: { codes: { orderBy: { code: 'asc' } } },
	orderBy: [{ factor: 'asc' }, { name: 'asc' }],
} satisfies Prisma.ProductUnitFindManyArgs;

/// The `extensions.current` of a CONFLICT: the product with its units.
async function currentView(
	p: ProductWithCodes,
	db: Prisma.TransactionClient = prisma
) {
	const units = await db.productUnit.findMany({
		where: { productId: p.id },
		...unitsQuery,
	});
	return {
		...view(p),
		customFields: customFieldsOf(
			await liveFields(db, ownerWhere(keyOf(p))),
			p
		),
		units: units.map((u) => ({
			id: u.id,
			name: u.name,
			factor: u.factor.toString(),
			codes: u.codes.map((c) => c.code),
		})),
	};
}

export function text(value: string, what: string, max: number): string {
	const trimmed = value.trim();
	if (!trimmed || trimmed.length > max) invalid(`Invalid ${what}`);
	return trimmed;
}

export const optionalText = (
	value: string | null | undefined,
	what: string,
	max: number
) => (value == null || !value.trim() ? null : text(value, what, max));

/// Trimmed and without inner spaces, so `4006381 333931` is `4006381333931`.
export function normalizeCode(code: string): string {
	const clean = code.replace(/\s+/g, '');
	if (!clean || clean.length > 64) invalid('Invalid code');
	return clean;
}

type Columns = Partial<
	Pick<
		ProductWithCodes,
		| 'name'
		| 'baseUnit'
		| 'category'
		| 'manufacturer'
		| 'manufacturerNumber'
		| 'shelfLifeDays'
		| 'openedLifeDays'
		| 'wcpdProductId'
		| 'tracking'
	> & { tags: string[] }
>;

export const MAX_TAGS = 100;

/// Each tag once. The limit keeps them within the column of the search text.
function tagsOf(tags: string[]) {
	const unique = [...new Set(tags)];
	if (unique.length > MAX_TAGS) invalid('Too many tags');
	return unique;
}

/// Validated columns for the fields present in `input`; for the optional
/// columns `null` clears, for the required ones it keeps the value.
function columns(input: ProductInput): Columns {
	const data: Columns = {};
	if (input.name != null) data.name = text(input.name, 'name', 255);
	if (input.baseUnit != null)
		data.baseUnit = text(input.baseUnit, 'baseUnit', 32);
	if (input.tags != null) {
		data.tags = tagsOf(input.tags.map((t) => text(t, 'tag', 64)));
	}
	// One of the enum `Tracking` of the API.
	if (input.tracking != null) data.tracking = input.tracking;
	if (input.category !== undefined)
		data.category = optionalText(input.category, 'category', 255);
	if (input.manufacturer !== undefined)
		data.manufacturer = optionalText(
			input.manufacturer,
			'manufacturer',
			255
		);
	if (input.manufacturerNumber !== undefined) {
		data.manufacturerNumber = optionalText(
			input.manufacturerNumber,
			'manufacturerNumber',
			255
		);
	}
	if (input.wcpdProductId !== undefined) {
		data.wcpdProductId = optionalText(
			input.wcpdProductId,
			'wcpdProductId',
			64
		);
	}
	if (input.shelfLifeDays !== undefined) {
		const days = input.shelfLifeDays;
		if (days != null && days < 0) invalid('Invalid shelfLifeDays');
		data.shelfLifeDays = days;
	}
	if (input.openedLifeDays !== undefined) {
		const days = input.openedLifeDays;
		// Bookings add it to a date, which must stay one the column holds.
		if (days != null && (days < 0 || days > 36_500))
			invalid('Invalid openedLifeDays');
		data.openedLifeDays = days;
	}
	return data;
}

const searchTextOf = (p: {
	name: string;
	category: string | null;
	manufacturer: string | null;
	tags: unknown;
}) =>
	[p.name, p.category, p.manufacturer, ...(p.tags as string[])]
		.filter(Boolean)
		.join('\n')
		.toLowerCase();

/// A unique-code violation is a duplicate code in the catalog.
async function codesUnique<T>(work: Promise<T>): Promise<T> {
	try {
		return await work;
	} catch (error) {
		if (
			error instanceof Prisma.PrismaClientKnownRequestError &&
			error.code === 'P2002'
		) {
			invalid('Code already in this catalog');
		}
		throw error;
	}
}

/// Products whose name, category, manufacturer, tags or codes contain `search`.
export function productSearch(
	search: string | null | undefined
): Prisma.ProductWhereInput {
	const s = search?.trim().toLowerCase();
	return s
		? {
				OR: [
					{ searchText: { contains: s } },
					{
						codes: {
							some: { code: { contains: s.replace(/\s+/g, '') } },
						},
					},
				],
			}
		: {};
}

/// Live products matching `visible` (the visibility filter), optionally by a
/// search over name, category, manufacturer, tags and codes. Filters are
/// combined with AND, so each may carry its own `OR` or `id`.
export async function listProducts(
	visible: Prisma.ProductWhereInput,
	{
		search,
		take,
		skip,
		ids,
	}: {
		search?: string | null;
		take: number;
		skip: number;
		/// Only these, in this order: that of names (`idsByField`).
		ids?: string[];
	}
) {
	if (!Number.isInteger(take) || take < 1 || take > 200)
		invalid('Invalid take');
	if (!Number.isInteger(skip) || skip < 0) invalid('Invalid skip');
	const where = [visible, productSearch(search), { deletedAt: null }];
	const orderBy = [
		{ name: 'asc' },
		{ id: 'asc' },
	] satisfies Prisma.ProductOrderByWithRelationInput[];
	if (!ids)
		return prisma.product.findMany({
			where: { AND: where },
			include: withCodes,
			orderBy,
			take,
			skip,
		});
	// In parts: a statement takes 65,535 parameters.
	const page: string[] = [];
	for (let i = 0; i < ids.length && page.length < skip + take; i += PART) {
		const part = await prisma.product.findMany({
			where: { AND: [...where, { id: { in: ids.slice(i, i + PART) } }] },
			select: { id: true },
			orderBy,
			take: skip + take - page.length,
		});
		page.push(...part.map((p) => p.id));
	}
	return prisma.product.findMany({
		where: { id: { in: page.slice(skip) }, deletedAt: null },
		include: withCodes,
		orderBy,
	});
}
const PART = 5000;

/// The products of the catalog that match a filter over a custom field, by name.
export async function idsByField(ownerKey: OwnerKey, filter: FieldFilter) {
	const owner = ownerWhere(ownerKey);
	const field =
		(await liveFields(prisma, owner)).find(
			(f) => f.id === filter.fieldId
		) ?? fieldError('FIELD_GONE', filter.fieldId);
	const rows = await prisma.$queryRaw<{ id: string }[]>`
		SELECT id FROM Product WHERE deletedAt IS NULL AND ${
			owner.organizationId
				? Prisma.sql`organizationId = ${owner.organizationId}`
				: Prisma.sql`ownerUserId = ${owner.ownerUserId}`
		} AND ${fieldCondition(field, filter)}
		ORDER BY name, id`;
	return rows.map((r) => r.id);
}

/// The categories of live products, by name; of two spellings the first.
export async function categoriesOf(visible: Prisma.ProductWhereInput) {
	const rows = await prisma.product.findMany({
		where: {
			AND: [visible, { deletedAt: null, category: { not: null } }],
		},
		distinct: ['category'],
		select: { category: true },
		orderBy: { category: 'asc' },
	});
	const names = new Map<string, string>();
	for (const { category } of rows) {
		const key = category!.toLowerCase();
		if (!names.has(key)) names.set(key, category!);
	}
	return [...names.values()];
}

/// The first live product matching all `filters` (combined with AND), or null.
export const findProduct = (...filters: Prisma.ProductWhereInput[]) =>
	prisma.product.findFirst({
		where: { AND: [...filters, { deletedAt: null }] },
		include: withCodes,
	});

/// Creates a product for a person: with its event, so `tx` is a transaction.
export async function addProduct(
	by: By,
	ownerKey: OwnerKey,
	input: Parameters<typeof createProduct>[1],
	tx: Prisma.TransactionClient
) {
	const product = await createProduct(ownerKey, input, tx);
	await recordProduct(tx, by, product, { action: 'create' });
	return product;
}

/// An event about a product; managers of all spaces of its owner see it.
export const recordProduct = (
	tx: Prisma.TransactionClient,
	by: By,
	product: Pick<
		ProductWithCodes,
		'id' | 'name' | 'ownerUserId' | 'organizationId'
	>,
	...changes: {
		action: string;
		before?: Record<string, unknown>;
		after?: Record<string, unknown>;
	}[]
) =>
	record(
		tx,
		keyOf(product),
		{ userId: by.userId, viaSpaceId: by.spaceId },
		...changes.map((c) => ({
			area: 'catalog' as const,
			kind: 'product' as const,
			id: product.id,
			name: product.name,
			...c,
		}))
	);

/// The import calls it directly: it has one event for all its lines.
export async function createProduct(
	ownerKey: OwnerKey,
	input: ProductInput & {
		name: string;
		codes?: string[] | null;
		/// Of custom fields, checked by the import.
		values?: ReadonlyMap<string, string>;
	},
	db: Prisma.TransactionClient = prisma
) {
	const data = columns(input);
	const name = data.name ?? invalid('Invalid name');
	const tags = data.tags ?? [];
	const codes = [...new Set((input.codes ?? []).map(normalizeCode))];
	return codesUnique(
		db.product.create({
			data: {
				...data,
				...ownerWhere(ownerKey),
				name,
				tags,
				customFields: Object.fromEntries(input.values ?? []),
				searchText: searchTextOf({
					name,
					category: data.category ?? null,
					manufacturer: data.manufacturer ?? null,
					tags,
				}),
				codes: { create: codes.map((code) => ({ code, ownerKey })) },
			},
			include: withCodes,
		})
	);
}

/// Adds what the WCPD knows about a product just created with `code`: its id,
/// the manufacturer and the main picture. Only fills empty fields and never
/// fails; the caller waits at most two seconds, a slow picture arrives later.
export async function completeFromWcpd(
	ownerKey: OwnerKey,
	userId: string,
	code: string
): Promise<void> {
	const work = async () => {
		const clean = normalizeCode(code);
		const [hit] = await searchByGtin(clean);
		if (!hit) return;
		const product = await findProduct(ownerWhere(ownerKey), {
			codes: { some: { code: clean } },
		});
		if (!product) return;
		if (!product.wcpdProductId || !product.manufacturer) {
			const manufacturer = product.manufacturer ?? hit.manufacturer;
			// Not over an edit that came in meanwhile.
			await prisma.product.updateMany({
				where: {
					id: product.id,
					revision: product.revision,
					deletedAt: null,
				},
				data: {
					wcpdProductId: product.wcpdProductId ?? hit.id,
					manufacturer,
					searchText: searchTextOf({ ...product, manufacturer }),
					revision: { increment: 1 },
				},
			});
		}
		await takeWcpdImage(ownerKey, userId, product, hit.imageId);
	};
	await atMostTwoSeconds(work());
}

/// Gives a product without a picture the one of the WCPD.
async function takeWcpdImage(
	ownerKey: OwnerKey,
	userId: string,
	product: { id: string; imageFileId: string | null },
	imageId: string | null
) {
	if (product.imageFileId || !imageId) return;
	const image = await fetchWcpdImage(imageId);
	if (!image) return;
	const file = await createFile(ownerKey, userId, image, true);
	const { count } = await prisma.product.updateMany({
		where: { id: product.id, imageFileId: null, deletedAt: null },
		// The same revision: it may arrive while someone has the product open, and
		// overwrites nothing they could have edited. Sync goes by `updatedAt`.
		data: { imageFileId: file.id },
	});
	// Another picture was faster: this one must not count as storage.
	if (!count) await prisma.file.delete({ where: { id: file.id } });
}

/// Waits for `work` at most two seconds; it goes on after that and never fails.
async function atMostTwoSeconds(work: Promise<void>) {
	const done = work.catch((error: unknown) => {
		// eslint-disable-next-line no-console -- no request logger here
		console.error('wcpd completion failed', error);
	});
	let timer: NodeJS.Timeout | undefined;
	await Promise.race([
		done,
		new Promise((resolve) => (timer = setTimeout(resolve, 2000))),
	]);
	clearTimeout(timer);
}

export const sameName = (a: string, b: string) =>
	a.toLowerCase() === b.toLowerCase();

/// Applies `input` when the caller saw the current revision, else CONFLICT.
export async function updateProduct(
	by: By,
	product: ProductWithCodes,
	input: ProductInput & {
		revision: number;
		customFields?: FieldValueInput[] | null;
	}
) {
	const data = columns(input);
	const { customFields } = input;
	const { count } = await prisma.$transaction(
		async (tx) => {
			// The catalog lock: no unit of the same name may appear meanwhile,
			// every booking sees one tracking, and the custom fields stay.
			if (data.baseUnit || data.tracking || customFields)
				await lockCatalog(tx, keyOf(product));
			if (data.baseUnit) {
				const units = await tx.productUnit.findMany({
					where: { productId: product.id },
				});
				if (units.some((u) => sameName(u.name, data.baseUnit!))) {
					invalid('A unit of the product has this name');
				}
			}
			// Locks the row: what is read then is what the edit replaces.
			const seen = await tx.product.updateMany({
				where: {
					id: product.id,
					revision: input.revision,
					deletedAt: null,
				},
				data: { revision: { increment: 1 } },
			});
			if (!seen.count) return seen;
			const now = await tx.product.findUniqueOrThrow({
				where: { id: product.id },
			});
			if (
				now.tracking === 'serial' &&
				data.tracking &&
				data.tracking !== 'serial' &&
				(await tx.stockItem.count({
					where: {
						productId: product.id,
						lot: { kind: 'serial' },
						quantity: { not: 0 },
					},
				}))
			) {
				invalid('Devices are in stock', 'SERIALS_IN_STOCK');
			}
			if (data.tracking && data.tracking !== 'serial')
				await assertNoneOut(tx, product.id);
			const fields: FieldDefinition[] = customFields
				? await liveFields(tx, ownerWhere(keyOf(now)))
				: [];
			const before = valuesOf(now);
			const values = withValues(fields, before, customFields ?? []);
			await tx.product.updateMany({
				where: { id: product.id },
				data: {
					...data,
					...(customFields && {
						customFields: Object.fromEntries(values),
					}),
					searchText: searchTextOf({ ...now, ...data }),
				},
			});
			const diff = changed(
				{ ...now, ...toldValues(fields, before) },
				{ ...data, ...toldValues(fields, values) }
			);
			if (diff) {
				await recordProduct(
					tx,
					by,
					{ ...now, ...data },
					{ action: 'update', ...diff }
				);
			}
			return seen;
		},
		{ isolationLevel: 'ReadCommitted' }
	);
	const current = await findProduct({ id: product.id });
	if (!current) invalid('Product is gone');
	if (!count) throw conflictError(await currentView(current));
	return current;
}

/// A device a person has must be able to come back.
async function assertNoneOut(tx: Prisma.TransactionClient, productId: string) {
	const out = await tx.assignment.count({
		where: { returnedAt: null, lot: { productId } },
	});
	if (out) invalid('Devices are handed out', 'DEVICES_OUT');
}

export const MAX_BULK = 200;

/// Sets category and manufacturer and adds tags for products of one catalog:
/// all of them or none. Empty fields stay as they are.
export async function updateProducts(
	by: By,
	ownerKey: OwnerKey,
	ids: string[],
	input: {
		category?: string | null;
		addTags?: string[] | null;
		manufacturer?: string | null;
	}
) {
	const unique = [...new Set(ids)];
	if (!unique.length || unique.length > MAX_BULK) invalid('Invalid ids');
	const { tags: added = [], ...data } = columns({
		category: input.category?.trim() || undefined,
		manufacturer: input.manufacturer?.trim() || undefined,
		tags: input.addTags?.filter((tag) => tag.trim()),
	});
	if (!added.length && !Object.keys(data).length)
		invalid('Nothing to change');
	const where = { id: { in: unique } };
	return prisma.$transaction(
		async (tx) => {
			await lockCatalog(tx, ownerKey);
			// Locks the rows: no edit gets lost between reading and writing.
			const { count } = await tx.product.updateMany({
				where: { ...where, ...ownerWhere(ownerKey), deletedAt: null },
				data: { revision: { increment: 1 } },
			});
			if (count !== unique.length) {
				invalid('Product is gone', 'PRODUCT_GONE');
			}
			for (const p of await tx.product.findMany({ where })) {
				const tags = added.length
					? tagsOf([...(p.tags as string[]), ...added])
					: (p.tags as string[]);
				await tx.product.updateMany({
					where: { id: p.id },
					data: {
						...data,
						tags,
						searchText: searchTextOf({ ...p, ...data, tags }),
					},
				});
				const diff = changed(p, { ...data, tags });
				if (diff)
					await recordProduct(tx, by, p, {
						action: 'update',
						...diff,
					});
			}
			return tx.product.findMany({
				where,
				include: withCodes,
				orderBy: [{ name: 'asc' }, { id: 'asc' }],
			});
		},
		{ isolationLevel: 'ReadCommitted', timeout: 30_000 }
	);
}

/// Fills the empty ones of these fields and adds the codes (the import). The
/// caller holds the catalog lock.
export async function completeProduct(
	tx: Prisma.TransactionClient,
	ownerKey: OwnerKey,
	id: string,
	input: Pick<
		ProductInput,
		| 'category'
		| 'manufacturer'
		| 'manufacturerNumber'
		| 'shelfLifeDays'
		| 'openedLifeDays'
		| 'tags'
	>,
	codes: string[],
	/// Of custom fields.
	values: ReadonlyMap<string, string>
) {
	// Locks the row: an edit does not need the catalog lock.
	await tx.product.updateMany({
		where: { id },
		data: { revision: { increment: 1 } },
	});
	const now = await tx.product.findUniqueOrThrow({ where: { id } });
	const data = columns({
		category: now.category ? undefined : input.category,
		manufacturer: now.manufacturer ? undefined : input.manufacturer,
		manufacturerNumber: now.manufacturerNumber
			? undefined
			: input.manufacturerNumber,
		shelfLifeDays:
			now.shelfLifeDays === null ? input.shelfLifeDays : undefined,
		openedLifeDays:
			now.openedLifeDays === null ? input.openedLifeDays : undefined,
		tags: (now.tags as string[]).length ? undefined : input.tags,
	});
	await tx.product.updateMany({
		where: { id },
		data: {
			...data,
			customFields: Object.fromEntries([...values, ...valuesOf(now)]),
			searchText: searchTextOf({ ...now, ...data }),
		},
	});
	await tx.productCode.createMany({
		data: codes.map((code) => ({ productId: id, code, ownerKey })),
	});
}

/// Links the product to one of the WCPD: adds its code, and manufacturer and
/// picture where there is none; the name only with `takeName`, another link only
/// with `replace`. The caller waits for the picture at most two seconds.
export async function linkToWcpd(
	by: By,
	product: ProductWithCodes,
	input: {
		gtin: string;
		wcpdProductId: string;
		takeName: boolean;
		replace: boolean;
	}
) {
	const code = normalizeCode(input.gtin);
	const hit =
		(await searchByGtin(code)).find((h) => h.id === input.wcpdProductId) ??
		invalid('Not in the product database', 'WCPD_GONE');
	const ownerKey = keyOf(product);
	const linked = await changeProduct(by, product, async (tx) => {
		const existing = await tx.productCode.findUnique({
			where: { ownerKey_code: { ownerKey, code } },
		});
		if (!existing) {
			await tx.productCode.create({
				data: { productId: product.id, code, ownerKey },
			});
		} else if (existing.productId !== product.id) {
			invalid('Code already in this catalog', 'CODE_TAKEN');
		}
		const now = await tx.product.findUniqueOrThrow({
			where: { id: product.id },
		});
		if (
			now.wcpdProductId &&
			now.wcpdProductId !== hit.id &&
			!input.replace
		) {
			invalid('Linked to another product', 'ALREADY_LINKED');
		}
		const data = columns({
			wcpdProductId: hit.id,
			manufacturer: now.manufacturer ?? hit.manufacturer,
			...(input.takeName && { name: hit.name }),
		});
		await tx.product.updateMany({
			where: { id: product.id },
			data: { ...data, searchText: searchTextOf({ ...now, ...data }) },
		});
		return changed(now, {
			...data,
			...(!existing && { code }),
		});
	});
	await atMostTwoSeconds(
		takeWcpdImage(ownerKey, by.userId, linked, hit.imageId)
	);
	return (await findProduct({ id: product.id })) ?? linked;
}

/// Soft delete; the product's codes are freed for reuse in the catalog.
/// Refused while it has stock anywhere: it could no longer be booked off.
/// Under the catalog lock, which every booking takes too.
export async function deleteProduct(
	by: By,
	product: ProductWithCodes,
	revision: number
) {
	await prisma.$transaction(
		async (tx) => {
			await lockCatalog(tx, keyOf(product));
			const stock = await tx.stockItem.count({
				where: { productId: product.id, quantity: { not: 0 } },
			});
			if (stock) invalid('Product has stock', 'HAS_STOCK');
			await assertNoneOut(tx, product.id);
			// Closing the count may still book it in.
			const counted = await tx.countEntry.count({
				where: {
					productId: product.id,
					session: { status: { in: [...OPEN_COUNT] } },
				},
			});
			if (counted) invalid('Product is being counted', 'IN_COUNT');
			if (await isOnOrder(tx, product.id))
				invalid('Product is on order', 'ON_ORDER');
			const { count } = await tx.product.updateMany({
				where: { id: product.id, revision, deletedAt: null },
				data: { deletedAt: new Date(), revision: { increment: 1 } },
			});
			if (!count) {
				throw conflictError(await currentView(product, tx));
			}
			await tx.productCode.deleteMany({
				where: { productId: product.id },
			});
			await tx.supplierProduct.deleteMany({
				where: { productId: product.id },
			});
			await recordProduct(tx, by, product, { action: 'delete' });
			// Nothing keeps ordering it; lines a person wrote stay. So do the
			// settings: who saw the product through one must learn it is gone.
			const ofProduct = { productId: product.id };
			await tx.shoppingSnooze.deleteMany({ where: ofProduct });
			await dropAutomatic(tx, ofProduct);
		},
		{ isolationLevel: 'ReadCommitted' }
	);
	return true;
}

/// A unit in an event: "Karton = 12 Stück".
const unitText = (
	{ name, factor }: { name: string; factor: Prisma.Decimal },
	{ baseUnit }: { baseUnit: string }
) => ({ name, amount: factor.toString(), unit: baseUnit });

export async function addCode(
	by: By,
	product: ProductWithCodes,
	code: string,
	unitId?: string | null
) {
	const clean = normalizeCode(code);
	const ownerKey = keyOf(product);
	return changeProduct(by, product, async (tx) => {
		const unit =
			unitId != null ? await unitOf(tx, product.id, unitId) : null;
		const existing = await tx.productCode.findUnique({
			where: { ownerKey_code: { ownerKey, code: clean } },
		});
		// A code of this product moves to the unit, or back to the product.
		if (existing?.productId === product.id) {
			await tx.productCode.update({
				where: { id: existing.id },
				data: { unitId: unitId ?? null },
			});
			if (existing.unitId === (unitId ?? null)) return null;
			const old = existing.unitId
				? await unitOf(tx, product.id, existing.unitId)
				: null;
			return {
				before: { codeUnit: { code: clean, unit: old?.name ?? null } },
				after: { codeUnit: { code: clean, unit: unit?.name ?? null } },
			};
		} else {
			await tx.productCode.create({
				data: {
					productId: product.id,
					unitId,
					code: clean,
					ownerKey,
				},
			});
			return { after: { code: clean } };
		}
	});
}

export const MAX_UNITS = 20;

/// Runs `work` under the catalog lock, bumps the product's revision (so sync
/// sees the change), records what `work` says it changed (null: nothing) and
/// returns the product.
export async function changeProduct(
	by: By,
	product: ProductWithCodes,
	work: (tx: Prisma.TransactionClient) => Promise<{
		before?: Record<string, unknown>;
		after?: Record<string, unknown>;
	} | null>
) {
	return codesUnique(
		prisma.$transaction(
			async (tx) => {
				await lockCatalog(tx, keyOf(product));
				const { count } = await tx.product.updateMany({
					where: { id: product.id, deletedAt: null },
					data: { revision: { increment: 1 } },
				});
				if (!count) invalid('Product is gone');
				const change = await work(tx);
				const now = await tx.product.findUniqueOrThrow({
					where: { id: product.id },
					include: withCodes,
				});
				if (change) {
					await recordProduct(tx, by, now, {
						action: 'update',
						...change,
					});
				}
				return now;
			},
			{ isolationLevel: 'ReadCommitted' }
		)
	);
}

/// The unit of the product, else VALIDATION.
export async function unitOf(
	db: Prisma.TransactionClient,
	productId: string,
	unitId: string
) {
	const unit = await db.productUnit.findFirst({
		where: { id: unitId, productId },
	});
	return unit ?? invalid('Invalid unit');
}

/// `quantity` of a unit in base units, rounded half up; VALIDATION when
/// nothing is left of it or it does not fit the column.
export function toBase(
	quantity: Prisma.Decimal,
	factor: Prisma.Decimal | string
) {
	const base = quantity
		.times(factor)
		.toDecimalPlaces(3, Prisma.Decimal.ROUND_HALF_UP);
	if ((base.isZero() && !quantity.isZero()) || base.gte('1e15')) {
		invalid('Invalid quantity');
	}
	return base;
}

/// The reorder settings (of any space) in this unit.
const reordersIn = (tx: Prisma.TransactionClient, unitId: string) =>
	tx.productSpaceSetting.findMany({ where: { reorderUnitId: unitId } });

/// The unit's validated columns.
async function unitColumns(
	tx: Prisma.TransactionClient,
	productId: string,
	input: { name?: string | null; factor?: string | null },
	unitId?: string
) {
	const name =
		input.name == null ? undefined : text(input.name, 'unit name', 32);
	const factor =
		input.factor == null ? undefined : new Prisma.Decimal(input.factor);
	if (factor && !factor.gt(0)) invalid('Invalid factor');
	if (name) {
		const { baseUnit } = await tx.product.findUniqueOrThrow({
			where: { id: productId },
		});
		// The column collation finds the other case (and accent) spellings.
		const taken = await tx.productUnit.findFirst({
			where: { productId, name, NOT: { id: unitId ?? '' } },
		});
		if (sameName(name, baseUnit) || taken)
			invalid('Unit name already used');
	}
	return { name, factor };
}

export async function addUnit(
	by: By,
	product: ProductWithCodes,
	input: { name: string; factor: string; code?: string | null }
) {
	const code = input.code?.trim() ? normalizeCode(input.code) : null;
	return changeProduct(by, product, async (tx) => {
		const { name, factor } = await unitColumns(tx, product.id, input);
		const count = await tx.productUnit.count({
			where: { productId: product.id },
		});
		if (count >= MAX_UNITS) invalid('Too many units');
		await tx.productUnit.create({
			data: {
				productId: product.id,
				name: name!,
				factor: factor!,
				...(code && {
					codes: {
						create: {
							code,
							ownerKey: keyOf(product),
							productId: product.id,
						},
					},
				}),
			},
		});
		const unit = unitText({ name: name!, factor: factor! }, product);
		return { after: { unit, ...(code && { code }) } };
	});
}

export function updateUnit(
	by: By,
	product: ProductWithCodes,
	unitId: string,
	input: { name?: string | null; factor?: string | null }
) {
	return changeProduct(by, product, async (tx) => {
		const old = await unitOf(tx, product.id, unitId);
		const data = await unitColumns(tx, product.id, input, unitId);
		await tx.productUnit.update({ where: { id: unitId }, data });
		const diff = changed(
			{ unit: unitText(old, product) },
			{
				unit: unitText(
					{
						name: data.name ?? old.name,
						factor: data.factor ?? old.factor,
					},
					product
				),
			}
		);
		if (!data.factor) return diff;
		// The suggested amounts follow; creating nothing, the catalog lock is
		// enough.
		for (const { spaceId, reorderQuantity } of await reordersIn(
			tx,
			unitId
		)) {
			if (reorderQuantity) toBase(reorderQuantity, data.factor);
			await syncMinStock(tx, null, spaceId, [product.id]);
		}
		return diff;
	});
}

/// Removing a unit the product does not have changes nothing; its codes go
/// with it, reorder amounts in it become base units.
export async function removeUnit(
	by: By,
	product: ProductWithCodes,
	unitId: string
) {
	const where = { id: unitId, productId: product.id };
	if (!(await prisma.productUnit.count({ where }))) return product;
	return changeProduct(by, product, async (tx) => {
		const unit = await tx.productUnit.findFirst({ where });
		if (!unit) return null;
		for (const { spaceId, reorderQuantity } of await reordersIn(
			tx,
			unitId
		)) {
			await tx.productSpaceSetting.updateMany({
				where: { spaceId, productId: product.id },
				data: {
					reorderQuantity:
						reorderQuantity && toBase(reorderQuantity, unit.factor),
					reorderUnitId: null,
					revision: { increment: 1 },
				},
			});
			await syncMinStock(tx, null, spaceId, [product.id]);
		}
		// The codes of the unit go with it.
		const codes = await tx.productCode.findMany({
			where: { unitId },
			orderBy: { code: 'asc' },
		});
		await tx.productUnit.deleteMany({ where });
		return {
			before: {
				unit: unitText(unit, product),
				...(codes.length && { code: codes.map((c) => c.code) }),
			},
		};
	});
}

/// Sets the image (a file of this catalog, checked by the policy).
export async function setImage(
	by: By,
	product: ProductWithCodes,
	fileId: string
) {
	await changeProduct(by, product, async (tx) => {
		const { imageFileId } = await tx.product.findUniqueOrThrow({
			where: { id: product.id },
		});
		await tx.product.updateMany({
			where: { id: product.id },
			data: { imageFileId: fileId },
		});
		return imageChange(imageFileId, fileId);
	});
	return findProduct({ id: product.id }).then(
		(p) => p ?? invalid('Product is gone')
	);
}

/// Removing a code the product does not have changes nothing.
export async function removeCode(
	by: By,
	product: ProductWithCodes,
	code: string
) {
	const where = { productId: product.id, code: normalizeCode(code) };
	if (!(await prisma.productCode.count({ where }))) return product;
	return changeProduct(by, product, async (tx) => {
		const { count } = await tx.productCode.deleteMany({ where });
		return count ? { before: { code: where.code } } : null;
	});
}

/// Of a picture an event only says whether there was and is one.
export const imageChange = (before: string | null, after: string | null) =>
	before === after
		? null
		: { before: { image: !!before }, after: { image: !!after } };

/// The live product of the catalog with this name (case-insensitive, accents
/// count), else a new one. Bookings use it for free-text articles, inside a
/// transaction that holds `lockCatalog`, so parallel bookings create it once.
export async function findOrCreateByName(
	by: By,
	ownerKey: OwnerKey,
	name: string,
	db: Prisma.TransactionClient,
	baseUnit?: string | null
) {
	const clean = text(name, 'name', 255);
	// The column collation ignores case and accents; JS decides on accents.
	const candidates = await db.product.findMany({
		where: { ...ownerWhere(ownerKey), deletedAt: null, name: clean },
		include: withCodes,
		orderBy: { createdAt: 'asc' },
	});
	const lower = clean.toLowerCase();
	const found = candidates.find((p) => p.name.toLowerCase() === lower);
	if (found) return found;
	await assertWithinLimit(db, ownerKey, { key: 'products' });
	return addProduct(by, ownerKey, { name: clean, baseUnit }, db);
}

/// Locks the catalog owner's row until the transaction ends: product creation
/// by bookings is serialised per catalog. A unique index on the name would not
/// do: the collation ignores accents (Äpfel/Apfel are two products) and
/// managers may create two products of the same name.
export async function lockCatalog(
	tx: Prisma.TransactionClient,
	ownerKey: OwnerKey
) {
	const { ownerUserId, organizationId } = ownerWhere(ownerKey);
	await (organizationId
		? tx.$queryRaw`SELECT id FROM \`Organization\` WHERE id = ${organizationId} FOR UPDATE`
		: tx.$queryRaw`SELECT id FROM \`User\` WHERE id = ${ownerUserId} FOR UPDATE`);
}
