import prisma from '../database.js';
import type {
	Prisma,
	SpaceMode,
	SpaceRole,
} from '../generated/prisma/client.js';
import { roleOf, roleSelect } from '../graphql/policies/space.policy.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';
import { env } from '../lib/env.js';
import { changed, record, spaceScope } from './AuditService.js';
import { createSpaceInvite, recordInvite } from './InviteService.js';
import { withinLimit } from './LimitService.js';
import { syncMinStock, underBookingLocks } from './MinStockService.js';
import { lockCatalog, ownerOfSpace } from './ProductService.js';
import { isEmail } from '../utils/email.js';
import { nextModules, withModules } from './modules.js';

/// The modules a new space starts with.
export const DEFAULT_MODULES: Record<SpaceMode, string[]> = {
	household: ['expiry', 'shopping'],
	business: ['shopping', 'minStock', 'units', 'inventory'],
};

function invalid(message: string, reason?: string): never {
	throw Object.assign(new HttpError(400, ErrorCodes.VALIDATION, reason), {
		message,
	});
}

/// A space with its owner's name and what decides the caller's role.
function spaceSelect(userId: string) {
	const role = roleSelect(userId);
	return {
		...role,
		id: true,
		name: true,
		mode: true,
		modules: true,
		timezone: true,
		ownerUser: { select: { id: true, name: true } },
		organization: {
			select: { id: true, name: true, ...role.organization.select },
		},
	} satisfies Prisma.SpaceSelect;
}

type Loaded = Prisma.SpaceGetPayload<{
	select: ReturnType<typeof spaceSelect>;
}>;

/// The GraphQL shape; null when the caller has no role.
function toSpace(
	space: Awaited<ReturnType<typeof withModules<Loaded>>>[number],
	userId: string
) {
	const myRole = roleOf(space, userId);
	if (!myRole) return null;
	const owner = space.organization
		? { kind: 'organization', ...space.organization }
		: { kind: 'user', ...space.ownerUser };
	return {
		id: space.id,
		name: space.name,
		mode: space.mode,
		modules: space.modules,
		lockedModules: space.lockedModules,
		pausedModules: space.pausedModules,
		timezone: space.timezone,
		owner: { kind: owner.kind, id: owner.id, name: owner.name },
		myRole,
	};
}

export type SpaceView = NonNullable<ReturnType<typeof toSpace>>;

/// A grant to the user directly or to one of their teams.
const grantedTo = (userId: string) => ({
	grants: {
		some: {
			OR: [{ userId }, { team: { members: { some: { userId } } } }],
		},
	},
});

/// Without `organizationId` the caller's private spaces and those shared with
/// them; with it the spaces of that organization the caller may see.
export async function listSpaces(userId: string, organizationId?: string) {
	const where: Prisma.SpaceWhereInput = organizationId
		? {
				organizationId,
				OR: [
					{
						organization: {
							members: {
								some: {
									userId,
									role: { in: ['owner', 'admin'] },
								},
							},
						},
					},
					grantedTo(userId),
				],
			}
		: { OR: [{ ownerUserId: userId }, grantedTo(userId)] };
	const spaces = await prisma.space.findMany({
		where,
		select: spaceSelect(userId),
		orderBy: { createdAt: 'asc' },
	});
	// roleOf has the final word (e.g. a team grant of another organization).
	return (await withModules(prisma, spaces)).flatMap(
		(s) => toSpace(s, userId) ?? []
	);
}

/// Every space the caller has a role in, private or of an organization.
export async function allSpaces(userId: string) {
	const spaces = await prisma.space.findMany({
		where: {
			OR: [
				{ ownerUserId: userId },
				{ organization: { members: { some: { userId } } } },
				grantedTo(userId),
			],
		},
		select: spaceSelect(userId),
	});
	return (await withModules(prisma, spaces)).flatMap(
		(s) => toSpace(s, userId) ?? []
	);
}

