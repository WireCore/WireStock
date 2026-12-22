import type { Prisma, SpaceRole } from '../../generated/prisma/client.js';
import { ErrorCodes } from '../../utils/ErrorCodes.js';
import { assertOwnerWritable } from '../../wirecloud/writable.js';
import { gqlError } from '../errors.js';
import type { Context } from '../context.js';

type PolicyContext = Pick<Context, 'user' | 'prisma'>;

const RANK: Record<SpaceRole, number> = { viewer: 1, member: 2, manager: 3 };

export const isOrgAdmin = (role: string | undefined) =>
	role === 'owner' || role === 'admin';

/// What `roleOf` needs of a space, loaded in the same query as the space.
export const roleSelect = (userId: string) =>
	({
		ownerUserId: true,
		organizationId: true,
		organization: {
			select: {
				members: { where: { userId }, select: { role: true } },
			},
		},
		grants: {
			where: {
				OR: [{ userId }, { team: { members: { some: { userId } } } }],
			},
			select: {
				role: true,
				teamId: true,
				team: { select: { organizationId: true } },
			},
		},
	}) satisfies Prisma.SpaceSelect;

type RoleFacts = Prisma.SpaceGetPayload<{
	select: ReturnType<typeof roleSelect>;
}>;

/// The highest role from ownership, org owner/admin, the user's own grant and
/// the grants of their teams (only teams of the space's organization count).
/// Org spaces are for org members: a user's own grant there counts only while
/// they are a member.
export function roleOf(space: RoleFacts, userId: string): SpaceRole | null {
	if (space.ownerUserId === userId) return 'manager';
	const member = space.organization?.members[0];
	if (isOrgAdmin(member?.role)) return 'manager';
	let best: SpaceRole | null = null;
	for (const grant of space.grants) {
		const counts = grant.teamId
			? grant.team?.organizationId === space.organizationId
			: !space.organizationId || member;
		if (!counts) continue;
		// eslint-disable-next-line security/detect-object-injection -- closed union
		if (!best || RANK[grant.role] > RANK[best]) best = grant.role;
	}
	return best;
}

async function load(ctx: PolicyContext, spaceId: string) {
	if (!ctx.user) return null;
	const space = await ctx.prisma.space.findUnique({
		where: { id: spaceId },
		select: roleSelect(ctx.user.id),
	});
	return space && { space, userId: ctx.user.id };
}

/// The caller's role in the space; null when signed out, unknown or no access
/// (so nobody learns whether the space exists).
export async function spaceRole(
	ctx: PolicyContext,
	spaceId: string
): Promise<SpaceRole | null> {
	const found = await load(ctx, spaceId);
	return found && roleOf(found.space, found.userId);
}

export const canReadSpace = async (ctx: PolicyContext, spaceId: string) =>
	(await spaceRole(ctx, spaceId)) !== null;

export const canBookInSpace = async (ctx: PolicyContext, spaceId: string) =>
	RANK[(await spaceRole(ctx, spaceId)) ?? 'viewer'] >= RANK.member;

export const canManageSpace = async (ctx: PolicyContext, spaceId: string) =>
	(await spaceRole(ctx, spaceId)) === 'manager';

// The rule for every space operation: a space the caller cannot see is
// NOT_FOUND (no existence leak); a visible space with too low a role is
// A-FORBIDDEN. A role above viewer is a write and needs a writable owner
// (WC-SUS); `read` marks the few reads that need a higher role.
export async function assertSpaceRole(
	ctx: PolicyContext,
	spaceId: string,
	needed: SpaceRole,
	read = false
): Promise<void> {
	const role = await spaceRole(ctx, spaceId);
	if (!role) throw gqlError(ErrorCodes.NOT_FOUND);
	// eslint-disable-next-line security/detect-object-injection -- closed union
	if (RANK[role] < RANK[needed]) throw gqlError(ErrorCodes.FORBIDDEN);
	if (needed !== 'viewer' && !read) {
		await assertOwnerWritable(ctx.prisma, spaceId);
	}
}

/// Deleting a space is for its owner: the user of a private space, an org
/// owner/admin for an org space. A manager by grant may not.
export async function assertSpaceOwner(
	ctx: PolicyContext,
	spaceId: string
): Promise<void> {
	const found = await load(ctx, spaceId);
	if (!found || !roleOf(found.space, found.userId)) {
		throw gqlError(ErrorCodes.NOT_FOUND);
	}
	const { space, userId } = found;
	const owner =
		space.ownerUserId === userId ||
		isOrgAdmin(space.organization?.members[0]?.role);
	if (!owner) throw gqlError(ErrorCodes.FORBIDDEN);
	await assertOwnerWritable(ctx.prisma, spaceId);
}

/// Org spaces are created by the organization's owners and admins.
export async function assertOrgAdmin(
	ctx: PolicyContext,
	organizationId: string
): Promise<void> {
	const member = ctx.user
		? await ctx.prisma.member.findUnique({
				where: {
					organizationId_userId: {
						organizationId,
						userId: ctx.user.id,
					},
				},
				select: { role: true },
			})
		: null;
	if (!isOrgAdmin(member?.role)) throw gqlError(ErrorCodes.FORBIDDEN);
}
