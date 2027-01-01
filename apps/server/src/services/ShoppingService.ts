import prisma from '../database.js';
import { Prisma } from '../generated/prisma/client.js';
import { conflictError } from '../graphql/errors.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';
import {
	isLow,
	OPEN,
	syncMinStock,
	underBookingLocks,
} from './MinStockService.js';
import { idOrMerged, ownerOfSpace, ownerWhere } from './ProductService.js';
import { tellOthers } from './PushService.js';
import { book } from './StockService.js';

/// The units of a shopping line: the list the app offers for products. Keep in
/// step with `UNITS` in apps/mobile/src/lib/products.ts (a test pins it).
export const KNOWN_UNITS = ['Stück', 'Packung', 'kg', 'g', 'l', 'ml', 'm'];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function invalid(message: string, reason?: string): never {
	throw Object.assign(new HttpError(400, ErrorCodes.VALIDATION, reason), {
		message,
	});
}

type Booker = { user: { id: string } | null };

export type AddInput = {
	id: string;
	spaceId: string;
	productId?: string | null;
	name?: string | null;
	quantity?: string | null;
	note?: string | null;
	unit?: string | null;
	/// Not in the API: the chat client that adds it for the person.
	clientName?: string;
	/// Not in the API: a known id is refused, not answered with its entry.
	onlyNew?: boolean;
};

const find = (id: string) => prisma.shoppingItem.findUnique({ where: { id } });

/// The item, for the policy to read its space from.
export const findItem = find;

const gone = () => invalid('Shopping item is gone');

function quantityOf(value: string | null | undefined) {
	if (value == null) return null;
	const q = new Prisma.Decimal(value);
	return q.gt(0) ? q : invalid('Invalid quantity');
}

function noteOf(value: string | null | undefined) {
	const note = value?.trim() || null;
	if (note && note.length > 1000) invalid('Invalid note');
	return note;
}

function unitOf(value: string | null | undefined) {
	const unit = value?.trim() || null;
	if (unit && !KNOWN_UNITS.includes(unit)) invalid('Invalid unit');
	return unit;
}

function nameOf(value: string) {
	const name = value.trim();
	return name && name.length <= 255 ? name : invalid('Invalid name');
}

/// A live product of the space owner's catalog (not only of what the caller
/// sees; the policy checks that), else VALIDATION. A merged one gives the
/// product that was kept.
export async function assertCatalogProduct(
	spaceId: string,
	id: string,
	db: Prisma.TransactionClient = prisma
) {
	const product = await db.product.findFirst({
		where: {
			...idOrMerged(id),
			...ownerWhere(await ownerOfSpace(spaceId, db)),
			deletedAt: null,
		},
	});
	return product ?? invalid('Invalid product');
}

export function list(spaceId: string, includeChecked: boolean) {
	return prisma.shoppingItem.findMany({
		where: {
			spaceId,
			removedAt: null,
			...(!includeChecked && { checkedAt: null }),
		},
		orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
	});
}

/// Idempotent on the id; a name alone does not create a product.
export async function add(ctx: Booker, input: AddInput) {
	const userId = ctx.user?.id ?? invalid('No user');
	if (!UUID.test(input.id)) invalid('Invalid id');
	const product = input.productId
		? await assertCatalogProduct(input.spaceId, input.productId)
		: null;
	const name = input.name?.trim() ? nameOf(input.name) : product?.name;
	if (!name) invalid('Invalid name');
	const unit = unitOf(input.unit);
	if (unit && product) invalid('A product line has no unit');
	const create = (db: Prisma.TransactionClient, productId: string | null) =>
		db.shoppingItem.create({
			data: {
				id: input.id,
				spaceId: input.spaceId,
				productId,
				name,
				quantity: quantityOf(input.quantity),
				note: noteOf(input.note),
				unit,
				createdById: userId,
				clientName: input.clientName,
			},
		});
	try {
		const added = !product
			? await create(prisma, null)
			: await underBookingLocks(input.spaceId, async (tx) => {
					// It may have been merged since.
					const { id } = await assertCatalogProduct(
						input.spaceId,
						product.id,
						tx
					);
					const item = await create(tx, id);
					// An automatic line of the product gives way to it.
					await syncMinStock(tx, null, input.spaceId, [id]);
					return item;
				});
		tellOthers('shopping', input.spaceId, userId);
		return added;
	} catch (error) {
		if (
			error instanceof Prisma.PrismaClientKnownRequestError &&
			error.code === 'P2002'
		) {
			const existing = await find(input.id);
			if (existing?.spaceId === input.spaceId && !input.onlyNew)
				return existing;
			invalid('Id already used');
		}
		throw error;
	}
}

