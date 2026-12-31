import type { SpaceRole } from '../../generated/prisma/client.js';
import { findOrder } from '../../services/OrderService.js';
import { ErrorCodes } from '../../utils/ErrorCodes.js';
import type { Context } from '../context.js';
import { gqlError } from '../errors.js';
import { assertCatalogRole, canSeePrices } from './product.policy.js';

type PolicyContext = Pick<Context, 'user' | 'prisma'>;

/// The orders of the space, for a caller with `needed` there: viewers read,
/// members order, managers cancel. `prices`: whether they are told any. Reading
/// works with the module off; the service asks for it where something is new.
export async function assertOrders(
	ctx: PolicyContext,
	spaceId: string,
	needed: SpaceRole
) {
	const ownerKey = await assertCatalogRole(ctx, spaceId, needed);
	return { ownerKey, prices: await canSeePrices(ctx, ownerKey) };
}

/// One of them as the caller sees it, else NOT_FOUND.
export async function assertOrder(
	ctx: PolicyContext,
	spaceId: string,
	id: string,
	needed: SpaceRole
) {
	const access = await assertOrders(ctx, spaceId, needed);
	const order = await findOrder(spaceId, id, access.prices);
	if (!order) throw gqlError(ErrorCodes.NOT_FOUND);
	return { ...access, order };
}