/// The spaces of these ids the caller has a role in, in the order of the ids.
export async function getSpaces(userId: string, ids: string[]) {
	const spaces = await prisma.space.findMany({
		where: { id: { in: ids } },
		select: spaceSelect(userId),
	});
	const byId = new Map(
		(await withModules(prisma, spaces)).map((s) => [s.id, s])
	);
	return ids.flatMap((id) => {
		const space = byId.get(id);
		return (space && toSpace(space, userId)) ?? [];
	});
}

export async function getSpace(
	userId: string,
	id: string
): Promise<SpaceView | null> {
	return (await getSpaces(userId, [id]))[0] ?? null;
}

function checkName(name: string): string {
	const trimmed = name.trim();
	if (!trimmed || trimmed.length > 255) invalid('invalid name');
	return trimmed;
}

const recordSpace = (
	tx: Prisma.TransactionClient,
	userId: string,
	{ id, name }: { id: string; name: string },
	change: {
		action: string;
		before?: Record<string, unknown>;
		after?: Record<string, unknown>;
	}
) =>
	record(
		tx,
		spaceScope(id),
		{ userId },
		{ area: 'settings', kind: 'space', id, name, ...change }
	);

/// Exactly one owner: the organization when given (the caller checked it is
/// an owner/admin there), otherwise the user.
export async function createSpace(
	userId: string,
	input: { name: string; mode: SpaceMode; organizationId?: string | null },
	/// Checks the WireCloud plan limit (the migration does not).
	limited = false
) {
	const data = {
		name: checkName(input.name),
		mode: input.mode,
		modules: DEFAULT_MODULES[input.mode],
		...(input.organizationId
			? { organizationId: input.organizationId }
			: { ownerUserId: userId }),
	};
	const create = async (tx: Prisma.TransactionClient) => {
		const created = await tx.space.create({ data });
		await recordSpace(tx, userId, created, { action: 'create' });
		return created;
	};
	const space = limited
		? await withinLimit(
				input.organizationId
					? `o:${input.organizationId}`
					: `u:${userId}`,
				{ key: 'spaces' },
				create
			)
		: await prisma.$transaction(create);
	return (await getSpace(userId, space.id)) as SpaceView;
}

/// The accounts with a role in the space, by name.
export async function peopleOf(db: Prisma.TransactionClient, spaceId: string) {
	const user = { select: { id: true, name: true } };
	const { ownerUser, organization, grants, ...space } =
		await db.space.findUniqueOrThrow({
			where: { id: spaceId },
			select: {
				ownerUserId: true,
				organizationId: true,
				ownerUser: user,
				organization: {
					select: { members: { select: { role: true, user } } },
				},
				grants: {
					select: {
						role: true,
						teamId: true,
						user,
						team: {
							select: {
								organizationId: true,
								members: { select: { user } },
							},
						},
					},
				},
			},
		});
	const members = organization?.members ?? [];
	const people = new Map(
		[
			ownerUser,
			...members.map((m) => m.user),
			...grants.flatMap((g) => [
				g.user,
				...(g.team?.members.map((m) => m.user) ?? []),
			]),
		].flatMap((u) => (u ? [[u.id, u] as const] : []))
	);
	return [...people.values()]
		.filter(({ id }) =>
			roleOf(
				{
					...space,
					organization: organization && {
						members: members.filter((m) => m.user.id === id),
					},
					grants: grants.filter(
						(g) =>
							g.user?.id === id ||
							g.team?.members.some((m) => m.user.id === id)
					),
				},
				id
			)
		)
		.sort((a, b) => a.name.localeCompare(b.name));
}

