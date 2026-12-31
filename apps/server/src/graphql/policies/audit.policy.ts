import { type AuditView, spaceScope } from '../../services/AuditService.js';
import { ownerWhere } from '../../services/ProductService.js';
import type { Context } from '../context.js';
import {
	assertCatalogRole,
	readableSpaceIds,
	seesWholeCatalog,
	visibleProductFilter,
} from './product.policy.js';
import { isOrgAdmin } from './space.policy.js';

/// What a manager of the space may read of the changes:
/// - all of the space itself;
/// - of its owner's catalog the products they see (a merge names two, so only
///   with the whole catalog, like an import). Never of another owner;
/// - who joins or leaves the organization and its teams: its owners and admins.
/// Who changed a product in a space they cannot read stays unnamed, except to
/// the owner and the members of the organization. Changes name prices: whoever
/// manages a space of the catalog passes `canSeePrices`.
export async function auditView(
	ctx: Pick<Context, 'user' | 'prisma'>,
	spaceId: string
): Promise<AuditView> {
	const ownerKey = await assertCatalogRole(ctx, spaceId, 'manager', true);
	const userId = ctx.user!.id;
	const { ownerUserId, organizationId } = ownerWhere(ownerKey);
	const whole = await seesWholeCatalog(ctx, ownerKey);
	const member =
		organizationId &&
		(await ctx.prisma.member.findUnique({
			where: { organizationId_userId: { organizationId, userId } },
			select: { role: true },
		}));
	const namesVia =
		member || ownerUserId === userId
			? 'all'
			: await readableSpaceIds(ctx, ownerKey);
	const products = whole
		? {}
		: {
				targetKind: 'product',
				action: { not: 'merge' },
				// shortcut: all ids in the query, join them in SQL when someone
				// without the whole catalog sees tens of thousands of products.
				targetId: {
					in: (
						await ctx.prisma.product.findMany({
							where: await visibleProductFilter(ctx, ownerKey),
							select: { id: true },
						})
					).map((p) => p.id),
				},
			};
	return {
		spaceId,
		userId,
		namesVia,
		scopes: [
			{ scope: spaceScope(spaceId) },
			{ scope: ownerKey, area: 'catalog', ...products },
			...(isOrgAdmin(member ? member.role : undefined)
				? [{ scope: ownerKey, area: 'access' as const }]
				: []),
		],
	};
}
