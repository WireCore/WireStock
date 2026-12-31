import prisma from '../database.js';
import { Prisma, type SupplierProduct } from '../generated/prisma/client.js';
import { conflictError } from '../graphql/errors.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';
import { isEmail } from '../utils/email.js';
import { type By, changed, record } from './AuditService.js';
import { assertModule } from './modules.js';
import {
	lockCatalog,
	optionalText,
	type OwnerKey,
	ownerOfSpace,
	ownerWhere,
	sameName,
	text,
	withCodes,
} from './ProductService.js';

type Tx = Prisma.TransactionClient;

function invalid(message: string, reason?: string): never {
	throw Object.assign(new HttpError(400, ErrorCodes.VALIDATION, reason), {
		message,
	});
}

/// With the number of its products among the `visible` ones: nobody learns how
/// many there are elsewhere.
const withCount = (visible: Prisma.ProductWhereInput) =>
	({
		_count: { select: { products: { where: { product: visible } } } },
	}) satisfies Prisma.SupplierInclude;

export const entryInclude = (visible: Prisma.ProductWhereInput) =>
	({
		supplier: { include: withCount(visible) },
		product: { include: withCodes },
	}) satisfies Prisma.SupplierProductInclude;

const live = (ownerKey: OwnerKey) => ({
	...ownerWhere(ownerKey),
	deletedAt: null,
});

type Page = { take: number; skip: number };
/// One more than asked for tells whether there are more.
function pageOf({ take, skip }: Page) {
	if (!Number.isInteger(take) || take < 1 || take > 200)
		invalid('Invalid take');
	if (!Number.isInteger(skip) || skip < 0) invalid('Invalid skip');
	return { take: take + 1, skip };
}

export async function listSuppliers(
	ownerKey: OwnerKey,
	visible: Prisma.ProductWhereInput,
	{ search, ...page }: Page & { search?: string | null }
) {
	const s = search?.normalize('NFC').trim();
	const rows = await prisma.supplier.findMany({
		where: { ...live(ownerKey), ...(s && { name: { contains: s } }) },
		include: withCount(visible),
		orderBy: [{ name: 'asc' }, { id: 'asc' }],
		...pageOf(page),
	});
	return {
		suppliers: rows.slice(0, page.take),
		hasMore: rows.length > page.take,
	};
}

/// A live supplier of the catalog.
export const findSupplier = (
	ownerKey: OwnerKey,
	id: string,
	visible: Prisma.ProductWhereInput
) =>
	prisma.supplier.findFirst({
		where: { id, ...live(ownerKey) },
		include: withCount(visible),
	});

export const hasSuppliers = async (ownerKey: OwnerKey) =>
	(await prisma.supplier.count({ where: live(ownerKey), take: 1 })) > 0;

/// The visible products of a supplier, or the suppliers of a product.
export async function listEntries(
	of: { supplierId: string } | { productId: string },
	visible: Prisma.ProductWhereInput,
	page: Page
) {
	const rows = await prisma.supplierProduct.findMany({
		where: { ...of, product: visible },
		include: entryInclude(visible),
		orderBy:
			'supplierId' in of
				? [{ product: { name: 'asc' } }, { id: 'asc' }]
				: [
						{ preferred: 'desc' },
						{ supplier: { name: 'asc' } },
						{ id: 'asc' },
					],
		...pageOf(page),
	});
	return {
		entries: rows.slice(0, page.take),
		hasMore: rows.length > page.take,
	};
}

export type SupplierInput = {
	name?: string | null;
	customerNumber?: string | null;
	email?: string | null;
	leadTimeDays?: number | null;
};

function leadTime(days: number | null) {
	if (days !== null && (days < 0 || days > 365))
		invalid('Invalid leadTimeDays');
	return days;
}

/// Validated columns for the fields present in `input`; `null` clears, the name
/// it keeps.
function columns(input: SupplierInput) {
	const { name, customerNumber, email, leadTimeDays } = input;
	const address = optionalText(email, 'email', 255);
	if (address && !isEmail(address)) invalid('Invalid email', 'EMAIL');
	return {
		// One name, however its accents are written.
		...(name != null && {
			name: text(name.normalize('NFC'), 'name', 255),
		}),
		...(customerNumber !== undefined && {
			customerNumber: optionalText(customerNumber, 'customerNumber', 255),
		}),
		...(email !== undefined && { email: address }),
		...(leadTimeDays !== undefined && {
			leadTimeDays: leadTime(leadTimeDays),
		}),
	};
}

