import DataLoader from 'dataloader';
import type { PrismaClient } from '../../generated/prisma/client.js';

/// The DataLoaders of one request; every resolver that would query per parent
/// goes through one of them.
export function createLoaders(prisma: PrismaClient) {
	return {
		/// All teams of a user (across organisations), oldest first.
		teamsByUser: new DataLoader(async (userIds: readonly string[]) => {
			const rows = await prisma.teamMember.findMany({
				where: { userId: { in: [...userIds] } },
				include: { team: true },
			});
			const teams = rows
				.map((r) => ({ userId: r.userId, team: r.team }))
				.sort(
					(a, b) =>
						a.team.createdAt.getTime() - b.team.createdAt.getTime()
				);
			return userIds.map((id) =>
				teams.filter((t) => t.userId === id).map((t) => t.team)
			);
		}),
	};
}

export type Loaders = ReturnType<typeof createLoaders>;
