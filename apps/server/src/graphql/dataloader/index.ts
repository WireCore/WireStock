import DataLoader from 'dataloader';
import type { PrismaClient } from '../../generated/prisma/client.js';

/// The DataLoaders of one request; every resolver that would query per parent
/// goes through one of them.
export function createLoaders(prisma: PrismaClient) {
	return {
		/// The live locations of a space, so path and children cost one query.
		locationsBySpace: new DataLoader(
			async (spaceIds: readonly string[]) => {
				const rows = await prisma.location.findMany({
					where: { spaceId: { in: [...spaceIds] }, deletedAt: null },
					orderBy: [{ name: 'asc' }, { createdAt: 'asc' }],
				});
				return spaceIds.map((id) =>
					rows.filter((l) => l.spaceId === id)
				);
			}
		),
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
