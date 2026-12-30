import { AsyncLocalStorage } from 'node:async_hooks';
import prisma from '../database.js';
import type { Prisma } from '../generated/prisma/client.js';
import { type Change, record, spaceScope } from './AuditService.js';
import { lockCatalog } from './ProductService.js';

type Tx = Prisma.TransactionClient;

/// Whose access is compared: of one person, of organizations, or everybody's.
type Of = { userId?: string; organizationIds?: string[] };

type Row = { scope: string; change: Omit<Change, 'action'>; role?: string };

/// Who may what in organizations, their teams and on their spaces: rows by key.
async function accessOf(tx: Tx, { userId, organizationIds }: Of) {
	const organizationId = organizationIds && { in: organizationIds };
	const user = { select: { name: true } };
	const rows = new Map<string, Row>();
	for (const m of await tx.member.findMany({
		where: { userId, organizationId },
		include: { user },
	})) {
		rows.set(`m:${m.organizationId}:${m.userId}`, {
			scope: `o:${m.organizationId}`,
			change: {
				area: 'access',
				kind: 'member',
				id: m.userId,
				name: m.user.name,
				aboutUserId: m.userId,
			},
			role: m.role,
		});
	}
	for (const m of await tx.teamMember.findMany({
		where: { userId, team: { organizationId } },
		include: { user, team: true },
	})) {
		rows.set(`t:${m.teamId}:${m.userId}`, {
			scope: `o:${m.team.organizationId}`,
			change: {
				area: 'access',
				kind: 'teamMember',
				id: m.userId,
				name: m.user.name,
				aboutUserId: m.userId,
				after: { team: m.team.name },
			},
		});
	}
	for (const g of await tx.spaceGrant.findMany({
		where: { userId, space: { organizationId } },
		include: { user, team: { select: { name: true } } },
	})) {
		rows.set(`g:${g.id}`, {
			scope: spaceScope(g.spaceId),
			change: {
				area: 'access',
				kind: g.userId ? 'user' : 'team',
				id: (g.userId ?? g.teamId)!,
				name: (g.user ?? g.team)!.name,
				aboutUserId: g.userId,
			},
			role: g.role,
		});
	}
	return rows;
}

/// Runs `work` and records in the same transaction whose access it gave, took
/// or changed. `by` null is WireCloud.
export async function recordingAccess<T>(
	tx: Tx,
	of: Of,
	by: { userId: string } | null,
	work: () => Promise<T>,
	/// Who invited `by`, if the change is that they accept an invitation.
	invitedBy?: string
): Promise<T> {
	const before = await accessOf(tx, of);
	const result = await work();
	const after = await accessOf(tx, of);
	const changes = new Map<string, Change[]>();
	for (const key of new Set([...before.keys(), ...after.keys()])) {
		const [old, now] = [before.get(key), after.get(key)];
		if (old && now && old.role === now.role) continue;
		const { scope, change } = (now ?? old)!;
		const list = changes.get(scope) ?? [];
		changes.set(scope, list);
		const joins =
			!old &&
			!!invitedBy &&
			change.kind === 'member' &&
			change.id === by?.userId;
		list.push({
			...change,
			action: joins ? 'join' : old ? (now ? 'update' : 'remove') : 'add',
			...(old?.role && { before: { role: old.role } }),
			...(now?.role && {
				after: { role: now.role, ...(joins && { invitedBy }) },
			}),
		});
	}
	for (const [scope, list] of changes) await record(tx, scope, by, ...list);
	return result;
}

/// The transaction better-auth writes through while a person changes who
/// belongs to an organization or a team.
export const orgScope = new AsyncLocalStorage<{ tx: Tx }>();

/// The requests that change it. Invitations to an organization are not among
/// them: they give access to nothing until they are accepted, and mailing one
/// must not hold the lock.
export const ORG_CHANGE =
	/^\/api\/auth\/organization\/(remove-member|update-member-role|leave|accept-invitation|remove-team|add-team-member|remove-team-member)$/;

/// The organizations the request can be about, and who sent its invitation.
async function subjectsOf(
	body: Record<string, unknown>,
	active: string | null | undefined
) {
	const id = (key: string) => {
		// eslint-disable-next-line security/detect-object-injection -- fixed keys
		const value = body[key];
		return typeof value === 'string' ? value : '';
	};
	const invitation = await prisma.invitation.findUnique({
		where: { id: id('invitationId') },
	});
	const team = await prisma.team.findUnique({ where: { id: id('teamId') } });
	const ids = [
		id('organizationId'),
		active,
		invitation?.organizationId,
		team?.organizationId,
	];
	return {
		organizationIds: [
			...new Set(ids.filter((v) => !!v)),
		].sort() as string[],
		invitedBy: invitation?.inviterId,
	};
}

class Refused extends Error {
	constructor(readonly response: Response) {
		super('refused');
	}
}

/// Runs better-auth's handler for an `ORG_CHANGE` in one transaction together
/// with its events; an answer other than success undoes everything. The
/// organization's lock comes first, so two changes follow each other.
export async function inOrgChange(
	body: unknown,
	session: {
		user: { id: string };
		session: { activeOrganizationId?: string | null };
	},
	handler: () => Promise<Response>
): Promise<Response> {
	const { organizationIds, invitedBy } = await subjectsOf(
		(body ?? {}) as Record<string, unknown>,
		session.session.activeOrganizationId
	);
	try {
		return await prisma.$transaction(
			async (tx) => {
				for (const id of organizationIds)
					await lockCatalog(tx, `o:${id}`);
				return recordingAccess(
					tx,
					{ organizationIds },
					{ userId: session.user.id },
					async () => {
						const response = await orgScope.run({ tx }, handler);
						// better-auth answers errors as a response, not by throwing.
						if (!response.ok) throw new Refused(response);
						return response;
					},
					invitedBy
				);
			},
			{ timeout: 20_000 }
		);
	} catch (error) {
		if (error instanceof Refused) return error.response;
		throw error;
	}
}
