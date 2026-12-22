import {
	findProduct,
	normalizeCode,
	ownerWhere,
} from '../../services/ProductService.js';
import { assertRateLimit } from '../../lib/rateLimits.js';
import { searchByGtin } from '../../services/WcpdClient.js';
import type { Context } from '../context.js';
import { requireUser, withHttpErrors } from '../errors.js';
import {
	assertCatalogRole,
	visibleProductFilter,
} from '../policies/product.policy.js';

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
				return { product, suggestion: null, existsInCatalog: true };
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
				suggestion: hit
					? {
							name: hit.name,
							manufacturer: hit.manufacturer,
							gtin: hit.gtin,
							wcpdProductId: hit.id,
						}
					: null,
				existsInCatalog: false,
			};
		},
	},
};
