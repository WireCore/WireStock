import {
	findProduct,
	normalizeCode,
	ownerWhere,
	unitsQuery,
} from '../../services/ProductService.js';
import { deviceByCode } from '../../services/LotService.js';
import { assertRateLimit } from '../../lib/rateLimits.js';
import {
	searchByGtin,
	searchByName,
	type WcpdHit,
} from '../../services/WcpdClient.js';
import type { Context } from '../context.js';
import { requireUser, withHttpErrors } from '../errors.js';
import {
	assertCatalogRole,
	readableSpaceIds,
	visibleProductFilter,
} from '../policies/product.policy.js';

const suggestionOf = (hit: WcpdHit) => ({
	name: hit.name,
	manufacturer: hit.manufacturer,
	gtin: hit.gtin,
	wcpdProductId: hit.id,
	imageUrl: hit.imageId && `/api/v1/wcpd/images/${hit.imageId}`,
});

export const lookupResolvers = {
	Query: {
		lookupCode: async (
			_: unknown,
			{ spaceId, code }: { spaceId: string; code: string },
			ctx: Context
		) => {
			const user = await requireUser(ctx);
			const ownerKey = await assertCatalogRole(
				ctx,
				spaceId,
				'member',
				true
			);
			await withHttpErrors(
				assertRateLimit(ctx.request, 'lookup', user.id)
			);
			const clean = await withHttpErrors(
				Promise.resolve().then(() => normalizeCode(code))
			);
			const byCode = { codes: { some: { code: clean } } };
			const visible = await visibleProductFilter(ctx, ownerKey);
			const product = await findProduct(visible, byCode);
			const device = await deviceByCode({
				code,
				spaceId,
				spaceIds: await readableSpaceIds(ctx, ownerKey),
				visible,
			});
			const unitOfCode = (productId: string) =>
				ctx.prisma.productUnit.findFirst({
					where: { productId, codes: { some: { code: clean } } },
					include: unitsQuery.include,
				});
			if (product) {
				const unit = await unitOfCode(product.id);
				return {
					product,
					unit,
					device,
					suggestion: null,
					existsInCatalog: true,
				};
			}
			const hidden = await findProduct(ownerWhere(ownerKey), byCode);
			if (hidden) {
				const unit = await unitOfCode(hidden.id);
				return {
					product: null,
					// Enough to book the pack; its other codes stay unsaid.
					unit: unit && { ...unit, codes: [{ code: clean }] },
					device,
					suggestion: null,
					existsInCatalog: true,
				};
			}
			if (device)
				return {
					product: device.product,
					device,
					suggestion: null,
					existsInCatalog: true,
				};
			const [hit] = await searchByGtin(clean);
			return {
				product: null,
				suggestion: hit ? suggestionOf(hit) : null,
				existsInCatalog: false,
			};
		},
		searchProductDatabase: async (
			_: unknown,
			{
				spaceId,
				search,
				includeKnown,
			}: { spaceId: string; search: string; includeKnown: boolean },
			ctx: Context
		) => {
			const user = await requireUser(ctx);
			const ownerKey = await assertCatalogRole(
				ctx,
				spaceId,
				'member',
				true
			);
			const term = search.trim();
			if (term.length < 3 || term.length > 255) return [];
			await withHttpErrors(
				assertRateLimit(ctx.request, 'wcpdSearch', user.id)
			);
			const hits = await searchByName(term);
			if (includeKnown) return hits.map(suggestionOf);
			// Only what the caller sees above in the catalog is left out; a
			// booking by code finds a product hidden from them.
			const known = await ctx.prisma.productCode.findMany({
				where: {
					ownerKey,
					code: { in: hits.map((h) => h.gtin) },
					product: await visibleProductFilter(ctx, ownerKey),
				},
				select: { code: true },
			});
			const codes = new Set(known.map((c) => c.code));
			return hits.filter((h) => !codes.has(h.gtin)).map(suggestionOf);
		},
	},
};
