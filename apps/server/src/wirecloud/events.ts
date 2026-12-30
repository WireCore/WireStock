import prisma from '../database.js';
import type { Prisma } from '../generated/prisma/client.js';
import { env } from '../lib/env.js';
import { recordingAccess } from '../services/AccessAudit.js';
import { endChatClients } from '../services/ChatClientService.js';
import { removeAccess, removeTeamMembers } from './access.js';
import {
	addTeamMember,
	issuer,
	managed,
	planOf,
	refOf,
	ROLES,
	setPlan,
	teamFor,
} from './contract.js';

/// WireCloud's events (`VERTRAG.md` 7). They take access, never data:
/// memberships, team memberships, direct grants and sessions go; organisations,
/// spaces and everything in them stay. Delivered at least once and in order,
/// so a seen `id` is skipped, and so is a `sequence` not above the last one of
/// the same company, account or snapshot.

export const EVENT_TYPES = [
	'membership.revoked',
	'membership.role_changed',
	'org.deleted',
	'account.suspended',
	'account.deleted',
	'membership.snapshot',
	'team.deleted',
	'team.member_added',
	'team.member_removed',
	'org.suspended',
	'org.resumed',
] as const;

type ContractEventInput = {
	id: string;
	type: string;
	sequence: number;
	company?: unknown;
	account?: unknown;
	team?: unknown;
	team_name?: unknown;
	role?: unknown;
	memberships?: unknown;
	companies?: unknown;
	private_accounts?: unknown;
};

type Tx = Prisma.TransactionClient;
type Outcome = 'applied' | 'ignored' | 'rejected';
type Row = Record<string, unknown>;

const isText = (value: unknown, max = 191): value is string =>
	typeof value === 'string' && value.length > 0 && value.length <= max;
const isRole = (value: unknown) =>
	ROLES.includes(value as (typeof ROLES)[number]);
const isRow = (value: unknown): value is Row =>
	typeof value === 'object' && value !== null && !Array.isArray(value);
const rows = (value: unknown) => (Array.isArray(value) ? value : []) as Row[];

function scopeOf(event: ContractEventInput): string | undefined {
	if (event.type === 'membership.snapshot') return 'snapshot';
	if (isText(event.company)) return `company:${event.company}`;
	if (isText(event.account)) return `account:${event.account}`;
	return undefined;
}

function wellFormed(event: ContractEventInput): boolean {
	const { company, account, team } = event;
	switch (event.type) {
		case 'membership.revoked':
			return isText(company) && isText(account);
		case 'membership.role_changed':
			return isText(company) && isText(account) && isRole(event.role);
		case 'org.deleted':
			return isText(company);
		case 'org.suspended':
		case 'org.resumed':
			return isText(company) !== isText(account);
		case 'account.suspended':
		case 'account.deleted':
			return isText(account);
		case 'team.deleted':
			return isText(company) && isText(team);
		case 'team.member_added':
			return (
				isText(company) &&
				isText(account) &&
				isText(team) &&
				isText(event.team_name, 255)
			);
		case 'team.member_removed':
			return isText(company) && isText(account) && isText(team);
		case 'membership.snapshot': {
			// One bad row discards the whole snapshot: better nothing than
			// removing the wrong people.
			const { memberships, companies, private_accounts: priv } = event;
			return (
				Array.isArray(memberships) &&
				memberships.every(
					(m) =>
						isRow(m) &&
						isText(m.company) &&
						isText(m.account) &&
						isRole(m.role)
				) &&
				(companies === undefined ||
					(Array.isArray(companies) &&
						companies.every(
							(c) =>
								isRow(c) &&
								isText(c.company) &&
								(c.plan === null ||
									c.plan === undefined ||
									isRow(c.plan))
						))) &&
				(priv === undefined ||
					(Array.isArray(priv) && priv.every((s) => isText(s))))
			);
		}
		default:
			return false;
	}
}

const localId = async (
	tx: Tx,
	kind: 'user' | 'company' | 'team',
	externalId: unknown
) => (await refOf(tx, kind, String(externalId)))?.localId;

/// Ends every session of these people, app sessions included, their pending
/// app connect codes and their chat clients.
export async function signOut(tx: Tx, userIds: string[]): Promise<void> {
	if (userIds.length === 0) return;
	const userId = { in: userIds };
	await tx.session.deleteMany({ where: { userId } });
	await tx.mobileConnectCode.deleteMany({ where: { userId } });
	await endChatClients(tx, userIds);
}

/// Signs out those among `userIds` left without any membership and without
/// private access.
async function signOutWithoutAccess(tx: Tx, userIds: string[]) {
	if (userIds.length === 0) return;
	const lost = await tx.user.findMany({
		where: {
			id: { in: userIds },
			privateAccess: false,
			memberships: { none: {} },
		},
		select: { id: true },
	});
	await signOut(
		tx,
		lost.map((user) => user.id)
	);
}

