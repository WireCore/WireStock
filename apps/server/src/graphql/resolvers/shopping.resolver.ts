import type { ShoppingItem } from '../../generated/prisma/client.js';
import * as MinStockService from '../../services/MinStockService.js';
import * as ShoppingService from '../../services/ShoppingService.js';
import type { Context } from '../context.js';
import { gqlError, requireUser, withHttpErrors } from '../errors.js';
import { assertProductRole } from '../policies/product.policy.js';
import { assertSpaceRole } from '../policies/space.policy.js';
import { ErrorCodes } from '../../utils/ErrorCodes.js';

/// The item, for a caller who is a member of its space; unknown ones and
/// those of spaces the caller cannot read are both NOT_FOUND. So is a line that
/// went by itself, except for a check-off (`removed`).
async function itemFor(ctx: Context, id: string, removed = false) {
	await requireUser(ctx);
	const item = await ShoppingService.findItem(id);
	if (!item || (item.removedAt && !removed)) {
		throw gqlError(ErrorCodes.NOT_FOUND);
	}
	await assertSpaceRole(ctx, item.spaceId, 'member');
	return item;
}

/// What the stock says about an automatic entry; null for a manual one.
const levelOf = async (item: ShoppingItem, ctx: Context) =>
	item.source !== 'manual' && item.productId
		? ctx.loaders.stockLevel.load({
				spaceId: item.spaceId,
				productId: item.productId,
			})
		: null;

export const shoppingResolvers = {
	ShoppingItem: {
		/// As `product(id)`: only a product the caller may see in the catalog.
		product: (
			{ spaceId, productId }: ShoppingItem,
			_: unknown,
			ctx: Context
		) =>
			productId
				? ctx.loaders.visibleProduct.load({ spaceId, productId })
				: null,
		onHand: async (item: ShoppingItem, _: unknown, ctx: Context) =>
			(await levelOf(item, ctx))?.onHand ?? null,
		minQuantity: async (item: ShoppingItem, _: unknown, ctx: Context) =>
			(await levelOf(item, ctx))?.minQuantity ?? null,
		onOrder: async (
			{ spaceId, productId }: ShoppingItem,
			_: unknown,
			ctx: Context
		) => {
			const amount =
				productId &&
				(await ctx.loaders.onOrder.load({ spaceId, productId }));
			return amount && amount.gt(0) ? amount : null;
		},
	},
	Query: {
		shoppingList: async (
			_: unknown,
			args: { spaceId: string; includeChecked: boolean },
			ctx: Context
		) => {
			await requireUser(ctx);
			await assertSpaceRole(ctx, args.spaceId, 'viewer');
			return ShoppingService.list(args.spaceId, args.includeChecked);
		},
	},
	Mutation: {
		addShoppingItem: async (
			_: unknown,
			{ input }: { input: ShoppingService.AddInput },
			ctx: Context
		) => {
			await requireUser(ctx);
			await assertSpaceRole(ctx, input.spaceId, 'member');
			// Another catalog is a VALIDATION; one of this catalog the caller
			// does not see is NOT_FOUND.
			if (input.productId) {
				await withHttpErrors(
					ShoppingService.assertCatalogProduct(
						input.spaceId,
						input.productId
					)
				);
				await assertProductRole(
					ctx,
					input.spaceId,
					input.productId,
					'member',
					true
				);
			}
			return withHttpErrors(ShoppingService.add(ctx, input));
		},
		updateShoppingItem: async (
			_: unknown,
			{
				id,
				input,
			}: {
				id: string;
				input: Parameters<typeof ShoppingService.update>[1];
			},
			ctx: Context
		) => {
			const item = await itemFor(ctx, id);
			return withHttpErrors(ShoppingService.update(item, input));
		},
		removeShoppingItem: async (
			_: unknown,
			{ id, ordered }: { id: string; ordered: boolean },
			ctx: Context
		) =>
			ShoppingService.remove(
				await itemFor(ctx, id),
				ordered ? ctx.user!.id : undefined
			),
		checkShoppingItem: async (
			_: unknown,
			{
				input,
			}: {
				input: {
					id: string;
					receive?: Parameters<typeof ShoppingService.check>[2];
				};
			},
			ctx: Context
		) => {
			const item = await itemFor(ctx, input.id, true);
			return withHttpErrors(
				ShoppingService.check(ctx, item, input.receive)
			);
		},
		uncheckShoppingItem: async (
			_: unknown,
			{ id }: { id: string },
			ctx: Context
		) =>
			withHttpErrors(
				ShoppingService.uncheck(ctx, await itemFor(ctx, id))
			),
		markAlmostEmpty: async (
			_: unknown,
			{ spaceId, productId }: MinStockService.InSpace,
			ctx: Context
		) => {
			const user = await requireUser(ctx);
			const product = await assertProductRole(
				ctx,
				spaceId,
				productId,
				'member',
				true
			);
			return withHttpErrors(
				MinStockService.markAlmostEmpty(user.id, spaceId, product)
			);
		},
		clearCheckedShoppingItems: async (
			_: unknown,
			{ spaceId }: { spaceId: string },
			ctx: Context
		) => {
			await requireUser(ctx);
			await assertSpaceRole(ctx, spaceId, 'member');
			return ShoppingService.clearChecked(spaceId);
		},
	},
};
