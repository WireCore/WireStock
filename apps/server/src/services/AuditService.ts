import prisma from '../database.js';
import { Prisma } from '../generated/prisma/client.js';
import type { AuditArea, AuditEvent } from '../generated/prisma/client.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';
import { toldStored } from './customFieldValues.js';

type Tx = Prisma.TransactionClient;
type Fields = Record<string, unknown>;

/// Who made a change, and in which space (a product can be edited from every
/// space of its owner).
export type By = { userId: string; spaceId: string };

export type Change = {
	area: AuditArea;
	kind:
		| 'product'
		| 'supplier'
		| 'customField'
		| 'order'
		| 'project'
		| 'price'
		| 'import'
		| 'location'
		| 'count'
		| 'user'
		| 'team'
		| 'invite'
		| 'member'
		| 'teamMember'
		| 'space';
	id: string;
	name: string;
	/// The account it is about, whose name goes when the account does.
	aboutUserId?: string | null;
	action: string;
	before?: Fields | null;
	after?: Fields | null;
};

export const spaceScope = (spaceId: string) => `s:${spaceId}`;

const json = (fields: Fields | null | undefined) =>
	fields ? (fields as Prisma.InputJsonObject) : Prisma.DbNull;

/// Writes the changes in the transaction `tx` that makes them; `by` null is
/// WireCloud. `viaSpaceId` belongs to a change of the owner's scope.
export async function record(
	tx: Tx,
	scope: string,
	by: { userId: string; viaSpaceId?: string | null } | null,
	...changes: Change[]
) {
	if (!changes.length) return;
	const person =
		by &&
		(await tx.user.findUnique({
			where: { id: by.userId },
			select: { name: true },
		}));
	const at = new Date();
	await tx.auditEvent.createMany({
		data: changes.map((c) => ({
			scope,
			at,
			personId: by?.userId ?? null,
			personName: person?.name.slice(0, 255) ?? '',
			viaSpaceId: by?.viaSpaceId ?? null,
			area: c.area,
			targetKind: c.kind,
			targetId: c.id,
			targetName: c.name.slice(0, 255),
			targetUserId: c.aboutUserId ?? null,
			action: c.action,
			before: json(c.before),
			after: json(c.after),
		})),
	});
}

/// The fields of `after` that differ from `before`, or null: then there is
/// nothing to record.
export function changed(before: Fields, after: Fields) {
	// Lists (modules, tags) are sets: another order is no change.
	const text = (value: unknown) =>
		JSON.stringify(
			Array.isArray(value)
				? [...(value as unknown[])].sort()
				: (value ?? null)
		);
	const keys = Object.keys(after).filter(
		// eslint-disable-next-line security/detect-object-injection -- own keys
		(key) => text(after[key]) !== text(before[key])
	);
	if (!keys.length) return null;
	const pick = (from: Fields) =>
		// eslint-disable-next-line security/detect-object-injection -- own keys
		Object.fromEntries(keys.map((key) => [key, from[key] ?? null]));
	return { before: pick(before), after: pick(after) };
}

/// Adds what a batch of an import carried out to the import's two events, in
/// the batch's transaction and under the booking locks: a batch that comes
/// again carries out nothing new, one that is rolled back leaves nothing, and
/// an import that is never finished shows what it did. The lines are the
/// space's, the products the catalog's: other spaces of the owner see those.
export async function recordImport(
	tx: Tx,
	{ userId, spaceId }: By,
	ownerKey: string,
	importId: string,
	lines: { added: number; set: number; filled: number; locations: number },
	products: { created: number; completed: number }
) {
	const add = async (
		scope: string,
		viaSpaceId: string | null,
		tally: Record<string, number>
	) => {
		if (!Object.values(tally).some((n) => n > 0)) return;
		const event = await tx.auditEvent.findFirst({
			where: {
				targetId: importId,
				targetKind: 'import',
				scope,
				viaSpaceId,
				personId: userId,
			},
		});
		if (!event) {
			return record(
				tx,
				scope,
				{ userId, viaSpaceId },
				{
					area: 'catalog',
					kind: 'import',
					id: importId,
					name: '',
					action: 'import',
					after: tally,
				}
			);
		}
		const sum = event.after as Record<string, number>;
		await tx.auditEvent.updateMany({
			where: { id: event.id },
			data: {
				after: Object.fromEntries(
					Object.entries(tally).map(([key, n]) => [
						key,
						// eslint-disable-next-line security/detect-object-injection -- our own keys
						(sum[key] ?? 0) + n,
					])
				),
			},
		});
	};
	await add(spaceScope(spaceId), null, lines);
	await add(ownerKey, spaceId, products);
}

