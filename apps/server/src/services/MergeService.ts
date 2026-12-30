import prisma from '../database.js';
import { Prisma } from '../generated/prisma/client.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';
import { assertNotInCount } from './CountService.js';
import type { ExportLocale } from './ExportService.js';
import { syncMinStock, underBookingLocks } from './MinStockService.js';
import {
	findProduct,
	MAX_UNITS,
	type OwnerKey,
	ownerWhere,
	recordProduct,
	sameName,
	withCodes,
} from './ProductService.js';

type Tx = Prisma.TransactionClient;

function invalid(message: string, reason?: string): never {
	throw Object.assign(new HttpError(400, ErrorCodes.VALIDATION, reason), {
		message,
	});
}

/// `mayRead`: for which spaces a refusal may name what is in the way.
type Caller = {
	userId: string;
	spaceId: string;
	locale: ExportLocale;
	mayRead: (spaceId: string) => Promise<boolean>;
};

/// Both products of a merge: live, of this catalog, with the same base unit.
async function pairOf(
	db: Tx,
	ownerKey: OwnerKey,
	keepId: string,
	dropId: string
) {
	if (keepId === dropId) invalid('Same product', 'SAME_PRODUCT');
	const products = await db.product.findMany({
		where: {
			id: { in: [keepId, dropId] },
			...ownerWhere(ownerKey),
			deletedAt: null,
		},
		include: withCodes,
	});
	const keep = products.find((p) => p.id === keepId);
	const drop = products.find((p) => p.id === dropId);
	if (!keep || !drop) throw new HttpError(404, ErrorCodes.NOT_FOUND);
	if (!sameName(keep.baseUnit, drop.baseUnit)) {
		invalid('The products have different base units', 'BASE_UNIT');
	}
	return { keep, drop };
}

/// What a merge would bring together, over all spaces of the catalog.
export async function mergePreview(
	{ mayRead, locale }: Caller,
	ownerKey: OwnerKey,
	keepId: string,
	dropId: string
) {
	const { keep, drop } = await pairOf(prisma, ownerKey, keepId, dropId);
	await assertNotInCount(prisma, [keepId, dropId], mayRead, locale);
	const usage = async (product: typeof keep) => {
		const where = { productId: product.id };
		const { _sum } = await prisma.stockItem.aggregate({
			where,
			_sum: { quantity: true },
		});
		return {
			product,
			stock: _sum.quantity ?? new Prisma.Decimal(0),
			codes: product.codes.length,
			movements: await prisma.movement.count({ where }),
		};
	};
	const [a, b] = [await usage(keep), await usage(drop)];
	return {
		keep: a,
		drop: b,
		result: {
			product: keep,
			stock: a.stock.plus(b.stock),
			codes: a.codes + b.codes,
			movements: a.movements + b.movements,
		},
	};
}

/// The spaces that hold anything of the product.
async function spacesOf(db: Tx, ownerKey: OwnerKey, productId: string) {
	const some = { some: { productId } };
	const spaces = await db.space.findMany({
		where: {
			...ownerWhere(ownerKey),
			OR: [
				{ stockItems: some },
				{ movements: some },
				{ shoppingItems: some },
				{ productSettings: some },
				{ shoppingSnoozes: some },
			],
		},
		select: { id: true },
	});
	return spaces.map((s) => s.id);
}

/// Moves everything of `dropId` to `keepId` and deletes `dropId`, which from
/// then on stands for the kept one (`idOrMerged`). Not reversible. A retry gives
/// the kept product. Refused while one of them is being counted.
export async function mergeProducts(
	caller: Caller,
	ownerKey: OwnerKey,
	keepId: string,
	dropId: string
) {
	let ids = await spacesOf(prisma, ownerKey, dropId);
	for (;;) {
		const missed = await underBookingLocks(
			{ ids, ownerKey },
			async (tx) => {
				// Nobody starts using a product without the catalog lock. A space
				// that did before we had it is not locked: again, with that one.
				const now = await spacesOf(tx, ownerKey, dropId);
				if (now.some((id) => !ids.includes(id))) return now;
				await merge(tx, ownerKey, keepId, dropId, caller);
				for (const id of now) {
					await syncMinStock(tx, caller.userId, id, [keepId]);
				}
				return null;
			}
		);
		if (!missed) break;
		ids = [...ids, ...missed];
	}
	return (
		(await findProduct({ id: keepId })) ??
		invalid('Product is gone', 'PRODUCT_GONE')
	);
}

