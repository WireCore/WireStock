import prisma from '../database.js';
import { Prisma } from '../generated/prisma/client.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';
import { changed } from './AuditService.js';
import { mergeAverages } from './AveragePrice.js';
import { assertNotInCount } from './CountService.js';
import {
	appliesTo,
	liveFields,
	toldValues,
	valuesOf,
} from './customFieldValues.js';
import type { ExportLocale } from './ExportService.js';
import { moveOrderLines, ordersWithBoth } from './OrderService.js';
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

function invalid(
	message: string,
	reason?: string,
	extra?: Record<string, unknown>
): never {
	throw Object.assign(
		new HttpError(400, ErrorCodes.VALIDATION, reason, extra),
		{ message }
	);
}

/// `mayRead`: for which spaces a refusal may name what is in the way.
type Caller = {
	userId: string;
	spaceId: string;
	locale: ExportLocale;
	mayRead: (spaceId: string) => Promise<boolean>;
};

/// Both products of a merge: live, of this catalog, with the same base unit and
/// tracking.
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
	if (keep.tracking !== drop.tracking) {
		invalid('The products are tracked differently', 'TRACKING');
	}
	return { keep, drop };
}

/// The batches both products have, as the database compares codes. Two devices
/// with the same serial number cannot become one: refused with the numbers.
async function sharedLots(db: Tx, keepId: string, dropId: string) {
	const pairs = await db.$queryRaw<
		{
			fromId: string;
			toId: string;
			code: string;
			serial: unknown;
			/// The names, only where both have one and they differ.
			keep: string | null;
			drop: string | null;
		}[]
	>`
		SELECT d.id AS fromId, k.id AS toId, k.code AS code,
			(d.kind = 'serial' OR k.kind = 'serial') AS serial,
			ks.name AS \`keep\`, ds.name AS \`drop\`
		FROM Lot d JOIN Lot k ON k.productId = ${keepId} AND k.code = d.code
		LEFT JOIN Supplier ds ON ds.id = d.supplierId AND k.supplierId <> ds.id
		LEFT JOIN Supplier ks ON ks.id = k.supplierId AND d.supplierId <> ks.id
		WHERE d.productId = ${dropId} ORDER BY k.code`;
	const codes = pairs.filter((p) => Number(p.serial)).map((p) => p.code);
	if (codes.length) {
		invalid('Both products have these serial numbers', 'SERIALS_COLLIDE', {
			codes,
		});
	}
	return pairs;
}

