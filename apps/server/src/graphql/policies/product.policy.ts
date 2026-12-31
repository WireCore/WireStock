import type { Prisma, SpaceRole } from '../../generated/prisma/client.js';
import {
	findProduct,
	idOrMerged,
	type OwnerKey,
	ownerOfSpace,
	ownerWhere,
} from '../../services/ProductService.js';
import {
	activeModules,
	moduleSelect,
	withModules,
} from '../../services/modules.js';
import { ErrorCodes } from '../../utils/ErrorCodes.js';
import type { Context } from '../context.js';
import { gqlError } from '../errors.js';
import {
	assertSpaceRole,
	isOrgAdmin,
	roleOf,
	roleSelect,
} from './space.policy.js';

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

/// The spaces of `ownerKey` the caller can read, with their role there.
async function readableSpaces(ctx: PolicyContext, ownerKey: OwnerKey) {
	const userId = ctx.user?.id;
	if (!userId) return [];
	const spaces = await ctx.prisma.space.findMany({
		where: ownerWhere(ownerKey),
		select: { id: true, ...roleSelect(userId) },
		// The same spaces always give the same filter (`changes` compares it).
		orderBy: { id: 'asc' },
	});
	return spaces.flatMap(({ id, ...space }) => {
		const role = roleOf(space, userId);
		return role ? [{ id, role }] : [];
	});
}

export const readableSpaceIds = async (
	ctx: PolicyContext,
	ownerKey: OwnerKey
) => (await readableSpaces(ctx, ownerKey)).map((s) => s.id);

/// Whether the caller may see and set prices of the catalog: they manage a space
/// of it, or are an owner or admin of its organization. The one rule for every
/// price; whoever may not gets null, and no column in a file.
export async function canSeePrices(ctx: PolicyContext, ownerKey: OwnerKey) {
	const userId = ctx.user?.id;
	if (!userId) return false;
	const { ownerUserId, organizationId } = ownerWhere(ownerKey);
	if (ownerUserId === userId) return true;
	const member =
		organizationId &&
		(await ctx.prisma.member.findUnique({
			where: { organizationId_userId: { organizationId, userId } },
			select: { role: true },
		}));
	return (
		isOrgAdmin(member ? member.role : undefined) ||
		(await readableSpaces(ctx, ownerKey)).some((s) => s.role === 'manager')
	);
}

/// Whether a page or file of the space tells averages and values: to those who
/// see prices, while its module `valuation` is on. The module counts for the space
/// whose page is open: a project opened there also shows the value of what came
/// from a space without it.
export const showsValues = async (
	ctx: PolicyContext,
	ownerKey: OwnerKey,
	spaceId: string
) =>
	(await canSeePrices(ctx, ownerKey)) &&
	(await activeModules(ctx.prisma, spaceId)).includes('valuation');

/// The products of `ownerKey` the caller may see, live and deleted (the
/// callers add `deletedAt`): the whole catalog, or else those with stock,
/// movements, settings or counts in a space the caller can read, and for those
/// who may book in one the products they created themselves. `sight` changes
/// when the caller sees others without anything having happened to them.
export async function visibleProducts(
	ctx: PolicyContext,
	ownerKey: OwnerKey
): Promise<{ where: Prisma.ProductWhereInput; sight: string }> {
	const catalog = ownerWhere(ownerKey);
	if (await seesWholeCatalog(ctx, ownerKey))
		return { where: catalog, sight: JSON.stringify(catalog) };
	const spaces = await readableSpaces(ctx, ownerKey);
	const inSpaces = { spaceId: { in: spaces.map((s) => s.id) } };
	const used: Prisma.ProductWhereInput[] = [
		{ stockItems: { some: inSpaces } },
		{ movements: { some: inSpaces } },
		{ settings: { some: inSpaces } },
		{ countEntries: { some: { session: inSpaces } } },
	];
	const sight = JSON.stringify({ AND: [catalog, { OR: used }] });
	if (!spaces.some((s) => s.role !== 'viewer'))
		return { where: { AND: [catalog, { OR: used }] }, sight };
	// Only the log knows who created a product.
	const created = await ctx.prisma.auditEvent.findMany({
		where: {
			scope: ownerKey,
			personId: ctx.user!.id,
			targetKind: 'product',
			action: 'create',
		},
		select: { targetId: true },
	});
	const own = { id: { in: created.map((e) => e.targetId) } };
	return {
		where: { AND: [catalog, { OR: [...used, own] }] },
		sight: `${sight} own`,
	};
}

export const visibleProductFilter = async (
	ctx: PolicyContext,
	ownerKey: OwnerKey
) => (await visibleProducts(ctx, ownerKey)).where;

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

/// Tracking belongs to the catalog, the module to a space: it can be switched on
/// while one space of the owner that the caller manages has the module.
export async function assertTrackingModule(
	ctx: PolicyContext,
	ownerKey: OwnerKey,
	tracking: 'batch' | 'serial'
) {
	const userId = ctx.user!.id;
	const spaces = await ctx.prisma.space.findMany({
		where: ownerWhere(ownerKey),
		select: { ...moduleSelect, ...roleSelect(userId) },
	});
	const module = tracking === 'batch' ? 'batches' : 'serials';
	const managed = spaces.filter((s) => roleOf(s, userId) === 'manager');
	const views = await withModules(ctx.prisma, managed);
	if (!views.some((s) => s.modules.includes(module)))
		throw gqlError(ErrorCodes.VALIDATION, undefined, 'MODULE_OFF');
}

/// For a count, which is queued on phones: a member who saw the product before
/// it was deleted passes, and `countLine` says that it is gone. For everybody
/// else it is NOT_FOUND, as an unknown one.
export async function assertCountedProductRole(
	ctx: PolicyContext,
	spaceId: string,
	id: string
) {
	const ownerKey = await assertCatalogRole(ctx, spaceId, 'member');
	const product = await ctx.prisma.product.findFirst({
		where: {
			AND: [
				await visibleProductFilter(ctx, ownerKey),
				idOrMerged(id),
				// Of a merged one the kept product has to be visible.
				{ mergedIntoId: null },
			],
		},
		select: { id: true },
	});
	if (!product) throw gqlError(ErrorCodes.NOT_FOUND);
}