/// Runs `work` under the catalog lock: names stay unique, a product has one
/// preferred supplier, and nothing is assigned to what is just being deleted.
export const inCatalog = <T>(
	ownerKey: OwnerKey,
	work: (tx: Tx) => Promise<T>
) =>
	prisma.$transaction(
		async (tx) => {
			await lockCatalog(tx, ownerKey);
			return work(tx);
		},
		{ isolationLevel: 'ReadCommitted' }
	);

async function assertNameFree(
	tx: Tx,
	ownerKey: OwnerKey,
	name: string,
	ownId?: string
) {
	// The column collation ignores case and accents; JS decides on accents.
	const found = await tx.supplier.findMany({
		where: { ...live(ownerKey), name },
	});
	if (found.some((s) => s.id !== ownId && sameName(s.name, name)))
		invalid('Name already used', 'SUPPLIER_TAKEN');
}

/// Managers of all spaces of the owner see it, prices included: whoever reads the
/// log passes `canSeePrices`.
const recordSupplier = (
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
		{ area: 'catalog', kind: 'supplier', id, name, ...change }
	);

export async function createSupplier(
	by: By,
	ownerKey: OwnerKey,
	input: SupplierInput & { name: string }
) {
	const data = columns(input);
	const name = data.name ?? invalid('Invalid name');
	return inCatalog(ownerKey, async (tx) => {
		await assertNameFree(tx, ownerKey, name);
		const supplier = await tx.supplier.create({
			data: { ...data, ...ownerWhere(ownerKey), name },
			include: withCount({}),
		});
		await recordSupplier(tx, by, ownerKey, supplier, { action: 'create' });
		return supplier;
	});
}

/// The live supplier with the revision the caller saw, else CONFLICT.
async function current(tx: Tx, id: string, revision: number) {
	const now = await tx.supplier.findFirst({ where: { id, deletedAt: null } });
	if (!now) invalid('Supplier is gone', 'SUPPLIER_GONE');
	if (now.revision !== revision) {
		const { name, customerNumber, email, leadTimeDays } = now;
		throw conflictError({
			id,
			name,
			customerNumber,
			email,
			leadTimeDays,
			revision: now.revision,
		});
	}
	return now;
}

export async function updateSupplier(
	by: By,
	ownerKey: OwnerKey,
	id: string,
	visible: Prisma.ProductWhereInput,
	input: SupplierInput & { revision: number }
) {
	const data = columns(input);
	return inCatalog(ownerKey, async (tx) => {
		const now = await current(tx, id, input.revision);
		if (data.name) await assertNameFree(tx, ownerKey, data.name, id);
		const supplier = await tx.supplier.update({
			where: { id },
			data: { ...data, revision: { increment: 1 } },
			include: withCount(visible),
		});
		const diff = changed(now, data);
		if (diff)
			await recordSupplier(tx, by, ownerKey, supplier, {
				action: 'update',
				...diff,
			});
		return supplier;
	});
}

/// Soft: its batches keep its name. Its products lose it.
export function deleteSupplier(
	by: By,
	ownerKey: OwnerKey,
	id: string,
	revision: number
) {
	return inCatalog(ownerKey, async (tx) => {
		const supplier = await current(tx, id, revision);
		await tx.supplier.update({
			where: { id },
			data: { deletedAt: new Date(), revision: { increment: 1 } },
		});
		await tx.supplierProduct.deleteMany({ where: { supplierId: id } });
		await recordSupplier(tx, by, ownerKey, supplier, { action: 'delete' });
		return true;
	});
}

type Pair = { supplierId: string; productId: string };

const noEntry = {
	orderNumber: null,
	price: null,
	leadTimeDays: null,
};

type Seen = {
	orderNumber: string | null;
	price: Prisma.Decimal | string | null;
	leadTimeDays: number | null;
};
const asSeen = (e: Partial<Seen>) => ({
	orderNumber: e.orderNumber ?? null,
	price: e.price == null ? null : new Prisma.Decimal(e.price).toString(),
	leadTimeDays: e.leadTimeDays ?? null,
});

