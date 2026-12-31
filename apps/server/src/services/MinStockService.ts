import { randomUUID } from 'node:crypto';
import prisma from '../database.js';
import { Prisma, type Product } from '../generated/prisma/client.js';
import { conflictError } from '../graphql/errors.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';
import { changed, record, spaceScope } from './AuditService.js';
import { activeModules } from './modules.js';
import {
	idOrMerged,
	lockCatalog,
	type OwnerKey,
	ownerOfSpace,
	toBase,
	unitOf,
	unitsQuery,
	withCodes,
} from './ProductService.js';
import { tellOthers } from './PushService.js';
import { lockSpace } from './SpaceService.js';

type Tx = Prisma.TransactionClient;
const { Decimal } = Prisma;

/// The largest quantity a decimal(18,3) column holds.
const MAX = new Decimal('999999999999999.999');

function invalid(message: string): never {
	throw Object.assign(new HttpError(400, ErrorCodes.VALIDATION), { message });
}

/// On the list: neither checked off nor gone by itself.
export const OPEN = { checkedAt: null, removedAt: null };

/// Of every transaction that waits for the locks of a booking: closing a big
/// stock count holds them for seconds. READ COMMITTED, so reads after a lock
/// see what the previous holder committed.
const BOOKING_TX = {
	isolationLevel: 'ReadCommitted',
	timeout: 30_000,
} as const;

/// What a booking transaction did so far: by how much it changed the stock of
/// a product, and in which spaces who took one below its minimum.
type Done = { changes: Map<string, Prisma.Decimal>; fell: Map<string, string> };
const running = new WeakMap<Tx, Done>();

/// The transaction of whatever may change stock. Tells the others of a product
/// that fell below its minimum once it is committed.
export async function bookingTransaction<T>(
	work: (tx: Tx) => Promise<T>
): Promise<T> {
	const done: Done = { changes: new Map(), fell: new Map() };
	const result = await prisma.$transaction((tx) => {
		running.set(tx, done);
		return work(tx);
	}, BOOKING_TX);
	for (const [spaceId, userId] of done.fell) {
		tellOthers('minStock', spaceId, userId);
	}
	return result;
}

/// Every change of a stock row by a booking, a count or an import: what the
/// stock was before says whether it fell below the minimum (`syncMinStock`).
export function noteChange(tx: Tx, key: InSpace, delta: Prisma.Decimal) {
	const changes = running.get(tx)?.changes;
	const id = `${key.spaceId}:${key.productId}`;
	changes?.set(id, delta.plus(changes.get(id) ?? 0));
}

/// Remembers when one of these products is below its minimum now and was not
/// before the transaction.
function noteFall(tx: Tx, userId: string, spaceId: string, settings: Level[]) {
	const done = running.get(tx);
	const fell = settings.some(({ productId, minQuantity, onHand }) => {
		const change = done?.changes.get(`${spaceId}:${productId}`);
		return (
			change &&
			minQuantity?.gt(onHand) &&
			minQuantity.lte(onHand.minus(change))
		);
	});
	if (fell) done?.fell.set(spaceId, userId);
}

/// Runs `work` under the locks of a booking, in its order: the space, then the
/// catalog. Whatever may create an automatic shopping entry needs both: the
/// catalog against parallel bookings, the space because its new child row
/// would otherwise wait for a booking that waits for the catalog. Several
/// spaces (of the owner `ownerKey`) are locked by id, so two callers never
/// wait for each other.
export function underBookingLocks<T>(
	spaces: string | { ids: string[]; ownerKey: OwnerKey },
	work: (tx: Tx) => Promise<T>
): Promise<T> {
	return bookingTransaction(async (tx) => {
		const ids = typeof spaces === 'string' ? [spaces] : spaces.ids;
		for (const id of [...new Set(ids)].sort()) await lockSpace(tx, id);
		await lockCatalog(
			tx,
			typeof spaces === 'string'
				? await ownerOfSpace(spaces, tx)
				: spaces.ownerKey
		);
		return work(tx);
	});
}