/// What a caller may read (`auditView` of the policy): one filter per scope,
/// and the spaces from which changes come with the person's name.
export type AuditView = {
	spaceId: string;
	scopes: Prisma.AuditEventWhereInput[];
	namesVia: 'all' | string[];
	userId: string;
};

export type AuditFilter = {
	area?: AuditArea | null;
	personId?: string | null;
	from?: Date | null;
	to?: Date | null;
	/// Not in the API.
	targetId?: string;
};

const PAGE = 50;

const namesFor = (view: AuditView): Prisma.AuditEventWhereInput =>
	view.namesVia === 'all'
		? {}
		: {
				OR: [
					{ viaSpaceId: null },
					{ viaSpaceId: { in: view.namesVia } },
					{ personId: view.userId },
				],
			};

const mayName = (view: AuditView, e: AuditEvent) =>
	view.namesVia === 'all' ||
	!e.viaSpaceId ||
	view.namesVia.includes(e.viaSpaceId) ||
	e.personId === view.userId;

function afterCursor(cursor: string): Prisma.AuditEventWhereInput {
	const [, time, id] = /^(\d{1,15})\.(\d{1,18})$/.exec(cursor) ?? [];
	if (!time || !id) {
		throw Object.assign(new HttpError(400, ErrorCodes.VALIDATION), {
			message: 'Invalid cursor',
		});
	}
	const at = new Date(Number(time));
	return {
		at: { lte: at },
		OR: [{ at: { lt: at } }, { id: { lt: BigInt(id) } }],
	};
}

const newestFirst = (a: AuditEvent, b: AuditEvent) =>
	+b.at - +a.at || (b.id > a.id ? 1 : -1);

/// The entries before `cursor`, newest first, with the names the caller may
/// see. One query per scope, so each reads its index in order.
export async function auditPage(
	view: AuditView,
	filter: AuditFilter = {},
	cursor?: string | null,
	take = PAGE
) {
	const { area, personId, from, to, targetId } = filter;
	const where: Prisma.AuditEventWhereInput[] = [
		{
			...(area && { area }),
			...(personId && { personId }),
			...(targetId && { targetId }),
			at: { ...(from && { gte: from }), ...(to && { lt: to }) },
		},
	];
	// Else the filter would tell who a hidden person is.
	if (personId) where.push(namesFor(view));
	if (cursor) where.push(afterCursor(cursor));
	const found: AuditEvent[] = [];
	for (const scope of view.scopes) {
		found.push(
			...(await prisma.auditEvent.findMany({
				where: { AND: [scope, ...where] },
				orderBy: [{ at: 'desc' }, { id: 'desc' }],
				take: take + 1,
			}))
		);
	}
	const events = found.sort(newestFirst).slice(0, take);
	const last = events.at(-1);
	const inviterOf = (e: AuditEvent) =>
		(e.after as { invitedBy?: string } | null)?.invitedBy ?? null;
	const ids = events.flatMap((e) => [
		e.personId,
		e.targetUserId,
		inviterOf(e),
	]);
	const people = await prisma.user.findMany({
		where: { id: { in: ids.filter((id) => id !== null) } },
		select: { id: true, name: true },
	});
	const gone = (id: string | null) =>
		id !== null && !people.some((p) => p.id === id);
	return {
		entries: events.map((e) => {
			const hidden = !mayName(view, e);
			return {
				...e,
				personId: hidden ? null : e.personId,
				personName: gone(e.personId) ? '' : e.personName,
				hidden,
				targetName: gone(e.targetUserId) ? '' : e.targetName,
				inviterName: people.find((p) => p.id === inviterOf(e))?.name,
			};
		}),
		cursor:
			last && found.length > take
				? `${last.at.getTime()}.${last.id}`
				: null,
	};
}
export type AuditEntry = Awaited<
	ReturnType<typeof auditPage>
>['entries'][number];