/// Assigns the product, or changes the fields present in `input`. The caller may
/// see prices: only managers get here.
export async function setEntry(
	by: By,
	ownerKey: OwnerKey,
	visible: Prisma.ProductWhereInput,
	input: Pair & {
		orderNumber?: string | null;
		/// A `Price` scalar string.
		price?: string | null;
		leadTimeDays?: number | null;
		/// The entry as the caller saw it: what changed since is not overwritten.
		seen?: Partial<Seen> | null;
	}
) {
	const { supplierId, productId, orderNumber, price, leadTimeDays } = input;
	const data = {
		...(orderNumber !== undefined && {
			orderNumber: optionalText(orderNumber, 'orderNumber', 255),
		}),
		...(price !== undefined && {
			price: price === null ? null : new Prisma.Decimal(price),
		}),
		...(leadTimeDays !== undefined && {
			leadTimeDays: leadTime(leadTimeDays),
		}),
	};
	return inCatalog(ownerKey, async (tx) => {
		const [supplier, product] = [
			await tx.supplier.findFirst({
				where: { id: supplierId, deletedAt: null },
			}),
			await tx.product.findFirst({
				where: { id: productId, deletedAt: null },
			}),
		];
		if (!supplier) invalid('Supplier is gone', 'SUPPLIER_GONE');
		if (!product) invalid('Product is gone', 'PRODUCT_GONE');
		const pair = { supplierId_productId: { supplierId, productId } };
		const before = await tx.supplierProduct.findUnique({ where: pair });
		if (input.seen) {
			const now = asSeen(before ?? noEntry);
			const theirs = changed(asSeen(input.seen), now)?.after ?? {};
			const ours = changed(now, asSeen({ ...now, ...data }))?.after ?? {};
			if (!before || Object.keys(ours).some((field) => field in theirs))
				throw conflictError(before && now);
		}
		const first =
			!before &&
			!(await tx.supplierProduct.count({
				where: { productId, preferred: true },
			}));
		const entry = await tx.supplierProduct.upsert({
			where: pair,
			create: { supplierId, productId, ...data, preferred: first },
			update: data,
			include: entryInclude(visible),
		});
		/// As the log words them: the price with its unit, and the lead time under
		/// another name than that of the supplier.
		const told = (e: typeof noEntry | SupplierProduct) => ({
			orderNumber: e.orderNumber,
			price: e.price && {
				price: e.price.toString(),
				unit: product.baseUnit,
			},
			entryLeadTimeDays: e.leadTimeDays,
		});
		const diff = changed(told(before ?? noEntry), told(entry));
		const named = { product: product.name };
		if (!before)
			await recordSupplier(tx, by, ownerKey, supplier, {
				action: 'assign',
				after: { ...named, ...diff?.after },
			});
		else if (diff)
			await recordSupplier(tx, by, ownerKey, supplier, {
				action: 'entry',
				before: diff.before,
				after: { ...named, ...diff.after },
			});
		return entry;
	});
}

/// False when the product was not assigned.
export function removeEntry(by: By, ownerKey: OwnerKey, pair: Pair) {
	return inCatalog(ownerKey, async (tx) => {
		const entry = await tx.supplierProduct.findUnique({
			where: { supplierId_productId: pair },
			include: { supplier: true, product: true },
		});
		if (!entry) return false;
		await tx.supplierProduct.delete({ where: { id: entry.id } });
		await recordSupplier(tx, by, ownerKey, entry.supplier, {
			action: 'unassign',
			before: { product: entry.product.name },
		});
		return true;
	});
}

/// Makes the supplier the only preferred one of the product.
export function prefer(
	by: By,
	ownerKey: OwnerKey,
	visible: Prisma.ProductWhereInput,
	pair: Pair
) {
	return inCatalog(ownerKey, async (tx) => {
		const entry = await tx.supplierProduct.findUnique({
			where: { supplierId_productId: pair },
			include: entryInclude(visible),
		});
		if (!entry) throw new HttpError(404, ErrorCodes.NOT_FOUND);
		if (entry.preferred) return entry;
		await tx.supplierProduct.updateMany({
			where: { productId: pair.productId, preferred: true },
			data: { preferred: false },
		});
		await tx.supplierProduct.update({
			where: { id: entry.id },
			data: { preferred: true },
		});
		await recordSupplier(tx, by, ownerKey, entry.supplier, {
			action: 'prefer',
			after: { product: entry.product.name },
		});
		return { ...entry, preferred: true };
	});
}

/// The supplier is a live one of the space's catalog, else SUPPLIER_GONE.
export async function assertLive(tx: Tx, spaceId: string, id: string) {
	const found = await tx.supplier.count({
		where: { id, ...live(await ownerOfSpace(spaceId, tx)) },
	});
	if (!found) invalid('Supplier is gone', 'SUPPLIER_GONE');
}

/// Says who the received lots came from, in the booking that holds the catalog
/// lock. A lot that has a supplier keeps it: `keptSuppliers` tells.
export async function nameSupplier(
	tx: Tx,
	spaceId: string,
	lots: { id: string; supplierId: string | null }[],
	supplierId: string
) {
	if (lots.every((l) => l.supplierId === supplierId)) return;
	await assertModule(tx, spaceId, 'orders');
	await assertLive(tx, spaceId, supplierId);
	await tx.lot.updateMany({
		where: { id: { in: lots.map((l) => l.id) }, supplierId: null },
		data: { supplierId },
	});
}