/// Lines of which something is still expected. (`received` is compared by the
/// caller: `quantity` is another column.)
const EXPECTED = {
	closed: false,
	order: { status: { in: ['ordered', 'partial'] } },
} satisfies Prisma.PurchaseOrderLineWhereInput;

/// What is still to come on open orders of the space, in base units. Also with
/// the module off: the goods arrive all the same. `status`: of other orders.
export async function onOrder(
	db: Tx,
	keys: readonly InSpace[],
	status: Prisma.EnumOrderStatusFilter = EXPECTED.order.status
) {
	const sums = new Map<string, Prisma.Decimal>();
	if (keys.length) {
		const productIds = [...new Set(keys.map((k) => k.productId))];
		const spaceId = { in: [...new Set(keys.map((k) => k.spaceId))] };
		const lines = await db.purchaseOrderLine.findMany({
			where: {
				...EXPECTED,
				order: { status, spaceId },
				...(productIds.length <= 1000 && {
					productId: { in: productIds },
				}),
			},
			select: {
				productId: true,
				quantity: true,
				received: true,
				order: { select: { spaceId: true } },
			},
		});
		for (const { productId, quantity, received, order } of lines) {
			const key = `${order.spaceId}:${productId}`;
			const rest = Decimal.max(quantity.minus(received), 0);
			sums.set(key, rest.plus(sums.get(key) ?? 0));
		}
	}
	return keys.map(
		(k) => sums.get(`${k.spaceId}:${k.productId}`) ?? new Decimal(0)
	);
}

/// Whether anything of the product is still to come, in any space.
export const isOnOrder = async (db: Tx, productId: string) =>
	(
		await db.purchaseOrderLine.findMany({
			where: { ...EXPECTED, productId },
			select: { quantity: true, received: true },
		})
	).some((l) => l.received.lt(l.quantity));

/// The settings of live products with the stock, what is missing to the minimum
/// (0 without a minimum) and what of that is not on order either (`gap`), by
/// product name.
async function levels(db: Tx, where: Prisma.ProductSpaceSettingWhereInput) {
	const settings = await db.productSpaceSetting.findMany({
		where: { ...where, product: { deletedAt: null } },
		include: {
			product: { include: withCodes },
			reorderUnit: { include: unitsQuery.include },
			defaultLocation: true,
		},
		orderBy: [{ product: { name: 'asc' } }, { productId: 'asc' }],
	});
	const stock = await onHand(db, settings);
	const rows = settings.map((setting, i) => {
		// eslint-disable-next-line security/detect-object-injection -- array index
		const have = stock[i]!;
		return {
			...setting,
			onHand: have,
			missing: Decimal.max(
				setting.minQuantity?.minus(have) ?? 0,
				new Decimal(0)
			),
		};
	});
	const low = rows.filter((r) => r.missing.gt(0));
	const coming = await onOrder(db, low);
	const ordered = new Map(low.map((r, i) => [r, coming.at(i)!]));
	return rows.map((row) => {
		const onOrder = ordered.get(row) ?? new Decimal(0);
		return {
			...row,
			onOrder,
			gap: Decimal.max(row.missing.minus(onOrder), 0),
		};
	});
}

type Level = Awaited<ReturnType<typeof levels>>[number];

export type InSpace = { spaceId: string; productId: string };

/// The stock of products in spaces: the sum over all locations, negative rows
/// included. With `out` also the devices persons have: they come back, so
/// nothing is to be bought for them.
export async function onHand(db: Tx, keys: readonly InSpace[], out = true) {
	if (!keys.length) return [];
	const productIds = [...new Set(keys.map((k) => k.productId))];
	const spaceId = { in: [...new Set(keys.map((k) => k.spaceId))] };
	// A statement takes 65,535 parameters: many products, all rows.
	const ofProducts = productIds.length <= 1000 && {
		productId: { in: productIds },
	};
	const sums = await db.stockItem.groupBy({
		by: ['spaceId', 'productId'],
		where: { spaceId, ...ofProducts },
		_sum: { quantity: true },
	});
	const byKey = new Map(
		sums.map((s) => [`${s.spaceId}:${s.productId}`, s._sum.quantity])
	);
	const issued = out
		? await db.assignment.findMany({
				where: {
					spaceId,
					returnedAt: null,
					...(ofProducts && { lot: ofProducts }),
				},
				select: { spaceId: true, lot: { select: { productId: true } } },
			})
		: [];
	for (const { spaceId, lot } of issued) {
		const key = `${spaceId}:${lot.productId}`;
		byKey.set(key, new Decimal(byKey.get(key) ?? 0).plus(1));
	}
	return keys.map(
		(k) => byKey.get(`${k.spaceId}:${k.productId}`) ?? new Decimal(0)
	);
}

