import type { Prisma, SpaceRole } from '../../generated/prisma/client.js';
import {
	findProduct,
	idOrMerged,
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
export async function seesWholeCatalog(ctx: PolicyContext, ownerKey: OwnerKey) {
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

/// The spaces of `ownerKey` the caller can read.
export async function readableSpaceIds(ctx: PolicyContext, ownerKey: OwnerKey) {
	const userId = ctx.user?.id;
	if (!userId) return [];
	const spaces = await ctx.prisma.space.findMany({
		where: ownerWhere(ownerKey),
		select: { id: true, ...roleSelect(userId) },
		// The same spaces always give the same filter (`changes` compares it).
		orderBy: { id: 'asc' },
	});
	return spaces.filter((s) => roleOf(s, userId)).map((s) => s.id);
}

/// The products of `ownerKey` the caller may see, live and deleted (the
/// callers add `deletedAt`): the whole catalog, or else those with stock,
/// movements, settings or counts in a space the caller can read.
export async function visibleProductFilter(
	ctx: PolicyContext,
	ownerKey: OwnerKey
): Promise<Prisma.ProductWhereInput> {
	const catalog = ownerWhere(ownerKey);
	if (await seesWholeCatalog(ctx, ownerKey)) return catalog;
	const inSpaces = { spaceId: { in: await readableSpaceIds(ctx, ownerKey) } };
	return {
		AND: [
			catalog,
			{
				OR: [
					{ stockItems: { some: inSpaces } },
					{ movements: { some: inSpaces } },
					{ settings: { some: inSpaces } },
					{ countEntries: { some: { session: inSpaces } } },
				],
			},
		],
	};
}

/// The catalog of the space, for a caller with `needed` there.
export async function assertCatalogRole(
	ctx: PolicyContext,
	spaceId: string,
	needed: SpaceRole,
	read = false
): Promise<OwnerKey> {
	await assertSpaceRole(ctx, spaceId, needed, read);
	return ownerOfSpace(spaceId);
}

/// A visible product of the space's catalog, for a caller with `needed` in the
/// space; unknown and invisible ones are both NOT_FOUND. With `late` a merged
/// one gives the product that was kept: for what phones queue, never for edits
/// of the product itself.
export async function assertProductRole(
	ctx: PolicyContext,
	spaceId: string,
	id: string,
	needed: SpaceRole,
	late = false
) {
	const ownerKey = await assertCatalogRole(ctx, spaceId, needed);
	const product = await findProduct(
		await visibleProductFilter(ctx, ownerKey),
		late ? idOrMerged(id) : { id }
	);
	if (!product) throw gqlError(ErrorCodes.NOT_FOUND);
	return product;
}