/// The team of `team` if it belongs to the organisation of `company`.
async function teamIn(tx: Tx, company: unknown, team: unknown) {
	const [organizationId, teamId] = await Promise.all([
		localId(tx, 'company', company),
		localId(tx, 'team', team),
	]);
	if (!organizationId || !teamId) return undefined;
	const local = await tx.team.findFirst({
		where: { id: teamId, organizationId },
		select: { id: true },
	});
	return local?.id;
}

/// Whose access the event can change: a person's, a company's, or anybody's.
async function concerns(tx: Tx, event: ContractEventInput) {
	if (event.type === 'membership.snapshot') return {};
	if (event.account)
		return { userId: (await localId(tx, 'user', event.account)) ?? '' };
	const id = await localId(tx, 'company', event.company);
	return { organizationIds: id ? [id] : [] };
}

async function apply(tx: Tx, event: ContractEventInput): Promise<void> {
	switch (event.type) {
		case 'membership.revoked':
		case 'membership.role_changed': {
			const organizationId = await localId(tx, 'company', event.company);
			const userId = await localId(tx, 'user', event.account);
			if (!organizationId || !userId) return;
			if (event.type === 'membership.role_changed') {
				await tx.member.updateMany({
					where: { organizationId, userId },
					data: { role: String(event.role) },
				});
				return;
			}
			await removeAccess(tx, userId, [organizationId]);
			await signOutWithoutAccess(tx, [userId]);
			return;
		}
		case 'org.deleted': {
			const organizationId = await localId(tx, 'company', event.company);
			if (!organizationId) return;
			const people = await tx.user.findMany({
				where: {
					OR: [
						{ memberships: { some: { organizationId } } },
						{
							teamMemberships: {
								some: { team: { organizationId } },
							},
						},
						{
							spaceGrants: {
								some: { space: { organizationId } },
							},
						},
					],
				},
				select: { id: true },
			});
			const userIds = people.map((user) => user.id);
			for (const userId of userIds) {
				await removeAccess(tx, userId, [organizationId]);
			}
			await signOutWithoutAccess(tx, userIds);
			return;
		}
		case 'account.suspended':
		case 'account.deleted': {
			const userId = await localId(tx, 'user', event.account);
			if (!userId) return;
			const current = await tx.member.findMany({
				where: { userId },
				select: { organizationId: true },
			});
			await removeAccess(
				tx,
				userId,
				await managed(
					tx,
					'company',
					current.map((row) => row.organizationId)
				)
			);
			// WireCloud no longer lets the person in: no session may outlive it,
			// even with private access or a local organisation.
			await signOut(tx, [userId]);
			return;
		}
		case 'team.deleted': {
			const teamId = await teamIn(tx, event.company, event.team);
			if (!teamId) return;
			await tx.teamMember.deleteMany({ where: { teamId } });
			await tx.team.update({
				where: { id: teamId },
				data: { memberCount: 0 },
			});
			return;
		}
		case 'team.member_added': {
			const organizationId = await localId(tx, 'company', event.company);
			const userId = await localId(tx, 'user', event.account);
			if (!organizationId || !userId) return;
			// Only for an existing membership; a missing one comes with the
			// person's next sign-in (`VERTRAG.md` 7).
			const member = await tx.member.findUnique({
				where: { organizationId_userId: { organizationId, userId } },
			});
			if (!member) return;
			const teamId = await teamFor(tx, organizationId, {
				id: String(event.team),
				name: String(event.team_name),
			});
			const joined = await tx.teamMember.findFirst({
				where: { teamId, userId },
			});
			if (!joined) await addTeamMember(tx, teamId, userId);
			return;
		}
		case 'team.member_removed': {
			const teamId = await teamIn(tx, event.company, event.team);
			const userId = await localId(tx, 'user', event.account);
			if (teamId && userId) await removeTeamMembers(tx, userId, [teamId]);
			return;
		}
		case 'org.suspended':
		case 'org.resumed': {
			const id = isText(event.company)
				? await localId(tx, 'company', event.company)
				: await localId(tx, 'user', event.account);
			if (!id) return;
			const ownerKey = `${isText(event.company) ? 'o' : 'u'}:${id}`;
			if (event.type === 'org.resumed') {
				await tx.suspension.deleteMany({ where: { ownerKey } });
			} else {
				await tx.suspension.upsert({
					where: { ownerKey },
					create: { ownerKey },
					update: {},
				});
			}
			return;
		}
		case 'membership.snapshot':
			await applySnapshot(tx, event);
			return;
	}
}