export async function updateSpace(
	userId: string,
	id: string,
	input: {
		name?: string | null;
		mode?: SpaceMode | null;
		modules?: string[] | null;
		pausedModules?: string[] | null;
		timezone?: string | null;
	}
) {
	const data: {
		name?: string;
		mode?: SpaceMode;
		modules?: string[];
		timezone?: string;
	} = {};
	if (input.name != null) data.name = checkName(input.name);
	if (input.mode != null) data.mode = input.mode;
	if (input.timezone != null) {
		try {
			new Intl.DateTimeFormat('en', { timeZone: input.timezone });
		} catch {
			invalid('invalid timezone');
		}
		data.timezone = input.timezone;
	}
	const write = async (tx: Prisma.TransactionClient) => {
		const before = await tx.space.findUniqueOrThrow({ where: { id } });
		if (input.modules != null) {
			data.modules = await nextModules(
				tx,
				before,
				input.modules,
				input.pausedModules
			);
		}
		const now = await tx.space.update({ where: { id }, data });
		const diff = changed(before, data);
		if (diff) {
			await recordSpace(tx, userId, now, { action: 'update', ...diff });
		}
	};
	if (input.modules != null) {
		// The switch decides about the automatic shopping entries too.
		await underBookingLocks(id, async (tx) => {
			await write(tx);
			await syncMinStock(tx, userId, id);
		});
	} else {
		await underSpaceLock(id, write);
	}
	return (await getSpace(userId, id)) as SpaceView;
}

/// What came back into the space from others, on a project.
const returnsInto = (spaceId: string) =>
	({
		spaceId,
		type: 'receive',
		projectId: { not: null },
		takenFromId: { not: spaceId },
	}) satisfies Prisma.MovementWhereInput;

/// The spaces those returns were taken from.
async function originsOf(db: Prisma.TransactionClient, spaceId: string) {
	const rows = await db.movement.findMany({
		where: returnsInto(spaceId),
		distinct: ['takenFromId'],
		select: { takenFromId: true },
	});
	return rows.map((r) => r.takenFromId!);
}

/// Before a space goes with its bookings: what came back into it from another
/// one stays off the project. The caller holds the locks of all these spaces.
async function keepReturns(tx: Prisma.TransactionClient, spaceId: string) {
	await lockCatalog(tx, await ownerOfSpace(spaceId, tx));
	await tx.$executeRaw`
		INSERT INTO KeptReturn (id, projectId, productId, takenFromId, quantity, rowChanges, value)
		SELECT UUID(), projectId, productId, takenFromId, quantity, rowChanges, projectValue
		FROM Movement
		WHERE spaceId = ${spaceId} AND type = 'receive'
			AND projectId IS NOT NULL AND takenFromId <> ${spaceId}`;
}

/// Grants, invitations, locations, stock and movements go with it (cascade),
/// and its recorded changes.
/// Under the space locks first, like bookings, so the two cannot deadlock.
export async function deleteSpace(id: string) {
	let origins = await originsOf(prisma, id);
	for (;;) {
		const missed = await prisma.$transaction(
			async (tx) => {
				await lockSpaces(tx, [id, ...origins]);
				// A return from another one before we had the lock: again, with
				// that one.
				const now = await originsOf(tx, id);
				if (now.some((o) => !origins.includes(o))) return now;
				if (now.length) await keepReturns(tx, id);
				// The location tree's parent key restricts, so flatten it first.
				await tx.location.updateMany({
					where: { spaceId: id },
					data: { parentId: null },
				});
				await tx.space.delete({ where: { id } });
				await tx.auditEvent.deleteMany({
					where: { scope: spaceScope(id) },
				});
				return null;
			},
			// The cascade over a long history can outlast the 5 s default.
			{ timeout: 60_000, isolationLevel: 'ReadCommitted' }
		);
		if (!missed) return true;
		origins = missed;
	}
}

const grantInclude = {
	user: { select: { id: true, name: true, email: true } },
	team: { select: { id: true, name: true } },
} satisfies Prisma.SpaceGrantInclude;

export const listGrants = (spaceId: string) =>
	prisma.spaceGrant.findMany({
		where: { spaceId },
		include: grantInclude,
		orderBy: { createdAt: 'asc' },
	});

export const listInvites = (spaceId: string) =>
	prisma.spaceInvite.findMany({
		where: { spaceId, usedAt: null },
		orderBy: { expiresAt: 'asc' },
	});