export async function update(
	item: { id: string; productId: string | null },
	input: {
		name?: string | null;
		quantity?: string | null;
		note?: string | null;
		unit?: string | null;
		revision: number;
	}
) {
	const data: Prisma.ShoppingItemUpdateManyMutationInput = {
		revision: { increment: 1 },
		// What a person wrote no longer follows the stock.
		source: 'manual',
	};
	if (input.name != null) data.name = nameOf(input.name);
	if (input.quantity !== undefined)
		data.quantity = quantityOf(input.quantity);
	if (input.note !== undefined) data.note = noteOf(input.note);
	if (input.unit !== undefined) {
		data.unit = unitOf(input.unit);
		if (data.unit && item.productId) invalid('A product line has no unit');
	}
	const { count } = await prisma.shoppingItem.updateMany({
		where: { id: item.id, revision: input.revision, removedAt: null },
		data,
	});
	const current = await find(item.id);
	if (!current || current.removedAt) gone();
	if (!count) throw conflictError(current);
	return current;
}

type Item = NonNullable<Awaited<ReturnType<typeof find>>>;

/// The line's product under the booking locks: a merge may have changed it
/// since the item was read.
async function productNow(tx: Prisma.TransactionClient, item: Item) {
	const now = await tx.shoppingItem.findUnique({ where: { id: item.id } });
	return (now ?? item).productId!;
}

/// A person decided about the product's line without a receipt: below the
/// minimum no automatic one comes until the stock has reached it once.
async function snooze(
	tx: Prisma.TransactionClient,
	key: { spaceId: string; productId: string }
) {
	if (!(await isLow(tx, key))) return;
	await tx.shoppingSnooze.createMany({ data: [key], skipDuplicates: true });
}

/// `orderedBy`: the person placed an order for it, which decides nothing about
/// what the order leaves missing.
export async function remove(item: Item, orderedBy?: string) {
	const { id, spaceId } = item;
	if (item.productId) {
		await underBookingLocks(spaceId, async (tx) => {
			const productId = await productNow(tx, item);
			const { count } = await tx.shoppingItem.deleteMany({
				where: { id, ...OPEN },
			});
			if (!count) return;
			if (orderedBy)
				await syncMinStock(tx, orderedBy, spaceId, [productId]);
			else await snooze(tx, { spaceId, productId });
		});
	}
	await prisma.shoppingItem.deleteMany({ where: { id, removedAt: null } });
	return true;
}

export async function uncheck(ctx: Booker, item: Item) {
	const userId = ctx.user?.id ?? invalid('No user');
	const { id, spaceId, source } = item;
	const where = { id, checkedAt: { not: null } };
	const data = {
		checkedAt: null,
		checkedById: null,
		revision: { increment: 1 },
	};
	if (!item.productId) {
		await prisma.shoppingItem.updateMany({ where, data });
	} else {
		await underBookingLocks(spaceId, async (tx) => {
			const productId = await productNow(tx, item);
			const key = { spaceId, productId };
			// Back on the list by hand: an automatic line stays there as a
			// manual one when another line asks for the product, or the stock
			// no longer does.
			const other = await tx.shoppingItem.count({
				where: { ...key, ...OPEN, source: { not: 'minStock' } },
			});
			const keep =
				!other && (source !== 'minStock' || (await isLow(tx, key)));
			const { count } = await tx.shoppingItem.updateMany({
				where,
				data: keep ? data : { ...data, source: 'manual' },
			});
			if (!count) return;
			await tx.shoppingSnooze.deleteMany({ where: key });
			await syncMinStock(tx, userId, spaceId, [productId]);
		});
	}
	return (await find(id)) ?? gone();
}

