import * as ChangeService from '../../services/ChangeService.js';
import * as HistoryService from '../../services/HistoryService.js';
import {
	completeFromWcpd,
	ownerOfSpace,
} from '../../services/ProductService.js';
import * as MinStockService from '../../services/MinStockService.js';
import * as StockService from '../../services/StockService.js';
import type { Context } from '../context.js';
import { requireUser, withHttpErrors } from '../errors.js';
import {
	assertCatalogRole,
	assertProductRole,
	readableSpaceIds,
	visibleProducts,
} from '../policies/product.policy.js';
import { assertSpaceRole } from '../policies/space.policy.js';
import { assertBookingRole } from '../policies/stock.policy.js';

type InSpace = { spaceId: string };

const lot = (
	of: { lotId?: string | null },
	_: unknown,
	ctx: Pick<Context, 'loaders'>
) => (of.lotId ? ctx.loaders.lots.load(of.lotId) : null);

export const stockResolvers = {
	StockItem: { lot },
	StockPart: { lot },
	Movement: {
		lot,
		parts: StockService.partsOf,
		user: (m: { userId: string }, _: unknown, ctx: Context) =>
			ctx.loaders.userNames.load(m.userId),
		assignment: (
			m: { id: string; type: string },
			_: unknown,
			ctx: Context
		) =>
			m.type === 'issue' || m.type === 'return'
				? ctx.loaders.assignmentByMovement.load(m.id)
				: null,
		receipt: ({ receipt }: StockService.BookedMovement) =>
			receipt && {
				id: receipt.id,
				deliveryNote: receipt.deliveryNote,
				orderId: receipt.orderId,
				orderNumber: receipt.order.number,
				supplierName: receipt.order.supplierName,
			},
		unitPrice: async (
			m: StockService.BookedMovement,
			_: unknown,
			ctx: Context
		) =>
			m.unitPrice && (await ctx.loaders.seesPricesOf.load(m.spaceId))
				? m.unitPrice
				: null,
	},
	Query: {
		stock: async (
			_: unknown,
			args: InSpace & Parameters<typeof StockService.listStock>[1],
			ctx: Context
		) => {
			await requireUser(ctx);
			await assertSpaceRole(ctx, args.spaceId, 'viewer');
			return withHttpErrors(StockService.listStock(args.spaceId, args));
		},
		stockTotals: async (
			_: unknown,
			{ spaceId, search }: InSpace & { search?: string | null },
			ctx: Context
		) => {
			await requireUser(ctx);
			await assertSpaceRole(ctx, spaceId, 'viewer');
			return StockService.stockTotals(spaceId, search);
		},
		withdrawalPlan: async (
			_: unknown,
			args: Parameters<typeof StockService.withdrawalPlan>[0],
			ctx: Context
		) => {
			await requireUser(ctx);
			const { id: productId } = await assertProductRole(
				ctx,
				args.spaceId,
				args.productId,
				'viewer',
				true
			);
			return withHttpErrors(
				StockService.withdrawalPlan({ ...args, productId })
			);
		},
		lowStock: async (_: unknown, { spaceId }: InSpace, ctx: Context) => {
			await requireUser(ctx);
			await assertSpaceRole(ctx, spaceId, 'viewer');
			return MinStockService.lowStock(spaceId);
		},
		movements: async (
			_: unknown,
			args: InSpace & Parameters<typeof HistoryService.listMovements>[1],
			ctx: Context
		) => {
			await requireUser(ctx);
			await assertSpaceRole(ctx, args.spaceId, 'viewer');
			return withHttpErrors(
				HistoryService.listMovements(args.spaceId, args)
			);
		},
		movementUsers: async (
			_: unknown,
			{ spaceId }: InSpace,
			ctx: Context
		) => {
			await requireUser(ctx);
			await assertSpaceRole(ctx, spaceId, 'viewer');
			return HistoryService.movementUsers(spaceId);
		},
		movementProducts: async (
			_: unknown,
			{
				spaceId,
				...args
			}: InSpace & Parameters<typeof HistoryService.movementProducts>[1],
			ctx: Context
		) => {
			await requireUser(ctx);
			await assertSpaceRole(ctx, spaceId, 'viewer');
			return withHttpErrors(
				HistoryService.movementProducts(spaceId, args)
			);
		},
		movementProjects: async (
			_: unknown,
			{
				spaceId,
				...args
			}: InSpace & Parameters<typeof HistoryService.movementProjects>[1],
			ctx: Context
		) => {
			await requireUser(ctx);
			await assertSpaceRole(ctx, spaceId, 'viewer');
			return withHttpErrors(
				HistoryService.movementProjects(spaceId, args)
			);
		},
		changes: async (
			_: unknown,
			{
				spaceId,
				since,
				movements,
			}: InSpace & { since?: string | null; movements: boolean },
			ctx: Context
		) => {
			await requireUser(ctx);
			const ownerKey = await assertCatalogRole(ctx, spaceId, 'viewer');
			return withHttpErrors(
				ChangeService.changes(
					{
						ownerKey,
						visible: await visibleProducts(ctx, ownerKey),
						spaceIds: await readableSpaceIds(ctx, ownerKey),
					},
					spaceId,
					since,
					movements
				)
			);
		},
	},
	Mutation: {
		moveStock: async (
			_: unknown,
			{ input }: { input: Parameters<typeof StockService.moveStock>[1] },
			ctx: Context
		) => {
			await requireUser(ctx);
			await assertSpaceRole(ctx, input.spaceId, 'member');
			return withHttpErrors(StockService.moveStock(ctx, input));
		},
		book: async (
			_: unknown,
			{ input }: { input: StockService.BookingInput },
			ctx: Context
		) => {
			const user = await requireUser(ctx);
			await assertBookingRole(ctx, input);
			const result = await withHttpErrors(StockService.book(ctx, input));
			// A scanned code with a name may just have created its product.
			if (input.code && input.productName) {
				await completeFromWcpd(
					await ownerOfSpace(input.spaceId),
					user.id,
					input.code
				);
			}
			return result;
		},
	},
};
