import DataLoader from 'dataloader';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { unitsQuery } from '../../services/ProductService.js';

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
		/// The units of products with their codes.
		unitsByProduct: new DataLoader(
			async (productIds: readonly string[]) => {
				const rows = await prisma.productUnit.findMany({
					where: { productId: { in: [...productIds] } },
					...unitsQuery,
				});
				const units = new Map<string, typeof rows>();
				for (const row of rows) {
					const list = units.get(row.productId);
					if (list) list.push(row);
					else units.set(row.productId, [row]);
				}
				return productIds.map((id) => units.get(id) ?? []);
			}
		),
		/// Id and name of users, for the history (never the e-mail).
		userNames: new DataLoader(async (ids: readonly string[]) => {
			const rows = await prisma.user.findMany({
				where: { id: { in: [...ids] } },
				select: { id: true, name: true },
			});
			return ids.map(
				(id) => rows.find((u) => u.id === id) ?? { id, name: '' }
			);
		}),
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