/// What to buy: the reorder amount, or enough whole reorder units to cover
/// the gap; without a reorder amount the gap. Nothing when open orders cover what
/// is missing. `base` is the same in base units.
function suggestion({ reorderQuantity, reorderUnit, missing, gap }: Level) {
	const factor = reorderUnit?.factor ?? new Decimal(1);
	const needed = gap.div(factor);
	const quantity =
		!reorderQuantity || (missing.gt(0) && gap.isZero())
			? gap
			: reorderQuantity.gte(needed)
				? reorderQuantity
				: reorderUnit
					? needed.ceil()
					: needed;
	return {
		quantity,
		unit: reorderUnit,
		base: Decimal.min(
			quantity.times(factor).toDecimalPlaces(3, Decimal.ROUND_HALF_UP),
			MAX
		),
	};
}

const active = (modules: string[]) =>
	modules.includes('minStock') && modules.includes('shopping');

/// Whether the product is below its minimum, also with what is on order, and the
/// space writes entries.
export const isLow = async (tx: Tx, key: InSpace) =>
	active(await activeModules(tx, key.spaceId)) &&
	(await levels(tx, key)).some((l) => l.gap.gt(0));

/// Takes automatic open entries off the list. The rows stay, so a phone that
/// was offline can still check them off.
export const dropAutomatic = (tx: Tx, where: Prisma.ShoppingItemWhereInput) =>
	tx.shoppingItem.updateMany({
		where: { ...where, source: { not: 'manual' }, ...OPEN },
		data: { removedAt: new Date(), revision: { increment: 1 } },
	});

/// Brings the `minStock` entries of the space in line with stock, settings and
/// modules (`productIds`: only of these products): one open entry per product
/// below its minimum, unless it is snoozed or open orders cover it. Automatic entries give way to
/// manual ones, `minStock` to `almostEmpty`. `added`: stock was added, which
/// ends the "almost empty" entries. An entry that goes is marked as removed. The caller holds the booking locks; with `userId` null nothing is
/// created and the catalog lock is enough.
export async function syncMinStock(
	tx: Tx,
	userId: string | null,
	spaceId: string,
	productIds?: string[],
	added = false
) {
	const scope = {
		spaceId,
		...(productIds && { productId: { in: productIds } }),
	};
	const settings = await levels(tx, scope);
	const open = await tx.shoppingItem.findMany({
		where: { ...scope, ...OPEN },
		orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
	});
	// Most bookings end here; a snooze never outlives the setting.
	if (!settings.length && open.every((i) => i.source === 'manual')) return;
	const low = new Map(
		settings
			.filter((l) => l.missing.gt(0))
			.map((l) => [l.productId, l] as const)
	);
	if (userId) noteFall(tx, userId, spaceId, settings);
	const wanted = active(await activeModules(tx, spaceId))
		? new Map([...low].filter(([, l]) => l.gap.gt(0)))
		: new Map<string, Level>();
	const ended: string[] = [];
	for (const { productId } of await tx.shoppingSnooze.findMany({
		where: scope,
	})) {
		wanted.delete(productId);
		// The minimum was reached once, or there is none any more.
		if (!low.has(productId)) ended.push(productId);
	}
	if (ended.length) {
		await tx.shoppingSnooze.deleteMany({
			where: { spaceId, productId: { in: ended } },
		});
	}
	const drop: string[] = [];
	// Products another entry asks for already.
	const taken = new Set(
		open.filter((i) => i.source === 'manual').map((i) => i.productId)
	);
	for (const item of open.filter((i) => i.source === 'almostEmpty')) {
		if (added || taken.has(item.productId)) drop.push(item.id);
		else taken.add(item.productId);
	}
	for (const item of open.filter((i) => i.source === 'minStock')) {
		const level = item.productId && wanted.get(item.productId);
		if (!level || taken.has(item.productId)) {
			drop.push(item.id);
			continue;
		}
		taken.add(item.productId);
		const { base } = suggestion(level);
		if (item.quantity?.eq(base)) continue;
		await tx.shoppingItem.updateMany({
			// Not over an edit or a check-off that came in meanwhile.
			where: { id: item.id, source: 'minStock', ...OPEN },
			data: { quantity: base, revision: { increment: 1 } },
		});
	}
	if (drop.length) await dropAutomatic(tx, { id: { in: drop } });
	const missing = [...wanted.values()].filter((l) => !taken.has(l.productId));
	if (userId && missing.length) {
		await tx.shoppingItem.createMany({
			data: missing.map((level) => ({
				id: randomUUID(),
				spaceId,
				productId: level.productId,
				name: level.product.name,
				quantity: suggestion(level).base,
				source: 'minStock' as const,
				createdById: userId,
			})),
		});
	}
}

