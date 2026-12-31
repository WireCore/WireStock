import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import prisma from '../database.js';
import type { Prisma } from '../generated/prisma/client.js';
import { env } from '../lib/env.js';
import { ErrorCodes } from '../utils/ErrorCodes.js';
import { gaveUp } from '../utils/gaveUp.js';
import { recordingAccess } from '../services/AccessAudit.js';
import { lockInstance } from '../services/InstanceService.js';
import { removeAccess, removeTeamMembers } from './access.js';

/// The contract claim `wc` of WireCloud's ID token (`VERTRAG.md` 6.2, 10.4):
/// the person's companies with role and teams, private use and plans. Every
/// sign-in reconciles this one person (`VERTRAG.md` 8.2).

export const ROLES = ['owner', 'admin', 'member'] as const;
type Role = (typeof ROLES)[number];
type Plan = { key: string; limits: Prisma.InputJsonObject };
type Team = { id: string; name: string };

type Membership = {
	company: string;
	name: string;
	role: Role;
	teams: Team[];
	plan?: Plan;
};

export type Contract = {
	memberships: Membership[];
	privateAccess: boolean;
	privatePlan?: Plan;
	/// `teams_truncated`: the token lists only some teams; none is removed.
	teamsTruncated: boolean;
	/// `images.account`: the profile picture, null without one; left alone
	/// when undefined (`NO_ACCESS`).
	image?: string | null;
};

const text = (value: unknown, max: number) =>
	typeof value === 'string' && value.trim()
		? value.trim().slice(0, max)
		: undefined;

const isObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

export function planOf(value: unknown): Plan | undefined {
	if (!isObject(value)) return undefined;
	const key = text(value.key, 191);
	if (!key) return undefined;
	return {
		key,
		limits: isObject(value.limits)
			? (value.limits as Prisma.InputJsonObject)
			: {},
	};
}

/// WireCloud sends a small preview (WebP, at most 12 KB) as a data URL.
const MAX_IMAGE_LENGTH = 32_000;
function imageOf(images: unknown): string | null {
	const image = isObject(images) ? images.account : null;
	return typeof image === 'string' &&
		image.length <= MAX_IMAGE_LENGTH &&
		/^data:image\/(webp|png|jpeg);base64,[A-Za-z\d+/]+=*$/.test(image)
		? image
		: null;
}

function teamsOf(value: unknown): Team[] {
	if (!Array.isArray(value)) return [];
	return value.flatMap((entry: unknown) => {
		if (!isObject(entry)) return [];
		const id = text(entry.id, 191);
		return id ? [{ id, name: text(entry.name, 255) ?? id }] : [];
	});
}

/// Reads `wc`. No access (`wc.error`, nothing granted) or an unknown version
/// or shape: `{ denied: reason }`. A company with an unknown role is skipped
/// and logged (`WC-UR`), the others stay.
export function parseContract(wc: unknown): Contract | { denied: string } {
	if (!isObject(wc) || wc.ver !== 1) return { denied: 'invalid_contract' };
	const error = text(wc.error, 64);
	if (error) return { denied: error };
	if (!Array.isArray(wc.memberships)) return { denied: 'invalid_contract' };

	const memberships: Membership[] = [];
	for (const entry of wc.memberships as unknown[]) {
		const item = isObject(entry) ? entry : {};
		const company = text(item.company, 191);
		if (!company) return { denied: 'invalid_contract' };
		const role = item.tool_role;
		if (!ROLES.includes(role as Role)) {
			// eslint-disable-next-line no-console -- no request logger at hand here
			console.warn(
				JSON.stringify({
					code: ErrorCodes.WIRECLOUD_UNKNOWN_ROLE,
					company,
				})
			);
			continue;
		}
		memberships.push({
			company,
			name: text(item.name, 255) ?? company,
			role: role as Role,
			teams: teamsOf(item.teams),
			plan: planOf(item.plan),
		});
	}
	const privateAccess = wc.private_access === true;
	if (memberships.length === 0 && !privateAccess)
		return { denied: 'no_grant' };
	return {
		memberships,
		privateAccess,
		privatePlan: planOf(wc.private_plan),
		teamsTruncated: wc.teams_truncated === true,
		image: imageOf(wc.images),
	};
}

type Tx = Prisma.TransactionClient;
type Kind = 'user' | 'company' | 'team';

export const refOf = (tx: Tx, kind: Kind, externalId: string) =>
	tx.externalRef.findUnique({
		where: {
			issuer_kind_externalId: { issuer: issuer(), kind, externalId },
		},
	});

