import type { SpaceRole } from '../../generated/prisma/client.js';
import type { InSpace as Key } from '../../services/MinStockService.js';
import * as OrderService from '../../services/OrderService.js';
import * as ReceiptService from '../../services/ReceiptService.js';
import type { Context } from '../context.js';
import { requireUser, withHttpErrors } from '../errors.js';
import { assertOrder, assertOrders } from '../policies/order.policy.js';
import { visibleProductFilter } from '../policies/product.policy.js';

type InSpace = { spaceId: string };
type Line = OrderService.OrderView['lines'][number];

const nameOf = (id: string | null, ctx: Context) =>
	id ? ctx.loaders.userNames.load(id) : null;

/// The caller as the service asks for them.
async function callerFor(ctx: Context, spaceId: string, needed: SpaceRole) {
	const { id: userId } = await requireUser(ctx);
	const access = await assertOrders(ctx, spaceId, needed);
	return {
		...access,
		userId,
		spaceId,
		visible: await visibleProductFilter(ctx, access.ownerKey),
	};
}

export const orderResolvers = {
	PurchaseOrder: {
		createdBy: (o: OrderService.OrderView, _: unknown, ctx: Context) =>
			nameOf(o.createdById, ctx),
		orderedBy: (o: OrderService.OrderView, _: unknown, ctx: Context) =>
			nameOf(o.orderedById, ctx),
		cancelledBy: (o: OrderService.OrderView, _: unknown, ctx: Context) =>
			nameOf(o.cancelledById, ctx),
		/// The lines need the space for the product the caller sees.
		lines: (o: OrderService.OrderView) =>
			o.lines.map((line) => ({
				...line,
				spaceId: o.spaceId,
				goesTo: o.location?.deletedAt ? null : o.locationId,
			})),
		receipts: (o: OrderService.OrderView, _: unknown, ctx: Context) =>
			ctx.loaders.receiptsByOrder.load(o.id),
		closings: (o: OrderService.OrderView, _: unknown, ctx: Context) =>
			ctx.loaders.closingsByOrder.load(o.id),
	},
	OrderClosing: {
		user: (c: ReceiptService.Closing, _: unknown, ctx: Context) =>
			nameOf(c.userId, ctx),
	},
	GoodsReceipt: {
		user: (r: ReceiptService.Receipt, _: unknown, ctx: Context) =>
			nameOf(r.userId, ctx),
	},
	PurchaseOrderLine: {
		product: (
			{ spaceId, productId }: Line & InSpace,
			_: unknown,
			ctx: Context
		) => ctx.loaders.visibleProduct.load({ spaceId, productId }),
		suggestedLocationId: (
			{
				spaceId,
				productId,
				goesTo,
			}: Line & InSpace & { goesTo: string | null },
			_: unknown,
			ctx: Context
		) => goesTo ?? ctx.loaders.usualLocation.load({ spaceId, productId }),
	},
	Space: {
		hasOrders: ({ id }: { id: string }) => OrderService.hasOrders(id),
	},
	LowStock: {
		inDrafts: (
			{ spaceId, product }: InSpace & { product: { id: string } },
			_: unknown,
			ctx: Context
		) => ctx.loaders.inDrafts.load({ spaceId, productId: product.id }),
		preferredSupplier: (
			{ spaceId, product }: InSpace & { product: { id: string } },
			_: unknown,
			ctx: Context
		) =>
			ctx.loaders.preferredSupplier.load({
				spaceId,
				productId: product.id,
			} satisfies Key),
	},
	Query: {
		orders: async (
			_: unknown,
			{
				spaceId,
				...args
			}: InSpace & Parameters<typeof OrderService.listOrders>[2],
			ctx: Context
		) => {
			await requireUser(ctx);
			const { prices } = await assertOrders(ctx, spaceId, 'viewer');
			return withHttpErrors(
				OrderService.listOrders(spaceId, prices, args)
			);
		},
		order: async (
			_: unknown,
			{ spaceId, id }: InSpace & { id: string },
			ctx: Context
		) => {
			await requireUser(ctx);
			return (await assertOrder(ctx, spaceId, id, 'viewer')).order;
		},
	},
	Mutation: {
		createOrder: async (
			_: unknown,
			args: InSpace & {
				input: Parameters<typeof OrderService.createOrder>[1];
				place: boolean;
			},
			ctx: Context
		) =>
			withHttpErrors(
				OrderService.createOrder(
					await callerFor(ctx, args.spaceId, 'member'),
					args.input,
					args.place
				)
			),
		updateOrder: async (
			_: unknown,
			args: InSpace & {
				id: string;
				input: Parameters<typeof OrderService.updateOrder>[2];
				place: boolean;
			},
			ctx: Context
		) =>
			withHttpErrors(
				OrderService.updateOrder(
					await callerFor(ctx, args.spaceId, 'member'),
					args.id,
					args.input,
					args.place
				)
			),
		deleteOrder: async (
			_: unknown,
			args: InSpace & { id: string; revision: number },
			ctx: Context
		) =>
			withHttpErrors(
				OrderService.deleteOrder(
					await callerFor(ctx, args.spaceId, 'member'),
					args.id,
					args.revision
				)
			),
		cancelOrder: async (
			_: unknown,
			args: InSpace & { id: string; revision: number },
			ctx: Context
		) =>
			withHttpErrors(
				OrderService.cancelOrder(
					await callerFor(ctx, args.spaceId, 'manager'),
					args.id,
					args.revision
				)
			),
		receiveOrder: async (
			_: unknown,
			args: InSpace & { id: string; input: ReceiptService.ReceiveInput },
			ctx: Context
		) =>
			withHttpErrors(
				ReceiptService.receiveOrder(
					await callerFor(ctx, args.spaceId, 'member'),
					args.id,
					args.input
				)
			),
		closeOrderLines: async (
			_: unknown,
			args: InSpace & {
				id: string;
				revision: number;
				lineIds?: string[] | null;
				closed: boolean;
			},
			ctx: Context
		) =>
			withHttpErrors(
				ReceiptService.closeOrderLines(
					await callerFor(ctx, args.spaceId, 'member'),
					args.id,
					args.revision,
					args.lineIds,
					args.closed
				)
			),
	},
};
