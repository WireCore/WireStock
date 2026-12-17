import type { Context } from '../context.js';
import { gqlError, requireUser } from '../errors.js';
import { ErrorCodes } from '../../utils/ErrorCodes.js';

const DEFAULTS = { expiryDigest: true, expiryDays: 3 };

export const settingsResolvers = {
	Query: {
		mySettings: async (_: unknown, __: unknown, ctx: Context) => {
			const user = await requireUser(ctx);
			return (
				(await ctx.prisma.userSetting.findUnique({
					where: { userId: user.id },
				})) ?? DEFAULTS
			);
		},
	},
	Mutation: {
		updateMySettings: async (
			_: unknown,
			args: { input: { expiryDigest: boolean; expiryDays: number } },
			ctx: Context
		) => {
			const user = await requireUser(ctx);
			const { expiryDigest, expiryDays } = args.input;
			if (
				!Number.isInteger(expiryDays) ||
				expiryDays < 1 ||
				expiryDays > 30
			)
				throw gqlError(ErrorCodes.VALIDATION, 'Invalid expiryDays');
			return ctx.prisma.userSetting.upsert({
				where: { userId: user.id },
				create: { userId: user.id, expiryDigest, expiryDays },
				update: { expiryDigest, expiryDays },
			});
		},
	},
};