/// The `issuer` key of every `ExternalRef`: the OIDC issuer
/// (`WIRECLOUD_ISSUER`), never the tool-token issuer. Events (Task 5) and the
/// migration (Task 8) must use the same key.
export const issuer = () => env.WIRECLOUD_ISSUER ?? '';

/// better-auth's key of a team membership (organization plugin).
const membershipKey = (teamId: string, userId: string) =>
	createHash('sha256')
		.update(JSON.stringify([teamId, userId]))
		.digest('base64url');

function slugFor(name: string): string {
	const base = name
		.toLowerCase()
		.normalize('NFKD')
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 40);
	return `${base || 'org'}-${randomBytes(4).toString('hex')}`;
}

/// The organisation of a company, created or renamed as the token says. A
/// ref whose organisation was deleted locally is replaced.
async function organizationFor(
	tx: Tx,
	membership: Membership
): Promise<string> {
	const ref = await refOf(tx, 'company', membership.company);
	const org = ref
		? await tx.organization.findUnique({ where: { id: ref.localId } })
		: null;
	if (org) {
		if (org.name !== membership.name) {
			await tx.organization.update({
				where: { id: org.id },
				data: { name: membership.name },
			});
		}
		return org.id;
	}
	if (ref) await tx.externalRef.delete({ where: { id: ref.id } });
	return createOrganization(tx, membership.company, membership.name);
}

/// The organisation of a company that has none yet, with its ref; the
/// migration (Task 8) creates them the same way.
export async function createOrganization(
	tx: Tx,
	company: string,
	name: string
): Promise<string> {
	const created = await tx.organization.create({
		data: {
			id: randomUUID(),
			name,
			slug: slugFor(name),
			createdAt: new Date(),
		},
	});
	await tx.externalRef.create({
		data: {
			issuer: issuer(),
			kind: 'company',
			externalId: company,
			localId: created.id,
		},
	});
	return created.id;
}

/// The team of `organizationId`, created or renamed as the token says.
export async function teamFor(
	tx: Tx,
	organizationId: string,
	team: Team
): Promise<string> {
	const ref = await refOf(tx, 'team', team.id);
	const local = ref
		? await tx.team.findUnique({ where: { id: ref.localId } })
		: null;
	if (local && local.organizationId === organizationId) {
		if (local.name !== team.name) {
			await tx.team.update({
				where: { id: local.id },
				data: { name: team.name },
			});
		}
		return local.id;
	}
	if (ref) await tx.externalRef.delete({ where: { id: ref.id } });
	const created = await tx.team.create({
		data: {
			id: randomUUID(),
			name: team.name,
			organizationId,
			createdAt: new Date(),
		},
	});
	await tx.externalRef.create({
		data: {
			issuer: issuer(),
			kind: 'team',
			externalId: team.id,
			localId: created.id,
		},
	});
	return created.id;
}

/// Ids of the rows of `kind` among `localIds` that this issuer manages.
export const managed = async (tx: Tx, kind: Kind, localIds: string[]) =>
	(
		await tx.externalRef.findMany({
			where: { issuer: issuer(), kind, localId: { in: localIds } },
			select: { localId: true },
		})
	).map((ref) => ref.localId);

/// Adds the person to the team and recounts it.
export async function addTeamMember(tx: Tx, teamId: string, userId: string) {
	await tx.teamMember.create({
		data: {
			id: randomUUID(),
			teamId,
			userId,
			membershipKey: membershipKey(teamId, userId),
			createdAt: new Date(),
		},
	});
	await tx.team.update({
		where: { id: teamId },
		data: {
			memberCount: await tx.teamMember.count({ where: { teamId } }),
		},
	});
}

/// The person's teams: adds the `wanted` ones and removes this issuer's
/// teams the token no longer lists (none if it is truncated).
async function setTeamMembers(
	tx: Tx,
	userId: string,
	wanted: string[],
	truncated: boolean
): Promise<void> {
	const current = (
		await tx.teamMember.findMany({
			where: { userId },
			select: { teamId: true },
		})
	).map((row) => row.teamId);
	for (const teamId of wanted.filter((id) => !current.includes(id))) {
		await addTeamMember(tx, teamId, userId);
	}
	if (truncated) return;
	const stale = (await managed(tx, 'team', current)).filter(
		(id) => !wanted.includes(id)
	);
	await removeTeamMembers(tx, userId, stale);
}

