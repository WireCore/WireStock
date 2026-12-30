import * as LotService from '../../services/LotService.js';
import { ownerOfSpace } from '../../services/ProductService.js';
import type { Context } from '../context.js';
import { requireUser, withHttpErrors } from '../errors.js';
import { assertLotReadable } from '../policies/lot.policy.js';
import {
	assertProductRole,
	readableSpaceIds,
} from '../policies/product.policy.js';

export const lotResolvers = {
	Query: {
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
};
