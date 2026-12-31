import { concernsDevices } from '../../services/AssignmentService.js';
import type { Context } from '../context.js';
import { gqlError, requireUser } from '../errors.js';
import { ErrorCodes } from '../../utils/ErrorCodes.js';

const DEFAULTS = { expiryDigest: true, expiryDays: 3 };

export const settingsResolvers = {
	UserSettings: {
		overdueDevices: async (_: unknown, __: unknown, ctx: Context) =>
			concernsDevices((await requireUser(ctx)).id),
	},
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
			// One statement: parallel changes make an upsert fail.
			await ctx.prisma.$executeRaw`
				INSERT INTO UserSetting (userId, expiryDigest, expiryDays)
				VALUES (${user.id}, ${expiryDigest}, ${expiryDays})
				ON DUPLICATE KEY UPDATE
					expiryDigest = ${expiryDigest}, expiryDays = ${expiryDays}`;
			return { expiryDigest, expiryDays };
		},
	},
};