async function merge(
	tx: Tx,
	ownerKey: OwnerKey,
	keepId: string,
	dropId: string,
	{ mayRead, locale, userId, spaceId }: Caller
) {
	const done = await tx.product.count({
		where: { id: dropId, mergedIntoId: keepId, ...ownerWhere(ownerKey) },
	});
	if (done) return;
	// Locks both rows first: edits that do without the catalog lock wait.
	await tx.product.updateMany({
		where: { id: { in: [keepId, dropId] }, ...ownerWhere(ownerKey) },
		data: { revision: { increment: 1 } },
	});
	const { keep, drop } = await pairOf(tx, ownerKey, keepId, dropId);
	await assertNotInCount(tx, [keepId, dropId], mayRead, locale);
	const ofDrop = { productId: dropId };
	const toKeep = { productId: keepId };
	await moveUnits(tx, keep, dropId);
	await tx.productCode.updateMany({ where: ofDrop, data: toKeep });

	// The kept product's settings win per space.
	const settings = await tx.productSpaceSetting.findMany({ where: toKeep });
	await tx.productSpaceSetting.deleteMany({
		where: { ...ofDrop, spaceId: { in: settings.map((s) => s.spaceId) } },
	});
	await tx.productSpaceSetting.updateMany({
		where: ofDrop,
		data: { ...toKeep, revision: { increment: 1 } },
	});
	const snoozes = await tx.shoppingSnooze.findMany({ where: ofDrop });
	await tx.shoppingSnooze.createMany({
		data: snoozes.map(({ spaceId }) => ({ spaceId, ...toKeep })),
		skipDuplicates: true,
	});
	await tx.shoppingSnooze.deleteMany({ where: ofDrop });

	await moveStockRows(tx, keepId, dropId);
	await tx.movement.updateMany({
		where: ofDrop,
		data: { ...toKeep, mergedAt: new Date() },
	});
	// Lines that carry the old product's name get the new one. Those that went
	// by themselves (`removedAt`) move too, for late check-offs.
	await tx.shoppingItem.updateMany({
		where: { ...ofDrop, name: drop.name },
		data: { name: keep.name },
	});
	await tx.shoppingItem.updateMany({
		where: ofDrop,
		data: { ...toKeep, revision: { increment: 1 } },
	});

	await tx.product.updateMany({
		where: { id: keepId },
		data: {
			imageFileId: keep.imageFileId ?? drop.imageFileId,
			openedLifeDays: keep.openedLifeDays ?? drop.openedLifeDays,
		},
	});
	await tx.product.updateMany({
		where: { OR: [{ id: dropId }, { mergedIntoId: dropId }] },
		data: { mergedIntoId: keepId },
	});
	await tx.product.updateMany({
		where: { id: dropId },
		data: { deletedAt: new Date() },
	});
	await recordProduct(tx, { userId, spaceId }, keep, {
		action: 'merge',
		after: { merged: drop.name },
	});
}

/// A unit the kept product has too (name and factor) hands over its codes and
/// reorder amounts and stays behind, so late bookings still find it. The others
/// move, under a free name ("Karton (2)") where the factor differs.
async function moveUnits(
	tx: Tx,
	keep: { id: string; baseUnit: string },
	dropId: string
) {
	const named = (name: string) =>
		tx.productUnit.findFirst({ where: { productId: keep.id, name } });
	let count = await tx.productUnit.count({ where: { productId: keep.id } });
	for (const unit of await tx.productUnit.findMany({
		where: { productId: dropId },
	})) {
		const same = await named(unit.name);
		if (same?.factor.eq(unit.factor)) {
			await tx.productCode.updateMany({
				where: { unitId: unit.id },
				data: { unitId: same.id },
			});
			await tx.productSpaceSetting.updateMany({
				where: { reorderUnitId: unit.id },
				data: { reorderUnitId: same.id },
			});
			continue;
		}
		if (++count > MAX_UNITS) invalid('Too many units', 'TOO_MANY_UNITS');
		let { name } = unit;
		for (
			let n = 2;
			sameName(name, keep.baseUnit) || (await named(name));
			n++
		) {
			const suffix = ` (${n})`;
			name = unit.name.slice(0, 32 - suffix.length) + suffix;
		}
		await tx.productUnit.updateMany({
			where: { id: unit.id },
			data: { productId: keep.id, name },
		});
	}
}

/// Rows the kept product has too (location, best-before date, opening day) are
/// added up there; the emptied row stays behind, so sync tells phones and late
/// bookings still find it. The others move as they are.
async function moveStockRows(tx: Tx, keepId: string, dropId: string) {
	const keyOf = (r: {
		locationId: string;
		expiresOn: Date | null;
		openedOn: Date | null;
	}) => [r.locationId, r.expiresOn?.getTime(), r.openedOn?.getTime()].join();
	const kept = new Map(
		(await tx.stockItem.findMany({ where: { productId: keepId } })).map(
			(r) => [keyOf(r), r]
		)
	);
	const moving: string[] = [];
	for (const row of await tx.stockItem.findMany({
		where: { productId: dropId },
	})) {
		const target = kept.get(keyOf(row));
		if (!target) {
			moving.push(row.id);
			continue;
		}
		await tx.stockItem.updateMany({
			where: { id: target.id },
			data: {
				quantity: { increment: row.quantity },
				needsReview: target.needsReview || row.needsReview,
			},
		});
		await tx.stockItem.updateMany({
			where: { id: row.id },
			data: {
				quantity: 0,
				needsReview: false,
				joinedQuantity: row.quantity,
			},
		});
	}
	await tx.stockItem.updateMany({
		where: { id: { in: moving } },
		data: { productId: keepId },
	});
}
