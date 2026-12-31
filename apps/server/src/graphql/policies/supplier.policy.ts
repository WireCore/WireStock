import type { SpaceRole } from '../../generated/prisma/client.js';
import { assertModule } from '../../services/modules.js';
import { findSupplier } from '../../services/SupplierService.js';
import { ErrorCodes } from '../../utils/ErrorCodes.js';
import type { Context } from '../context.js';
import { gqlError, withHttpErrors } from '../errors.js';
import { assertCatalogRole, visibleProductFilter } from './product.policy.js';

type PolicyContext = Pick<Context, 'user' | 'prisma'>;

/// The catalog of the space, with the products the caller sees of it, for a
/// caller with `needed` there and while the module is on. Suppliers are read
/// and edited by whoever reads and edits products: managers edit.
export async function assertSuppliers(
	ctx: PolicyContext,
	spaceId: string,
	needed: SpaceRole
) {
	const ownerKey = await assertCatalogRole(ctx, spaceId, needed);
	await withHttpErrors(assertModule(ctx.prisma, spaceId, 'orders'));
	return { ownerKey, visible: await visibleProductFilter(ctx, ownerKey) };
}

/// The same with a live supplier of the catalog, else NOT_FOUND.
export async function assertSupplier(
	ctx: PolicyContext,
	spaceId: string,
	id: string,
	needed: SpaceRole
) {
	const access = await assertSuppliers(ctx, spaceId, needed);
	const supplier = await findSupplier(access.ownerKey, id, access.visible);
	if (!supplier) throw gqlError(ErrorCodes.NOT_FOUND);
	return { ...access, supplier };
}
