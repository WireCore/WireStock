import * as ValuationService from '../../services/ValuationService.js';
import { ErrorCodes } from '../../utils/ErrorCodes.js';
import type { Context } from '../context.js';
import { gqlError, requireUser, withHttpErrors } from '../errors.js';
import {
	assertCatalogRole,
	visibleProductFilter,
} from '../policies/product.policy.js';
import { assertValuation } from '../policies/valuation.policy.js';

type InSpace = { spaceId: string };
type OfProduct = InSpace & { productId: string };
type Page = { take: number; skip: number };
type Prices = Awaited<ReturnType<typeof ValuationService.priceHistory>>;
type Average = { average: Prices['average'] };

const averagePrice = ({ average }: Average) => average;

/// A product of the catalog, for a manager with the module on. Deleted ones have
/// a history too, and lines on past days.
async function assertPriced(
	ctx: Context,
	{ spaceId, productId }: OfProduct,
	read = false
) {
	const user = await requireUser(ctx);
	await assertValuation(ctx, spaceId, read);
	const ownerKey = await assertCatalogRole(ctx, spaceId, 'manager', read);
	const visible = await visibleProductFilter(ctx, ownerKey);
	const product = await ctx.prisma.product.findFirst({
		where: {
			id: productId,
			// The bookings of a merged one are with the kept one.
			...(read
				? { OR: [visible, { mergedInto: { is: visible } }] }
				: { AND: [visible, { deletedAt: null }] }),
		},
		select: { deletedAt: true, mergedIntoId: true },
	});
	if (!product) throw gqlError(ErrorCodes.NOT_FOUND);
	const kept =
		product.mergedIntoId &&
		(await ctx.prisma.product.findFirst({
			where: { AND: [visible, { id: product.mergedIntoId }] },
			select: { name: true },
		}));
	return {
		by: { userId: user.id, spaceId },
		gone:
			product.deletedAt && (product.mergedIntoId ? 'merged' : 'deleted'),
		keptName: kept ? kept.name : null,
	};
}

export const valuationResolvers = {
	StockValueLine: { averagePrice },
	ProductPrices: { averagePrice },
	PriceStep: {
		averagePrice,
		kind: ({ type }: { type: string }) => type,
		user: ({ userId }: { userId: string }, _: unknown, ctx: Context) =>
			ctx.loaders.userNames.load(userId),
	},
	Query: {
		stockValue: async (
			_: unknown,
			{
				spaceId,
				...args
			}: InSpace & Parameters<typeof ValuationService.stockValuePage>[1],
			ctx: Context
		) => {
			await requireUser(ctx);
			await assertValuation(ctx, spaceId, true);
			return withHttpErrors(
				ValuationService.stockValuePage(spaceId, args)
			);
		},
		productPrices: async (
			_: unknown,
			{ take, skip, ...of }: OfProduct & Page,
			ctx: Context
		) => {
			const { gone, keptName } = await assertPriced(ctx, of, true);
			const history = await withHttpErrors(
				ValuationService.priceHistory(of.spaceId, of.productId, {
					take,
					skip,
				})
			);
			return { ...history, gone, keptName };
		},
	},
	Mutation: {
		setStartingPrice: async (
			_: unknown,
			{ price, ...of }: OfProduct & { price: string },
			ctx: Context
		) => {
			const { by } = await assertPriced(ctx, of);
			return withHttpErrors(
				ValuationService.setPrice(by, of.productId, { price })
			);
		},
		correctPrice: async (
			_: unknown,
			{
				price,
				note,
				averagePrice: average,
				...of
			}: OfProduct & {
				price: string;
				note: string;
				averagePrice: string;
			},
			ctx: Context
		) => {
			const { by } = await assertPriced(ctx, of);
			return withHttpErrors(
				ValuationService.setPrice(by, of.productId, {
					price,
					correct: { note, average },
				})
			);
		},
	},
};