/// Who gave these fields of a product the value they have `now`, and when. A
/// value that came another way (e.g. an import) has no entry: naming the person
/// of the change before would be wrong.
/// shortcut: looks at the last 50 changes of the product, page on when people
/// miss names of older ones.
export async function lastChanges(
	view: AuditView,
	productId: string,
	now: Fields
) {
	const { entries } = await auditPage(view, { targetId: productId });
	return Object.entries(now).flatMap(([field, value]) => {
		const last = entries.find((e) => field in ((e.after ?? {}) as Fields));
		if (!last) return [];
		// eslint-disable-next-line security/detect-object-injection -- own keys
		const recorded = (last.after as Fields)[field];
		const same = field.startsWith('custom:')
			? toldStored(recorded) === toldStored(value)
			: !changed({ [field]: recorded }, { [field]: value });
		return !same
			? []
			: [
					{
						field,
						person: last.hidden ? null : last.personName || null,
						at: last.at,
					},
				];
	});
}

/// The people the filter offers: those the caller may see a change of.
export async function auditPeople(view: AuditView) {
	const ids = await prisma.auditEvent.groupBy({
		by: ['personId'],
		where: {
			AND: [
				{ OR: view.scopes },
				namesFor(view),
				{ personId: { not: null } },
			],
		},
	});
	return prisma.user.findMany({
		where: { id: { in: ids.map((e) => e.personId!) } },
		select: { id: true, name: true },
		orderBy: { name: 'asc' },
	});
}

/// Since when the changes of the space are recorded: the update that brought
/// the log, or the start of a newer space.
export async function auditSince(spaceId: string) {
	const { createdAt } = await prisma.space.findUniqueOrThrow({
		where: { id: spaceId },
		select: { createdAt: true },
	});
	const setting = await prisma.instanceSetting.findUnique({
		where: { key: 'auditSince' },
	});
	if (typeof setting?.value !== 'string') return createdAt;
	const start = new Date(setting.value);
	return start > createdAt ? start : createdAt;
}

/// Ties invitations to the account that has their address (of one account or
/// of all), so that the address goes when the account does.
export async function tieInvites(db: Tx, userId?: string) {
	// Read first: an UPDATE over the table would wait for every change that is
	// just being recorded. The join by collation finds the account by its index,
	// the binary one tells `a` from `á`.
	// The index gives the invitations of nobody yet, not the whole log.
	const found = await db.$queryRaw<{ id: bigint; userId: string }[]>`
		SELECT e.id, u.id AS userId FROM AuditEvent e
		JOIN \`User\` u ON u.email = e.targetName
			AND BINARY LOWER(u.email) = BINARY LOWER(e.targetName)
		WHERE e.targetKind = 'invite' AND e.targetUserId IS NULL
			${userId ? Prisma.sql`AND u.id = ${userId}` : Prisma.empty}`;
	for (const { id, userId } of found) {
		await db.auditEvent.updateMany({
			where: { id },
			data: { targetUserId: userId },
		});
	}
}

/// Empties the stored names of accounts that are gone; reading hides them at
/// once, as in the history.
export async function forgetGoneAccounts() {
	// Invitations to accounts that got the address or came some other way.
	await tieInvites(prisma);
	const people = await prisma.$queryRaw<{ id: string }[]>`
		SELECT DISTINCT e.personId AS id FROM AuditEvent e
		LEFT JOIN \`User\` u ON u.id = e.personId
		WHERE e.personId IS NOT NULL AND e.personName <> '' AND u.id IS NULL`;
	const targets = await prisma.$queryRaw<{ id: string }[]>`
		SELECT DISTINCT e.targetUserId AS id FROM AuditEvent e
		LEFT JOIN \`User\` u ON u.id = e.targetUserId
		WHERE e.targetUserId IS NOT NULL AND e.targetName <> '' AND u.id IS NULL`;
	for (const { id } of people) {
		await prisma.auditEvent.updateMany({
			where: { personId: id },
			data: { personName: '' },
		});
	}
	for (const { id } of targets) {
		await prisma.auditEvent.updateMany({
			where: { targetUserId: id },
			data: { targetName: '' },
		});
	}
	// Who had a device that is back; one that is out stays with its person.
	await prisma.$executeRaw`
		UPDATE Assignment a LEFT JOIN \`User\` u ON u.id = a.userId
		SET a.personName = '', a.updatedAt = ${new Date()}
		WHERE a.userId IS NOT NULL AND a.returnedAt IS NOT NULL
			AND a.personName <> '' AND u.id IS NULL`;
}
