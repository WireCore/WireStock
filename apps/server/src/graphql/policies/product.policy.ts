import type { Prisma, SpaceRole } from '../../generated/prisma/client.js';
import {
	findProduct,
	type OwnerKey,
	ownerOfSpace,
	ownerWhere,
} from '../../services/ProductService.js';
import { ErrorCodes } from '../../utils/ErrorCodes.js';
import type { Context } from '../context.js';
import { gqlError } from '../errors.js';
import { assertSpaceRole, roleOf, roleSelect } from './space.policy.js';

type PolicyContext = Pick<Context, 'user' | 'prisma'>;

/// Whether the caller sees an owner's whole catalog: they manage a space of
/// that owner or are a member of the owning organization.
async function seesWholeCatalog(ctx: PolicyContext, ownerKey: OwnerKey) {
	const userId = ctx.user?.id;
	if (!userId) return false;
	const { ownerUserId, organizationId } = ownerWhere(ownerKey);
	if (organizationId) {
		const member = await ctx.prisma.member.findUnique({
			where: { organizationId_userId: { organizationId, userId } },
			select: { id: true },
		});
		return member !== null;
	}
	if (ownerUserId === userId) return true;
	const spaces = await ctx.prisma.space.findMany({
		where: { ownerUserId },
		select: roleSelect(userId),
	});
	return spaces.some((space) => roleOf(space, userId) === 'manager');
}

/// The live products of `ownerKey` the caller may see.
export async function visibleProductFilter(
	ctx: PolicyContext,
	ownerKey: OwnerKey
): Promise<Prisma.ProductWhereInput> {
	const catalog = { ...ownerWhere(ownerKey), deletedAt: null };
	if (await seesWholeCatalog(ctx, ownerKey)) return catalog;
	// shortcut: StockItem/Movement arrive in Task 5 of 1a-2, which adds the condition
	// (stock or movements in a space the caller can read); until then nothing.
	return { AND: [catalog, { id: { in: [] } }] };
}

/// The catalog of the space, for a caller with `needed` there.
export async function assertCatalogRole(
	ctx: PolicyContext,
	spaceId: string,
	needed: SpaceRole
): Promise<OwnerKey> {
	await assertSpaceRole(ctx, spaceId, needed);
	return ownerOfSpace(spaceId);
}

/// A visible product of the space's catalog, for a caller with `needed` in the
/// space; unknown and invisible ones are both NOT_FOUND.
export async function assertProductRole(
	ctx: PolicyContext,
	spaceId: string,
	id: string,
	needed: SpaceRole
) {
	const ownerKey = await assertCatalogRole(ctx, spaceId, needed);
	const product = await findProduct(
		await visibleProductFilter(ctx, ownerKey),
		{ id }
	);
	if (!product) throw gqlError(ErrorCodes.NOT_FOUND);
	return product;
}
