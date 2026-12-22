import type { Prisma } from '../generated/prisma/client.js';

/// Takes the person's access to these organisations (`VERTRAG.md` 7: events
/// take access, never data): the memberships, the team memberships in their
/// teams and the direct grants on their spaces. Organisations, teams, spaces
/// and everything in them stay. Shared by the sign-in and the events.
export async function removeAccess(
	tx: Prisma.TransactionClient,
	userId: string,
	organizationIds: string[]
): Promise<void> {
	if (organizationIds.length === 0) return;
	const organizationId = { in: organizationIds };
	await tx.member.deleteMany({ where: { userId, organizationId } });
	await tx.spaceGrant.deleteMany({
		where: { userId, space: { organizationId } },
	});
	const teams = (
		await tx.teamMember.findMany({
			where: { userId, team: { organizationId } },
			select: { teamId: true },
		})
	).map((row) => row.teamId);
	await removeTeamMembers(tx, userId, teams);
}

/// Removes the person from these teams and recounts them (better-auth's
/// `memberCount`).
export async function removeTeamMembers(
	tx: Prisma.TransactionClient,
	userId: string,
	teamIds: string[]
): Promise<void> {
	if (teamIds.length === 0) return;
	await tx.teamMember.deleteMany({
		where: { userId, teamId: { in: teamIds } },
	});
	for (const id of teamIds) {
		await tx.team.update({
			where: { id },
			data: {
				memberCount: await tx.teamMember.count({
					where: { teamId: id },
				}),
			},
		});
	}
}
