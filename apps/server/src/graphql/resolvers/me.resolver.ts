import { requireUser } from '../errors.js';
import type { Context } from '../context.js';

type Parent = { organizationId: string };

export const meResolvers = {
	Query: {
		me: async (_: unknown, __: unknown, ctx: Context) => requireUser(ctx),
	},
	Me: {
		isInstanceAdmin: (user: { role?: string | null }) =>
			user.role === 'admin',
		twoFactorEnabled: (user: { twoFactorEnabled?: boolean | null }) =>
			user.twoFactorEnabled === true,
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
			ctx.prisma.team.findMany({
				where: {
					organizationId: parent.organizationId,
					members: { some: { userId: parent.userId } },
				},
				orderBy: { createdAt: 'asc' },
			}),
	},
};
