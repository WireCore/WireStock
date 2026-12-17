import prisma from '../database.js';
import { Prisma } from '../generated/prisma/client.js';
import { conflictError } from '../graphql/errors.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';
import { ownerOfSpace, ownerWhere } from './ProductService.js';
import { book } from './StockService.js';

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

function nameOf(value: string) {
	const name = value.trim();
	return name && name.length <= 255 ? name : invalid('Invalid name');
}

/// A live product of the space owner's catalog (not only of what the caller
/// sees; the policy checks that), else VALIDATION.
export async function assertCatalogProduct(spaceId: string, id: string) {
	const product = await prisma.product.findFirst({
		where: {
			id,
			...ownerWhere(await ownerOfSpace(spaceId)),
			deletedAt: null,
		},
	});
	return product ?? invalid('Invalid product');
}

export function list(spaceId: string, includeChecked: boolean) {
	return prisma.shoppingItem.findMany({
		where: { spaceId, ...(!includeChecked && { checkedAt: null }) },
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
	try {
		return await prisma.shoppingItem.create({
			data: {
				id: input.id,
				spaceId: input.spaceId,
				productId: product?.id ?? null,
				name,
				quantity: quantityOf(input.quantity),
				note: noteOf(input.note),
				createdById: userId,
			},
		});
	} catch (error) {
		if (
			error instanceof Prisma.PrismaClientKnownRequestError &&
			error.code === 'P2002'
		) {
			const existing = await find(input.id);
			if (existing?.spaceId === input.spaceId) return existing;
			invalid('Id already used');
		}
		throw error;
	}
}

export async function update(
	item: { id: string },
	input: {
		name?: string | null;
		quantity?: string | null;
		note?: string | null;
		revision: number;
	}
) {
	const data: Prisma.ShoppingItemUpdateManyMutationInput = {
		revision: { increment: 1 },
	};
	if (input.name != null) data.name = nameOf(input.name);
	if (input.quantity !== undefined)
		data.quantity = quantityOf(input.quantity);
	if (input.note !== undefined) data.note = noteOf(input.note);
	const { count } = await prisma.shoppingItem.updateMany({
		where: { id: item.id, revision: input.revision },
		data,
	});
	const current = (await find(item.id)) ?? gone();
	if (!count) throw conflictError(current);
	return current;
}

export async function remove(item: { id: string }) {
	await prisma.shoppingItem.deleteMany({ where: { id: item.id } });
	return true;
}

export async function uncheck(item: { id: string }) {
	await prisma.shoppingItem.updateMany({
		where: { id: item.id, checkedAt: { not: null } },
		data: {
			checkedAt: null,
			checkedById: null,
			revision: { increment: 1 },
		},
	});
	return (await find(item.id)) ?? gone();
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
export async function check(
	ctx: Booker,
	item: NonNullable<Awaited<ReturnType<typeof find>>>,
	receive?: {
		movementId: string;
		locationId: string;
		quantity: string;
		expiresOn?: Date | null;
	} | null
) {
	const userId = ctx.user?.id ?? invalid('No user');
	const mark = (db: Prisma.TransactionClient | typeof prisma) =>
		db.shoppingItem.updateMany({
			where: { id: item.id, checkedAt: null },
			data: {
				checkedAt: new Date(),
				checkedById: userId,
				revision: { increment: 1 },
			},
		});
	if (!receive) {
		await mark(prisma);
		return (await find(item.id)) ?? gone();
	}
	await book(
		ctx,
		{
			movementId: receive.movementId,
			spaceId: item.spaceId,
			type: 'receive',
			productId: item.productId,
			productName: item.productId ? null : item.name,
			locationId: receive.locationId,
			quantity: receive.quantity,
			expiresOn: receive.expiresOn,
		},
		{
			id: item.id,
			onBooked: async (tx) => {
				const { count } = await mark(tx);
				if (!count) {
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
	return (await find(item.id)) ?? gone();
}
