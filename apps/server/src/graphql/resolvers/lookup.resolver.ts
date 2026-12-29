import {
	findProduct,
	normalizeCode,
	ownerWhere,
} from '../../services/ProductService.js';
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
			const product = await findProduct(
				await visibleProductFilter(ctx, ownerKey),
				byCode
			);
			if (product) {
				const unit = await ctx.prisma.productUnit.findFirst({
					where: {
						productId: product.id,
						codes: { some: { code: clean } },
					},
					include: { codes: { orderBy: { code: 'asc' } } },
				});
				return {
					product,
					unit,
					suggestion: null,
					existsInCatalog: true,
				};
			}
			if (await findProduct(ownerWhere(ownerKey), byCode)) {
				return {
					product: null,
					suggestion: null,
					existsInCatalog: true,
				};
			}
			const [hit] = await searchByGtin(clean);
			return {
				product: null,
				suggestion: hit ? suggestionOf(hit) : null,
				existsInCatalog: false,
			};
		},
		searchProductDatabase: async (
			_: unknown,
			{ spaceId, search }: { spaceId: string; search: string },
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
