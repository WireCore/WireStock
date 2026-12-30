import { assertRateLimit } from '../../lib/rateLimits.js';
import * as LabelService from '../../services/LabelService.js';
import type { Context } from '../context.js';
import { requireUser, withHttpErrors } from '../errors.js';

type Kind = LabelService.LabelKind;

export const labelResolvers = {
	Query: {
		labelTarget: async (
			_: unknown,
			{ kind, code }: { kind: Kind; code: string },
			ctx: Context
		) => {
			const user = await requireUser(ctx);
			await withHttpErrors(
				assertRateLimit(ctx.request, 'label', user.id)
			);
			return LabelService.labelTarget({ ...ctx, user }, kind, code);
		},
	},
	Mutation: {
		labels: async (
			_: unknown,
			args: {
				spaceId: string;
				kind: Kind;
				ids: string[];
				first?: number | null;
			},
			ctx: Context
		) => {
			const user = await requireUser(ctx);
			await withHttpErrors(
				assertRateLimit(ctx.request, 'label', user.id)
			);
			return withHttpErrors(
				LabelService.labels(
					ctx,
					args.spaceId,
					args.kind,
					args.ids,
					args.first ?? undefined
				)
			);
		},
	},
};