/// Products below their minimum; none while the module is off.
export async function lowStock(spaceId: string) {
	if (!(await activeModules(prisma, spaceId)).includes('minStock')) return [];
	return (await levels(prisma, { spaceId, minQuantity: { not: null } }))
		.filter((l) => l.missing.gt(0))
		.map((l) => {
			const { quantity, unit } = suggestion(l);
			return {
				product: l.product,
				onHand: l.onHand,
				minQuantity: l.minQuantity,
				suggestedQuantity: quantity,
				suggestedUnit: unit,
				location: l.defaultLocation,
				onOrder: l.onOrder,
				spaceId,
			};
		});
}

/// The setting; revision 0 while nobody has set one.
export async function getSetting(key: InSpace, db: Tx = prisma) {
	return (
		(await db.productSpaceSetting.findUnique({
			where: { spaceId_productId: key },
		})) ?? {
			...key,
			minQuantity: null,
			reorderQuantity: null,
			reorderUnitId: null,
			defaultLocationId: null,
			revision: 0,
		}
	);
}

export type SettingInput = {
	minQuantity?: string | null;
	reorderQuantity?: string | null;
	reorderUnitId?: string | null;
	defaultLocationId?: string | null;
	revision: number;
};

/// A new amount, null to clear, or the stored one when absent.
function amount(
	value: string | null | undefined,
	stored: Prisma.Decimal | null,
	what: string
) {
	if (value === undefined) return stored;
	if (value === null) return null;
	const q = new Decimal(value);
	return q.gt(0) ? q : invalid(`Invalid ${what}`);
}

/// Applies `input` when the caller saw the current revision (0: none yet),
/// else CONFLICT.
export async function setSetting(
	userId: string,
	key: InSpace,
	input: SettingInput
) {
	return underBookingLocks(key.spaceId, async (tx) => {
		const product =
			(await tx.product.findFirst({
				where: { id: key.productId, deletedAt: null },
			})) ?? invalid('Product is gone');
		const current = await getSetting(key, tx);
		if (current.revision !== input.revision) throw conflictError(current);
		const reorderQuantity = amount(
			input.reorderQuantity,
			current.reorderQuantity,
			'reorderQuantity'
		);
		const data = {
			minQuantity: amount(
				input.minQuantity,
				current.minQuantity,
				'minQuantity'
			),
			reorderQuantity,
			// A unit without an amount says nothing.
			reorderUnitId: reorderQuantity
				? input.reorderUnitId === undefined
					? current.reorderUnitId
					: input.reorderUnitId
				: null,
			defaultLocationId:
				input.defaultLocationId === undefined
					? current.defaultLocationId
					: input.defaultLocationId,
			revision: current.revision + 1,
		};
		if (reorderQuantity && data.reorderUnitId !== null) {
			const unit = await unitOf(tx, key.productId, data.reorderUnitId);
			toBase(reorderQuantity, unit.factor);
		}
		if (data.defaultLocationId !== null) {
			const location = await tx.location.count({
				where: {
					id: data.defaultLocationId,
					spaceId: key.spaceId,
					deletedAt: null,
				},
			});
			if (!location) invalid('Invalid defaultLocationId');
		}
		const diff = changed(
			await settingWords(tx, product.baseUnit, current),
			await settingWords(tx, product.baseUnit, data)
		);
		await writeSetting(tx, key, data);
		if (diff) {
			await record(
				tx,
				spaceScope(key.spaceId),
				{ userId },
				{
					area: 'catalog',
					kind: 'product',
					id: product.id,
					name: product.name,
					action: 'update',
					...diff,
				}
			);
		}
		await syncMinStock(tx, userId, key.spaceId, [key.productId]);
		return getSetting(key, tx);
	});
}