const ownerKey = (space: {
	organizationId: string | null;
	ownerUserId: string | null;
}) =>
	space.organizationId
		? `o:${space.organizationId}`
		: `u:${space.ownerUserId}`;

/// An e-mail with an account gets a grant (an existing one changes its role),
/// an unknown one an invitation; a team of the space's own organization a
/// grant. The owner of a private space never gets a grant. An org space is
/// shared only with members of its organization (others are invited to the
/// organization first).
export async function shareSpace(
	actorId: string,
	spaceId: string,
	input: { email?: string | null; teamId?: string | null; role: SpaceRole },
	/// Checks the WireCloud plan limit (the migration does not).
	limited = false
) {
	const { role } = input;
	if (!input.email === !input.teamId) {
		invalid('either email or teamId');
	}
	const space = await prisma.space.findUniqueOrThrow({
		where: { id: spaceId },
		select: {
			id: true,
			name: true,
			ownerUserId: true,
			organizationId: true,
		},
	});
	/// The grant upsert under the space lock, so a downgrade of the last
	/// manager grant is refused.
	const write = (
		who: { userId: string } | { teamId: string },
		upsert: (db: Prisma.TransactionClient) => Promise<Grant>
	) => {
		const work = async (tx: Prisma.TransactionClient) => {
			if (role !== 'manager') {
				await assertKeepsManager(tx, actorId, spaceId, who);
			}
			const before = await tx.spaceGrant.findFirst({
				where: { spaceId, ...who },
				select: { role: true },
			});
			const grant = await upsert(tx);
			await recordGrant(tx, actorId, grant, before?.role, role);
			return grant;
		};
		return limited
			? withinLimit(
					ownerKey(space),
					{ key: 'members', ...who },
					work,
					spaceId
				)
			: underSpaceLock(spaceId, work);
	};
	if (input.teamId) {
		const team = await prisma.team.findUnique({
			where: { id: input.teamId },
			select: { organizationId: true },
		});
		if (
			!space.organizationId ||
			team?.organizationId !== space.organizationId
		) {
			invalid("team must belong to the space's organization");
		}
		const teamId = input.teamId;
		const upsert = (db: Prisma.TransactionClient) =>
			db.spaceGrant.upsert({
				where: { spaceId_teamId: { spaceId, teamId } },
				create: { spaceId, teamId, role },
				update: { role },
				include: grantInclude,
			});
		const grant = await write({ teamId }, upsert);
		return { grant, invite: null };
	}
	const email = (input.email ?? '').trim().toLowerCase();
	if (!isEmail(email)) {
		invalid('invalid email');
	}
	const user = await prisma.user.findUnique({
		where: { email },
		select: { id: true },
	});
	if (space.organizationId) {
		const { organizationId } = space;
		const member =
			user &&
			(await prisma.member.findUnique({
				where: {
					organizationId_userId: { organizationId, userId: user.id },
				},
				select: { id: true },
			}));
		if (!member) invalid('only members of the organization can be added');
	}
	if (!user) {
		// People join through WireCloud, never by a WireStock invitation.
		if (env.AUTH_MODE === 'wirecloud') {
			throw new HttpError(403, ErrorCodes.FORBIDDEN, 'WIRECLOUD');
		}
		return {
			grant: null,
			invite: await createSpaceInvite(space, email, role, actorId),
		};
	}
	if (user.id === space.ownerUserId) invalid('owner is always manager');
	const userId = user.id;
	const upsert = (db: Prisma.TransactionClient) =>
		db.spaceGrant.upsert({
			where: { spaceId_userId: { spaceId, userId } },
			create: { spaceId, userId, role },
			update: { role },
			include: grantInclude,
		});
	const grant = await write({ userId }, upsert);
	return { grant, invite: null };
}

type Grant = Prisma.SpaceGrantGetPayload<{ include: typeof grantInclude }>;