/// Deletes automatic lines that went more than 90 days ago.
export async function purgeRemoved(now: Date) {
	await prisma.shoppingItem.deleteMany({
		where: { removedAt: { lt: new Date(now.getTime() - 90 * 86_400_000) } },
	});
}

export async function clearChecked(spaceId: string) {
	const { count } = await prisma.shoppingItem.deleteMany({
		where: { spaceId, checkedAt: { not: null } },
	});
	return count;
}

/// Checks the item off. With `receive` the receipt is booked through
/// `StockService` and the item is marked in the same transaction, under the
/// booking's locks; a replay of the same movement returns the stored result.
/// An automatic line may have gone while the phone was offline: the receipt is
/// booked all the same, without one the line is answered as checked.
export async function check(
	ctx: Booker,
	item: Item,
	receive?: {
		movementId: string;
		locationId: string;
		quantity: string;
		unitId?: string | null;
		unitFactor?: string | null;
		expiresOn?: Date | null;
		lotCode?: string | null;
		lotCodes?: string[] | null;
		supplierId?: string | null;
		occurredAt?: Date | null;
		sentAt?: Date | null;
	} | null
) {
	const userId = ctx.user?.id ?? invalid('No user');
	const mark = (db: Prisma.TransactionClient, removedAt?: null) =>
		db.shoppingItem.updateMany({
			where: { id: item.id, checkedAt: null, removedAt },
			data: {
				removedAt: null,
				checkedAt: new Date(),
				checkedById: userId,
				revision: { increment: 1 },
			},
		});
	const { spaceId } = item;
	let checked = 0;
	if (!receive) {
		if (item.productId) {
			await underBookingLocks(spaceId, async (tx) => {
				const productId = await productNow(tx, item);
				checked = (await mark(tx, null)).count;
				if (checked) await snooze(tx, { spaceId, productId });
			});
		} else {
			checked = (await mark(prisma)).count;
		}
		if (checked) tellOthers('shopping', spaceId, userId);
		const current = (await find(item.id)) ?? gone();
		return current.removedAt
			? { ...current, checkedAt: current.removedAt, checkedById: userId }
			: current;
	}
	const { stockItems, keptSuppliers } = await book(
		ctx,
		{
			movementId: receive.movementId,
			spaceId: item.spaceId,
			type: 'receive',
			productId: item.productId,
			productName: item.productId ? null : item.name,
			productUnit: item.productId ? null : item.unit,
			locationId: receive.locationId,
			quantity: receive.quantity,
			unitId: receive.unitId,
			unitFactor: receive.unitFactor,
			expiresOn: receive.expiresOn,
			lotCode: receive.lotCode,
			lotCodes: receive.lotCodes,
			supplierId: receive.supplierId,
			occurredAt: receive.occurredAt,
			sentAt: receive.sentAt,
		},
		{
			id: item.id,
			onBooked: async (tx) => {
				checked = (await mark(tx)).count;
				if (!checked) {
					invalid(
						(await tx.shoppingItem.findUnique({
							where: { id: item.id },
						}))
							? 'Shopping item is already checked'
							: 'Shopping item is gone'
					);
				}
			},
		}
	);
	// None for a repeated request.
	if (checked) tellOthers('shopping', spaceId, userId);
	return {
		...((await find(item.id)) ?? gone()),
		bookedStockItems: stockItems,
		keptSuppliers,
	};
}
