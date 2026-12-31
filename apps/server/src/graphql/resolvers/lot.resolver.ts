import * as LotService from '../../services/LotService.js';
import { ownerOfSpace } from '../../services/ProductService.js';
import { ErrorCodes } from '../../utils/ErrorCodes.js';
import type { Context } from '../context.js';
import { gqlError, requireUser, withHttpErrors } from '../errors.js';
import { assertLotReadable } from '../policies/lot.policy.js';
import {
	assertCatalogRole,
	assertProductRole,
	readableSpaceIds,
	visibleProductFilter,
} from '../policies/product.policy.js';

/// The device by the id of its lot or NOT_FOUND, with the lot itself.
async function deviceOf(
	ctx: Context,
	{ spaceId, lotId }: { spaceId: string; lotId: string }
) {
	const { lot, spaces } = await assertLotReadable(ctx, spaceId, lotId);
	const device = await LotService.getDevice(
		lot.id,
		spaces.map((s) => s.id)
	);
	if (!device) throw gqlError(ErrorCodes.NOT_FOUND);
	return { lot, device };
}

export const lotResolvers = {
	Query: {
		devices: async (
			_: unknown,
			args: {
				spaceId: string;
				productId?: string | null;
				search?: string | null;
				codes?: string[] | null;
				take: number;
			},
			ctx: Context
		) => {
			await requireUser(ctx);
			const ownerKey = await assertCatalogRole(
				ctx,
				args.spaceId,
				'viewer'
			);
			const productId =
				args.productId &&
				(
					await assertProductRole(
						ctx,
						args.spaceId,
						args.productId,
						'viewer'
					)
				).id;
			return withHttpErrors(
				LotService.listDevices({
					...args,
					productId,
					visible: await visibleProductFilter(ctx, ownerKey),
					spaceIds: await readableSpaceIds(ctx, ownerKey),
				})
			);
		},
		device: async (
			_: unknown,
			args: { spaceId: string; lotId: string },
			ctx: Context
		) => {
			await requireUser(ctx);
			return (await deviceOf(ctx, args)).device;
		},
		lots: async (
			_: unknown,
			args: {
				spaceId: string;
				productId: string;
				search?: string | null;
				take: number;
			},
			ctx: Context
		) => {
			await requireUser(ctx);
			const { spaceId } = args;
			const { id: productId } = await assertProductRole(
				ctx,
				spaceId,
				args.productId,
				'viewer'
			);
			const spaceIds = await readableSpaceIds(
				ctx,
				await ownerOfSpace(spaceId)
			);
			return withHttpErrors(
				LotService.listLots({ ...args, productId, spaceIds })
			);
		},
		lotTrace: async (
			_: unknown,
			{ spaceId, lotId }: { spaceId: string; lotId: string },
			ctx: Context
		) => {
			await requireUser(ctx);
			return LotService.lotTrace(
				await assertLotReadable(ctx, spaceId, lotId)
			);
		},
	},
	Mutation: {
		renameDevice: async (
			_: unknown,
			{ code, ...args }: { spaceId: string; lotId: string; code: string },
			ctx: Context
		) => {
			const { id: userId } = await requireUser(ctx);
			const { spaceId } = args;
			await assertCatalogRole(ctx, spaceId, 'manager');
			const { lot } = await deviceOf(ctx, args);
			await withHttpErrors(
				LotService.renameDevice({ userId, spaceId }, lot, code)
			);
			return (await deviceOf(ctx, args)).device;
		},
	},
};
