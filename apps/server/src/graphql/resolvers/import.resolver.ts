import { assertRateLimit } from '../../lib/rateLimits.js';
import * as ImportService from '../../services/ImportService.js';
import type { Context } from '../context.js';
import { requireUser, withHttpErrors } from '../errors.js';
import {
	assertCatalogRole,
	canSeePrices,
	showsValues,
	visibleProductFilter,
} from '../policies/product.policy.js';
import { canManageSpace } from '../policies/space.policy.js';

/// Booking is for members; the service refuses what needs a manager per line.
async function importer(ctx: Context, spaceId: string) {
	const user = await requireUser(ctx);
	const ownerKey = await assertCatalogRole(ctx, spaceId, 'member');
	return {
		userId: user.id,
		ownerKey,
		manager: await canManageSpace(ctx, spaceId),
		visible: await visibleProductFilter(ctx, ownerKey),
		noPrices: await noPrices(ctx, ownerKey, spaceId),
	};
}

const noPrices = async (
	...[ctx, ownerKey, spaceId]: Parameters<typeof showsValues>
): Promise<ImportService.NoPrices | null> =>
	(await showsValues(ctx, ownerKey, spaceId))
		? null
		: (await canSeePrices(ctx, ownerKey))
			? 'MODULE'
			: 'RIGHT';

export const importResolvers = {
	Query: {
		importPreview: async (
			_: unknown,
			args: Parameters<typeof ImportService.importPreview>[1],
			ctx: Context
		) => {
			const user = await requireUser(ctx);
			await withHttpErrors(
				assertRateLimit(ctx.request, 'importPreview', user.id)
			);
			return withHttpErrors(
				ImportService.importPreview(
					await importer(ctx, args.spaceId),
					args
				)
			);
		},
	},
	Mutation: {
		importRows: async (
			_: unknown,
			{
				input,
			}: { input: Parameters<typeof ImportService.importRows>[1] },
			ctx: Context
		) =>
			withHttpErrors(
				ImportService.importRows(
					await importer(ctx, input.spaceId),
					input
				)
			),
	},
};