export async function setPlan(
	tx: Tx,
	ownerKey: string,
	plan: Plan | undefined
) {
	if (!plan) {
		await tx.planLimit.deleteMany({ where: { ownerKey } });
		return;
	}
	const data = { planKey: plan.key, limits: plan.limits };
	const known = await tx.planLimit.findUnique({ where: { ownerKey } });
	// Every sign-in brings it: `updatedAt` says when the plan changed.
	if (
		known?.planKey === plan.key &&
		isDeepStrictEqual(known.limits, plan.limits)
	)
		return;
	await tx.planLimit.upsert({
		where: { ownerKey },
		create: { ownerKey, ...data },
		update: data,
	});
}

async function apply(
	tx: Tx,
	user: { id: string; sub: string },
	contract: Contract
) {
	// A ref left over from a deleted user is pointed at this one.
	await tx.externalRef.upsert({
		where: {
			issuer_kind_externalId: {
				issuer: issuer(),
				kind: 'user',
				externalId: user.sub,
			},
		},
		create: {
			issuer: issuer(),
			kind: 'user',
			externalId: user.sub,
			localId: user.id,
		},
		update: { localId: user.id },
	});
	const organizationIds: string[] = [];
	const teamIds: string[] = [];
	for (const membership of contract.memberships) {
		const organizationId = await organizationFor(tx, membership);
		organizationIds.push(organizationId);
		await tx.member.upsert({
			where: {
				organizationId_userId: { organizationId, userId: user.id },
			},
			create: {
				id: randomUUID(),
				organizationId,
				userId: user.id,
				role: membership.role,
				createdAt: new Date(),
			},
			update: { role: membership.role },
		});
		for (const team of membership.teams) {
			teamIds.push(await teamFor(tx, organizationId, team));
		}
		if (env.WIRECLOUD_PLAN_LIMITS) {
			await setPlan(tx, `o:${organizationId}`, membership.plan);
		}
	}

	// Memberships of this issuer that the token no longer lists; local
	// organisations stay. Only access goes, never data. WireCloud leaves a
	// suspended company out of the token; its members keep read-only access.
	const current = (
		await tx.member.findMany({
			where: { userId: user.id },
			select: { organizationId: true },
		})
	).map((row) => row.organizationId);
	const suspended = (
		await tx.suspension.findMany({
			where: { ownerKey: { in: current.map((id) => `o:${id}`) } },
			select: { ownerKey: true },
		})
	).map((row) => row.ownerKey.slice(2));
	const lost = (await managed(tx, 'company', current)).filter(
		(id) => !organizationIds.includes(id) && !suspended.includes(id)
	);
	await removeAccess(tx, user.id, lost);
	await setTeamMembers(
		tx,
		user.id,
		[...new Set(teamIds)],
		contract.teamsTruncated
	);

	// The token shows the access again: a lost `org.resumed` is healed.
	await tx.suspension.deleteMany({
		where: {
			ownerKey: {
				in: [
					...organizationIds.map((id) => `o:${id}`),
					...(contract.privateAccess ? [`u:${user.id}`] : []),
				],
			},
		},
	});

	await tx.user.update({
		where: { id: user.id },
		data: {
			privateAccess: contract.privateAccess,
			image: contract.image,
		},
	});
	if (env.WIRECLOUD_PLAN_LIMITS) {
		await setPlan(tx, `u:${user.id}`, contract.privatePlan);
	}
}

/// No access at all: applied when WireCloud denies a known person.
export const NO_ACCESS: Contract = {
	memberships: [],
	privateAccess: false,
	teamsTruncated: false,
};

/// Applies the contract to the person in one transaction, one sign-in after
/// the other: two of the same person or company change the same rows, and what
/// the second one read before would be outdated (MariaDB 1020). An event or a
/// change in the organization at the same time can still end it: then again.
export async function applyContract(
	user: { id: string; sub: string },
	contract: Contract
): Promise<void> {
	for (let attempt = 0; ; attempt += 1) {
		try {
			await prisma.$transaction(
				async (tx) => {
					await lockInstance(tx, 'sign-in-lock');
					await recordingAccess(tx, { userId: user.id }, null, () =>
						apply(tx, user, contract)
					);
				},
				{ maxWait: 10_000, timeout: 20_000 }
			);
			return;
		} catch (error) {
			const again =
				gaveUp(error) || (error as { code?: string }).code === 'P2002';
			if (attempt >= 2 || !again) throw error;
		}
	}
}
