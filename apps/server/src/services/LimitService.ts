import prisma from '../database.js';
import type { Prisma } from '../generated/prisma/client.js';
import { env } from '../lib/env.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';
import { lockCatalog, ownerWhere, type OwnerKey } from './ProductService.js';
import { lockSpace, underSpaceLock } from './SpaceService.js';

const MB = 1024 * 1024;

/// What a create adds. `members` is a grant to a person or a team.
export type Growth =
	| { key: 'spaces' | 'products' }
	| { key: 'storage_mb'; bytes: number }
	| { key: 'members'; userId?: string; teamId?: string };

/// The plan's limit of `ownerKey`; null (no plan limits, row or key): unlimited.
async function limitOf(
	db: Prisma.TransactionClient,
	ownerKey: OwnerKey,
	key: Growth['key']
) {
	if (env.AUTH_MODE !== 'wirecloud' || !env.WIRECLOUD_PLAN_LIMITS)
		return null;
	const row = await db.planLimit.findUnique({ where: { ownerKey } });
	// eslint-disable-next-line security/detect-object-injection -- closed union
	const max = (row?.limits as Record<string, unknown> | null)?.[key];
	return typeof max === 'number' && Number.isFinite(max) && max >= 0
		? max
		: null;
}

/// How many products the plan still allows; null: no limit.
export async function productsLeft(
	db: Prisma.TransactionClient,
	ownerKey: OwnerKey
) {
	const max = await limitOf(db, ownerKey, 'products');
	if (max === null) return null;
	const count = await db.product.count({
		where: { ...ownerWhere(ownerKey), deletedAt: null },
	});
	return Math.max(0, Math.floor(max) - count);
}

/// Refuses a create that would take `ownerKey` above its WireCloud plan limit
/// (`WC-LIM`, 409). Missing row or key, the flag off and local mode mean
/// unlimited. The caller holds `lockCatalog`, so the count cannot race.
export async function assertWithinLimit(
	tx: Prisma.TransactionClient,
	ownerKey: OwnerKey,
	growth: Growth
): Promise<void> {
	const max = await limitOf(tx, ownerKey, growth.key);
	if (max === null) return;
	const owner = ownerWhere(ownerKey);
	let over = false;
	if (growth.key === 'spaces') {
		over = (await tx.space.count({ where: owner })) + 1 > max;
	} else if (growth.key === 'products') {
		over =
			(await tx.product.count({ where: { ...owner, deletedAt: null } })) +
				1 >
			max;
	} else if (growth.key === 'storage_mb') {
		const sum = await tx.file.aggregate({
			where: { ownerKey },
			_sum: { size: true },
		});
		over = (sum._sum.size ?? 0) + growth.bytes > max * MB;
	} else if (growth.key === 'members') {
		// Members: distinct people and teams with a grant on the owner's spaces.
		const grants = await tx.spaceGrant.findMany({
			where: { space: owner },
			select: { userId: true, teamId: true },
		});
		const seen = new Set(grants.map((g) => g.userId ?? `t:${g.teamId}`));
		const who = growth.userId ?? `t:${growth.teamId}`;
		over = !seen.has(who) && seen.size + 1 > max;
	}
	if (over) {
		throw new HttpError(409, ErrorCodes.WIRECLOUD_LIMIT, undefined, {
			limit: growth.key,
			max,
		});
	}
}

/// Runs `work` (the create) under the catalog lock with the limit checked in
/// the same transaction; without plan limits just in a transaction. With `spaceId` the
/// space is locked first (lock order space -> catalog): the create has a key
/// to that space row, which a booking holding the space lock would block.
export function withinLimit<T>(
	ownerKey: OwnerKey,
	growth: Growth,
	work: (db: Prisma.TransactionClient) => Promise<T>,
	spaceId?: string
): Promise<T> {
	if (env.AUTH_MODE !== 'wirecloud' || !env.WIRECLOUD_PLAN_LIMITS) {
		return spaceId
			? underSpaceLock(spaceId, work)
			: prisma.$transaction(work);
	}
	return prisma.$transaction(
		async (tx) => {
			if (spaceId) await lockSpace(tx, spaceId);
			await lockCatalog(tx, ownerKey);
			await assertWithinLimit(tx, ownerKey, growth);
			return work(tx);
		},
		{ timeout: 30_000 }
	);
}