/// What a merge would bring together, over all spaces of the catalog.
export async function mergePreview(
	{ mayRead, locale }: Caller,
	ownerKey: OwnerKey,
	keepId: string,
	dropId: string
) {
	const { keep, drop } = await pairOf(prisma, ownerKey, keepId, dropId);
	const lots = await sharedLots(prisma, keepId, dropId);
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
	const shared = await prisma.supplier.findMany({
		where: {
			AND: [keepId, dropId].map((productId) => ({
				products: { some: { productId } },
			})),
		},
		select: { name: true },
		orderBy: { name: 'asc' },
	});
	const both = await ordersWithBoth(prisma, keepId, dropId);
	const [kept, dropped] = [valuesOf(keep), valuesOf(drop)];
	// A value that was hidden at both says nothing here.
	const fields = (await liveFields(prisma, ownerWhere(ownerKey))).flatMap(
		(f) => {
			const value = dropped.get(f.id);
			const hidden = !appliesTo(f, keep.category);
			return value !== undefined &&
				(!hidden || appliesTo(f, drop.category))
				? [{ fieldId: f.id, keep: kept.get(f.id), drop: value, hidden }]
				: [];
		}
	);
	return {
		customFieldsFilled: fields
			.filter((f) => f.keep === undefined)
			.map(({ fieldId, drop, hidden }) => ({
				fieldId,
				value: drop,
				hidden,
			})),
		customFieldsKept: fields.filter(
			(f) => f.keep !== undefined && (f.hidden || f.keep !== f.drop)
		),
		sharedDrafts: both.filter((o) => o.status === 'draft').length,
		sharedOrders: both.filter(
			(o) => o.status === 'ordered' || o.status === 'partial'
		).length,
		sharedSuppliers: shared.map((s) => s.name),
		batchSuppliers: lots.flatMap(({ code, keep, drop }) =>
			keep && drop ? { code, keep, drop } : []
		),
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
				{ orders: { some: { lines: some } } },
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
	await mergeAverages(tx, userId, keepId, dropId);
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

	await moveSuppliers(tx, keepId, dropId);
	await moveOrderLines(tx, keepId, dropId);
	await moveLots(tx, keepId, dropId);
	await moveStockRows(tx, keepId, dropId);
	await tx.movement.updateMany({
		where: { ...ofDrop, mergedFromId: null },
		data: { mergedFromId: dropId },
	});
	await tx.movement.updateMany({
		where: ofDrop,
		data: { ...toKeep, mergedAt: new Date() },
	});
	await tx.keptReturn.updateMany({ where: ofDrop, data: toKeep });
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

	const fields = await liveFields(tx, ownerWhere(ownerKey));
	// Hidden ones and those of deleted fields too.
	const values = new Map([...valuesOf(drop), ...valuesOf(keep)]);
	await tx.product.updateMany({
		where: { id: keepId },
		data: {
			customFields: Object.fromEntries(values),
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
	const filled = changed(
		toldValues(fields, valuesOf(keep)),
		toldValues(fields, values)
	);
	await recordProduct(
		tx,
		{ userId, spaceId },
		keep,
		{ action: 'merge', after: { merged: drop.name } },
		...(filled ? [{ action: 'update', ...filled }] : [])
	);
}

/// Where both products have the same supplier the entry of the kept one wins, and
/// so does its preferred supplier.
async function moveSuppliers(tx: Tx, keepId: string, dropId: string) {
	const ofDrop = { productId: dropId };
	const kept = await tx.supplierProduct.findMany({
		where: { productId: keepId },
	});
	await tx.supplierProduct.deleteMany({
		where: { ...ofDrop, supplierId: { in: kept.map((e) => e.supplierId) } },
	});
	await tx.supplierProduct.updateMany({
		where: ofDrop,
		data: {
			productId: keepId,
			...(kept.some((e) => e.preferred) && { preferred: false }),
		},
	});
}

/// A unit the kept product has too (name and factor) hands over its codes and
/// reorder amounts and order lines and stays behind, so late bookings still find it. The others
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
			await tx.purchaseOrderLine.updateMany({
				where: { unitId: unit.id },
				data: { unitId: same.id },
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

/// A batch the kept product has too takes over the rows and bookings and stays
/// behind, so late bookings still find it. The kept date wins; rows with another
/// one keep theirs. The other lots move.
/// shortcut: reads the product's history once per shared batch, join the
/// updates once products share hundreds.
async function moveLots(tx: Tx, keepId: string, dropId: string) {
	const shared = await sharedLots(tx, keepId, dropId);
	for (const { fromId, toId } of shared) {
		const ofFrom = { lotId: fromId };
		const { expiresOn, supplierId } = await tx.lot.findUniqueOrThrow({
			where: { id: fromId },
		});
		await tx.lot.updateMany({
			where: { id: toId, expiresOn: null },
			data: { expiresOn },
		});
		await tx.lot.updateMany({
			where: { id: toId, supplierId: null },
			data: { supplierId },
		});
		await tx.stockItem.updateMany({
			where: ofFrom,
			data: { lotId: toId },
		});
		await tx.movement.updateMany({
			where: ofFrom,
			data: { lotId: toId },
		});
		// The keys of stored rows: late bookings are compared with old counts.
		await tx.$executeRaw`UPDATE Movement SET rowChanges = REPLACE(rowChanges, ${fromId}, ${toId})
			WHERE productId = ${dropId} AND rowChanges LIKE ${`%${fromId}%`}`;
		await tx.$executeRaw`UPDATE KeptReturn SET rowChanges = REPLACE(rowChanges, ${fromId}, ${toId})
			WHERE productId = ${dropId}`;
		await tx.$executeRaw`UPDATE CountEntry SET \`rows\` = REPLACE(\`rows\`, ${fromId}, ${toId})
			WHERE productId = ${dropId} AND \`rows\` LIKE ${`%${fromId}%`}`;
		await tx.$executeRaw`UPDATE CountLine SET \`rows\` = REPLACE(\`rows\`, ${fromId}, ${toId})
			WHERE productId = ${dropId} AND \`rows\` LIKE ${`%${fromId}%`}`;
	}
	await tx.lot.updateMany({
		where: {
			productId: dropId,
			id: { notIn: shared.map((p) => p.fromId) },
		},
		data: { productId: keepId },
	});
}

/// Rows the kept product has too (location, dates, lot) are
/// added up there; the emptied row stays behind, so sync tells phones and late
/// bookings still find it. The others move as they are.
async function moveStockRows(tx: Tx, keepId: string, dropId: string) {
	const keyOf = (r: {
		locationId: string;
		expiresOn: Date | null;
		openedOn: Date | null;
		lotId: string | null;
	}) =>
		[
			r.locationId,
			r.expiresOn?.getTime(),
			r.openedOn?.getTime(),
			r.lotId,
		].join();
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