/// The target state of all memberships in the companies that book this
/// instance (`VERTRAG.md` 7). In the companies it names, a membership it does
/// not list goes and a role is aligned; missing ones come with the next
/// sign-in. Companies it does not name (a suspended one) and local
/// organisations stay. Plans and private access follow it as well.
async function applySnapshot(tx: Tx, event: ContractEventInput) {
	const memberships = rows(event.memberships);
	const companies = rows(event.companies);
	const wanted = new Map(
		memberships.map((m) => [
			`${String(m.company)}\n${String(m.account)}`,
			String(m.role),
		])
	);
	const named = [
		...new Set(
			[...memberships, ...companies].map((m) => String(m.company))
		),
	];
	const refs = await tx.externalRef.findMany({
		where: { issuer: issuer(), kind: 'company', externalId: { in: named } },
		select: { localId: true, externalId: true },
	});
	const companyOf = new Map(refs.map((r) => [r.localId, r.externalId]));
	// A company the snapshot names books the instance: a lost `org.resumed`
	// is healed.
	await tx.suspension.deleteMany({
		where: { ownerKey: { in: refs.map((r) => `o:${r.localId}`) } },
	});
	const members = await tx.member.findMany({
		where: { organizationId: { in: [...companyOf.keys()] } },
		select: { id: true, organizationId: true, userId: true, role: true },
	});
	const subjects = await tx.externalRef.findMany({
		where: {
			issuer: issuer(),
			kind: 'user',
			localId: { in: members.map((m) => m.userId) },
		},
		select: { localId: true, externalId: true },
	});
	const subjectOf = new Map(subjects.map((r) => [r.localId, r.externalId]));

	const affected: string[] = [];
	for (const member of members) {
		const subject = subjectOf.get(member.userId);
		if (!subject) continue;
		const role = wanted.get(
			`${companyOf.get(member.organizationId)}\n${subject}`
		);
		if (!role) {
			await removeAccess(tx, member.userId, [member.organizationId]);
			affected.push(member.userId);
		} else if (role !== member.role) {
			await tx.member.update({
				where: { id: member.id },
				data: { role },
			});
		}
	}

	if (env.WIRECLOUD_PLAN_LIMITS) {
		const localOf = new Map(refs.map((r) => [r.externalId, r.localId]));
		for (const entry of companies) {
			const organizationId = localOf.get(String(entry.company));
			if (organizationId) {
				await setPlan(tx, `o:${organizationId}`, planOf(entry.plan));
			}
		}
	}

	if (Array.isArray(event.private_accounts)) {
		const allowed = new Set(event.private_accounts as string[]);
		const people = await tx.externalRef.findMany({
			where: { issuer: issuer(), kind: 'user' },
			select: { localId: true, externalId: true },
		});
		const ids = (keep: boolean) =>
			people
				.filter((p) => allowed.has(p.externalId) === keep)
				.map((p) => p.localId);
		const lost = await tx.user.findMany({
			where: { id: { in: ids(false) }, privateAccess: true },
			select: { id: true },
		});
		await tx.user.updateMany({
			where: { id: { in: ids(true) } },
			data: { privateAccess: true },
		});
		await tx.suspension.deleteMany({
			where: { ownerKey: { in: ids(true).map((id) => `u:${id}`) } },
		});
		await tx.user.updateMany({
			where: { id: { in: lost.map((u) => u.id) } },
			data: { privateAccess: false },
		});
		affected.push(...lost.map((u) => u.id));
	}
	await signOutWithoutAccess(tx, [...new Set(affected)]);
}

/// What every event needs to be recorded: an `id`, a `sequence`, a `type`.
const usable = (event: Row): event is ContractEventInput =>
	isText(event.id) &&
	Number.isSafeInteger(event.sequence) &&
	(event.sequence as number) >= 0 &&
	typeof event.type === 'string';

/// Applies the events in the delivered order, each in its own transaction: if
/// one fails, nothing of it stays and WireCloud delivers it again. One that
/// is not usable is rejected and not recorded, so it cannot block the rest.
export async function applyEvents(
	events: Row[]
): Promise<Record<Outcome, number>> {
	const toolIssuer = env.WIRECLOUD_TOOL_ISSUER ?? '';
	const result = { applied: 0, ignored: 0, rejected: 0 };
	for (const event of events) {
		if (!usable(event)) {
			result.rejected += 1;
			continue;
		}
		const outcome = await prisma.$transaction(
			async (tx): Promise<Outcome> => {
				const seen = await tx.contractEvent.findUnique({
					where: {
						issuer_eventId: {
							issuer: toolIssuer,
							eventId: event.id,
						},
					},
				});
				if (seen) return 'ignored';
				const scopeKey = scopeOf(event);
				if (!scopeKey) return 'rejected';
				const latest = await tx.contractEvent.findFirst({
					where: { issuer: toolIssuer, scopeKey },
					orderBy: { sequence: 'desc' },
					select: { sequence: true },
				});
				if (latest && BigInt(event.sequence) <= latest.sequence) {
					return 'ignored';
				}
				const ok = wellFormed(event);
				if (ok) {
					await recordingAccess(
						tx,
						await concerns(tx, event),
						null,
						() => apply(tx, event)
					);
				}
				await tx.contractEvent.create({
					data: {
						issuer: toolIssuer,
						eventId: event.id,
						scopeKey,
						sequence: BigInt(event.sequence),
						type: event.type.slice(0, 48),
					},
				});
				return ok ? 'applied' : 'rejected';
			},
			// A snapshot of a large instance touches many rows.
			{ timeout: 60_000 }
		);
		// eslint-disable-next-line security/detect-object-injection -- closed union
		result[outcome] += 1;
	}
	return result;
}
