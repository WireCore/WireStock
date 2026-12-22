import { env } from '../../lib/env.js';
import { toLocale } from '../../lib/mails.js';
import { requireUser } from '../errors.js';
import type { Context } from '../context.js';

type Parent = { organizationId: string };

export const meResolvers = {
	Query: {
		me: async (_: unknown, __: unknown, ctx: Context) => requireUser(ctx),
	},
	Me: {
		// `wirecloud` mode has no instance admin (`admin.route.ts`).
		isInstanceAdmin: (user: { role?: string | null }) =>
			env.AUTH_MODE !== 'wirecloud' && user.role === 'admin',
		twoFactorEnabled: (user: { twoFactorEnabled?: boolean | null }) =>
			user.twoFactorEnabled === true,
		// The session user carries no plugin columns: read the flag.
		privateAccess: async (user: { id: string }, _: unknown, ctx: Context) =>
			env.AUTH_MODE !== 'wirecloud' ||
			(
				await ctx.prisma.user.findUnique({
					where: { id: user.id },
					select: { privateAccess: true },
				})
			)?.privateAccess === true,
		locale: (user: { locale?: unknown }) => toLocale(user.locale),
		organizations: async (
			user: { id: string },
			_: unknown,
			ctx: Context
		) => {
			const members = await ctx.prisma.member.findMany({
				where: { userId: user.id },
				include: { organization: true },
				orderBy: { createdAt: 'asc' },
			});
			return members.map((m) => ({
				organizationId: m.organizationId,
				userId: user.id,
				organization: m.organization,
				role: m.role,
			}));
		},
	},
	Membership: {
		teams: async (
			parent: Parent & { userId: string },
			_: unknown,
			ctx: Context
		) =>
			(await ctx.loaders.teamsByUser.load(parent.userId)).filter(
				(t) => t.organizationId === parent.organizationId
			),
	},
};