/// Without `before` access was given, without `after` it was taken.
async function recordGrant(
	tx: Prisma.TransactionClient,
	userId: string,
	{ spaceId, user, team }: Grant,
	before: SpaceRole | undefined,
	after: SpaceRole | undefined
) {
	const target = user ?? team;
	if (!target || before === after) return;
	await record(
		tx,
		spaceScope(spaceId),
		{ userId },
		{
			area: 'access',
			kind: user ? 'user' : 'team',
			id: target.id,
			name: target.name,
			aboutUserId: user?.id,
			action: before ? (after ? 'update' : 'remove') : 'add',
			before: before && { role: before },
			after: after && { role: after },
		}
	);
}

/// Refuses to remove or downgrade the space's only manager grant (user or
/// team). The owner keeps access anyway and is not held back. The caller
/// holds the space lock.
async function assertKeepsManager(
	tx: Prisma.TransactionClient,
	actorId: string,
	spaceId: string,
	which: { id: string } | { userId: string } | { teamId: string }
) {
	const grant = await tx.spaceGrant.findFirst({
		where: { spaceId, ...which },
		select: { role: true },
	});
	if (grant?.role !== 'manager') return;
	const managers = await tx.spaceGrant.count({
		where: { spaceId, role: 'manager' },
	});
	if (managers > 1) return;
	const owns = await tx.space.count({
		where: {
			id: spaceId,
			OR: [
				{ ownerUserId: actorId },
				{
					organization: {
						members: {
							some: {
								userId: actorId,
								role: { in: ['owner', 'admin'] },
							},
						},
					},
				},
			],
		},
	});
	if (!owns) invalid('a space keeps one manager', 'LAST_MANAGER');
}

export const updateGrant = (
	actorId: string,
	spaceId: string,
	id: string,
	role: SpaceRole
) =>
	underSpaceLock(spaceId, async (tx) => {
		if (role !== 'manager') {
			await assertKeepsManager(tx, actorId, spaceId, { id });
		}
		const before = await tx.spaceGrant.findUnique({ where: { id } });
		const grant = await tx.spaceGrant.update({
			where: { id },
			data: { role },
			include: grantInclude,
		});
		await recordGrant(tx, actorId, grant, before?.role, role);
		return grant;
	});

export async function revokeGrant(
	actorId: string,
	spaceId: string,
	id: string
) {
	await underSpaceLock(spaceId, async (tx) => {
		await assertKeepsManager(tx, actorId, spaceId, { id });
		const grant = await tx.spaceGrant.delete({
			where: { id },
			include: grantInclude,
		});
		await recordGrant(tx, actorId, grant, grant.role, undefined);
	});
	return true;
}

export async function revokeInvite(actorId: string, id: string) {
	await prisma.$transaction(async (tx) => {
		const invite = await tx.spaceInvite.delete({ where: { id } });
		// An accepted one has become access already.
		if (!invite.usedAt) await recordInvite(tx, actorId, invite, 'revoke');
	});
	return true;
}

/// Locks the space row until the transaction ends. Bookings, container moves,
/// location creates and deletes and the space delete take it first, so they
/// run one after the other: no cycle from two moves, no stock in a location being deleted, and
/// movement seq follows commit order (which `changes` relies on).
export async function lockSpace(tx: Prisma.TransactionClient, spaceId: string) {
	await tx.$queryRaw`SELECT id FROM \`Space\` WHERE id = ${spaceId} FOR UPDATE`;
}

/// Several by id, so two callers never wait for each other. Every space a row
/// points at, before the catalog: writing the key waits for the space.
export async function lockSpaces(tx: Prisma.TransactionClient, ids: string[]) {
	for (const id of [...new Set(ids)].sort()) await lockSpace(tx, id);
}

/// Runs `work` in a transaction that takes the space lock first.
export function underSpaceLock<T>(
	spaceId: string,
	work: (tx: Prisma.TransactionClient) => Promise<T>
): Promise<T> {
	return prisma.$transaction(
		async (tx) => {
			await lockSpace(tx, spaceId);
			return work(tx);
		},
		// A booking or a delete may hold the lock for longer than 5 s.
		{ timeout: 30_000 }
	);
}