/// A setting with the names of its unit and location, for an event.
async function settingWords(
	tx: Tx,
	baseUnit: string,
	s: Pick<
		Awaited<ReturnType<typeof getSetting>>,
		| 'minQuantity'
		| 'reorderQuantity'
		| 'reorderUnitId'
		| 'defaultLocationId'
	>
) {
	const unit =
		s.reorderUnitId &&
		(await tx.productUnit.findUnique({ where: { id: s.reorderUnitId } }));
	const location =
		s.defaultLocationId &&
		(await tx.location.findUnique({ where: { id: s.defaultLocationId } }));
	return {
		minQuantity: s.minQuantity && {
			amount: s.minQuantity.toString(),
			unit: baseUnit,
		},
		reorderQuantity: s.reorderQuantity && {
			amount: s.reorderQuantity.toString(),
			unit: unit ? unit.name : baseUnit,
		},
		defaultLocation: location ? location.name : null,
	};
}

/// Writes the row whose new `revision` is one above the stored one.
async function writeSetting(
	tx: Tx,
	key: InSpace,
	data: Partial<
		Omit<Awaited<ReturnType<typeof getSetting>>, keyof InSpace>
	> & {
		revision: number;
	}
) {
	if (data.revision > 1) {
		await tx.productSpaceSetting.updateMany({ where: key, data });
	} else {
		await tx.productSpaceSetting.createMany({
			data: [{ ...key, ...data }],
		});
	}
}

/// Sets what is still empty (the import). The caller holds the booking locks
/// and runs `syncMinStock` afterwards.
export async function completeSetting(
	tx: Tx,
	key: InSpace,
	input: { minQuantity?: Prisma.Decimal; defaultLocationId?: string }
) {
	const current = await getSetting(key, tx);
	await writeSetting(tx, key, {
		minQuantity: current.minQuantity ?? input.minQuantity ?? null,
		defaultLocationId:
			current.defaultLocationId ?? input.defaultLocationId ?? null,
		revision: current.revision + 1,
	});
}

/// The product's oldest open entry, else a new `almostEmpty` one.
export async function markAlmostEmpty(
	userId: string,
	spaceId: string,
	{ id }: Pick<Product, 'id'>
) {
	let added = false;
	const item = await underBookingLocks(spaceId, async (tx) => {
		const modules = await activeModules(tx, spaceId);
		if (!modules.includes('shopping')) invalid('The shopping list is off');
		const product =
			(await tx.product.findFirst({
				where: { ...idOrMerged(id), deletedAt: null },
			})) ?? invalid('Product is gone');
		const key = { spaceId, productId: product.id };
		const open = await tx.shoppingItem.findFirst({
			where: { ...key, ...OPEN },
			orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
		});
		if (open) return open;
		const [level] = modules.includes('minStock')
			? await levels(tx, key)
			: [];
		const base = level && suggestion(level).base;
		added = true;
		return tx.shoppingItem.create({
			data: {
				id: randomUUID(),
				...key,
				name: product.name,
				quantity: base?.gt(0) ? base : null,
				source: 'almostEmpty',
				createdById: userId,
			},
		});
	});
	if (added) tellOthers('shopping', spaceId, userId);
	return item;
}
