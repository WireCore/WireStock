import prisma from '../database.js';
import {
	type Lot,
	Prisma,
	type StockItem,
} from '../generated/prisma/client.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';
import type { RowChange } from './CountState.js';
import { dayDate } from './CountState.js';
import { assertModule, assertModuleAt } from './modules.js';
import {
	lockCatalog,
	ownerOfSpace,
	ownerWhere,
	productSearch,
	withCodes,
} from './ProductService.js';
import { projectName } from './projectName.js';
import { assertOpen } from './ProjectService.js';
import { allSpaces, peopleOf } from './SpaceService.js';
import {
	bookIn,
	changeOf,
	correctRows,
	dayIn,
	hashOf,
	liveLocation,
	once,
	serverTime,
} from './StockService.js';

type Tx = Prisma.TransactionClient;

function invalid(reason?: string, codes?: string[]): never {
	throw new HttpError(400, ErrorCodes.VALIDATION, reason, codes && { codes });
}

export const assignmentInclude = {
	lot: { include: { product: { include: withCodes } } },
	space: { select: { timezone: true } },
	issued: { include: { fromLocation: true } },
	project: projectName,
} satisfies Prisma.AssignmentInclude;
export type AssignmentRow = Prisma.AssignmentGetPayload<{
	include: typeof assignmentInclude;
}>;

const byId = (tx: Tx, id: string) =>
	tx.assignment.findUniqueOrThrow({
		where: { id },
		include: assignmentInclude,
	});

/// Whole days since the return date, by the calendar of the space (as the
/// digest does it); 0 on that day, before it, and once the device is back.
export function overdueDays(
	{
		dueOn,
		returnedAt,
		space,
	}: Pick<AssignmentRow, 'dueOn' | 'returnedAt' | 'space'>,
	now = new Date()
) {
	if (!dueOn || returnedAt) return 0;
	const today = dayIn(space.timezone, now, 0);
	return Math.max((today.getTime() - dueOn.getTime()) / 86_400_000, 0);
}

/// Case and spaces do not make another person.
const nameKey = (name: string) =>
	name.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();

const cleanNote = (text?: string | null) => {
	const note = text?.trim() || null;
	return note && note.length > 1000 ? invalid() : note;
};

/// The account with access to the space, or the free name. For a late issue also
/// one whose access was taken since `at`.
async function personOf(
	tx: Tx,
	{
		spaceId,
		ownerKey,
		userId,
		personName,
		at,
	}: {
		spaceId: string;
		ownerKey: string;
		userId?: string | null;
		personName?: string;
		at?: Date | null;
	}
) {
	if (!userId) return { userId: null, personName: personName! };
	const person =
		(await peopleOf(tx, spaceId)).find((p) => p.id === userId) ??
		(at && (await leftSince(tx, [`s:${spaceId}`, ownerKey], userId, at)));
	return person
		? { userId, personName: person.name.slice(0, 255) }
		: invalid('NOT_A_MEMBER');
}

/// The account, if its access, or that of one of its teams, was taken in one of
/// the scopes since then.
async function leftSince(tx: Tx, scopes: string[], userId: string, at: Date) {
	const teams = await tx.teamMember.findMany({ where: { userId } });
	const taken = await tx.auditEvent.count({
		where: {
			scope: { in: scopes },
			at: { gt: at },
			area: 'access',
			action: 'remove',
			OR: [
				{ targetUserId: userId },
				{
					targetKind: 'team',
					targetId: { in: teams.map((t) => t.teamId) },
				},
			],
		},
	});
	return taken ? tx.user.findUnique({ where: { id: userId } }) : null;
}

/// Where a late issue takes the device from, and since when it was there. One
/// that a count here, closed after `at`, took out of stock is taken from its
/// place there: `missedBy` is that count. Not once it was booked anywhere since.
async function placeOf(
	tx: Tx,
	lot: Lot & { stockItems: StockItem[] },
	row: StockItem | undefined,
	spaceId: string,
	at: Date
) {
	const ids = await tx.$queryRaw<{ id: string }[]>`
		SELECT id FROM Movement
		WHERE productId = ${lot.productId}
			AND rowChanges LIKE ${`%${lot.id}%`}`;
	const movements = await tx.movement.findMany({
		where: { id: { in: ids.map((m) => m.id) } },
		orderBy: { seq: 'asc' },
	});
	const last = movements.at(-1);
	const missedBy =
		!lot.stockItems.length &&
		last?.spaceId === spaceId &&
		last.createdAt > at &&
		last.quantity?.isNeg() &&
		last.countSessionId;
	const place = missedBy
		? await tx.stockItem.findFirst({
				where: { id: last.stockItemId!, location: { deletedAt: null } },
			})
		: row;
	if (!place) return null;
	const came = movements
		.filter((m) =>
			(m.rowChanges as RowChange[]).some(
				(c) =>
					c.lotId === lot.id &&
					c.locationId === place.locationId &&
					!c.delta.startsWith('-')
			)
		)
		.map((m) => Math.min(+m.occurredAt, +m.createdAt));
	return { row: place, missedBy, since: Math.max(...came, 0) };
}

/// Hands a device out of the space: its booking (`issue`) and the assignment,
/// both or none, once per id. Late (`occurredAt`) it has happened already: what
/// changed since does not refuse it, unless somebody else has the device.
export async function issueDevice(
	actorId: string,
	input: {
		id: string;
		spaceId: string;
		lotId: string;
		userId?: string | null;
		personName?: string | null;
		dueOn?: Date | null;
		note?: string | null;
		projectId?: string | null;
		occurredAt?: Date | null;
		sentAt?: Date | null;
	}
) {
	const { id, spaceId, lotId, userId } = input;
	const projectId = input.projectId ?? undefined;
	const personName = input.personName?.trim() || undefined;
	const dueOn = input.dueOn ?? null;
	const note = cleanNote(input.note);
	if (!userId === !personName || (personName && personName.length > 100))
		invalid();
	const sent = serverTime(input.occurredAt, input.sentAt);
	const at = sent && new Date(Math.min(+sent, Date.now()));
	const payloadHash = hashOf(actorId, {
		type: 'issue',
		spaceId,
		lotId,
		userId: userId ?? undefined,
		personName,
		dueOn: dueOn?.toISOString().slice(0, 10),
		note,
		// Left out when unset, so hashes of earlier issues stay the same.
		occurredAt: input.occurredAt?.toISOString(),
		projectId,
	});
	return once(
		spaceId,
		id,
		payloadHash,
		(tx) => byId(tx, id),
		async (tx) => {
			await (at
				? assertModuleAt(tx, spaceId, 'assignments', at)
				: assertModule(tx, spaceId, 'assignments'));
			const ownerKey = await ownerOfSpace(spaceId, tx);
			await lockCatalog(tx, ownerKey);
			if (projectId) await assertOpen(tx, spaceId, projectId, at);
			const lot = await tx.lot.findFirst({
				where: {
					id: lotId,
					kind: 'serial',
					product: ownerWhere(ownerKey),
				},
				include: {
					stockItems: { where: { quantity: { gt: 0 } } },
					assignments: { orderBy: { returnedAt: 'desc' } },
				},
			});
			if (!lot) throw new HttpError(404, ErrorCodes.NOT_FOUND);
			if (lot.assignments.some((a) => !a.returnedAt))
				invalid('SERIAL_ISSUED', [lot.code]);
			const known = lot.stockItems.find((r) => r.spaceId === spaceId);
			const place = at && (await placeOf(tx, lot, known, spaceId, at));
			const row = place ? place.row : known;
			if (!row)
				return invalid(
					lot.stockItems.length
						? 'SERIAL_IN_OTHER_SPACE'
						: 'SERIAL_NOT_IN_STOCK',
					[lot.code]
				);
			const { timezone } = await tx.space.findUniqueOrThrow({
				where: { id: spaceId },
				select: { timezone: true },
			});
			if (dueOn && dueOn < dayIn(timezone, at ?? new Date(), 0))
				invalid('DUE_PAST');
			const person = await personOf(tx, {
				spaceId,
				ownerKey,
				userId,
				personName,
				at,
			});
			const back = lot.assignments[0]?.returnedAt ?? 0;
			await bookIn(
				tx,
				actorId,
				{
					movementId: id,
					spaceId,
					type: 'issue',
					productId: lot.productId,
					locationId: row.locationId,
					stockItemId: row.id,
					lotId,
					quantity: '1',
					note,
					projectId,
					occurredAt:
						at && new Date(Math.max(+at, +back, place!.since)),
				},
				payloadHash,
				{
					id,
					// Before the minimum stock is looked at, which counts it.
					onBooked: async (tx, { occurredAt: issuedAt }) => {
						await tx.assignment.create({
							data: {
								id,
								spaceId,
								lotId,
								openLotId: lotId,
								...person,
								dueOn,
								note,
								projectId,
								issuedAt,
							},
						});
						const { quantity } =
							await tx.stockItem.findUniqueOrThrow({
								where: { id: row.id },
							});
						// The count had taken it out already.
						if (place?.missedBy && quantity.isNeg())
							await correctRows(tx, {
								userId: actorId,
								session: { id: place.missedBy, spaceId },
								corrections: [
									{
										...changeOf(row, quantity.neg()),
										productId: lot.productId,
									},
								],
								occurredAt: issuedAt,
							});
					},
				}
			);
			return byId(tx, id);
		}
	);
}

/// Books a device back into a location of the space it was handed out from,
/// also with the module off. Late (`occurredAt`) as other bookings, but never
/// before the issue.
export async function returnDevice(
	actorId: string,
	input: {
		movementId: string;
		spaceId: string;
		assignmentId: string;
		locationId: string;
		note?: string | null;
		occurredAt?: Date | null;
		sentAt?: Date | null;
	}
) {
	const { movementId, spaceId, assignmentId: id, locationId } = input;
	const note = cleanNote(input.note);
	const at = serverTime(input.occurredAt, input.sentAt);
	const payloadHash = hashOf(actorId, {
		type: 'return',
		spaceId,
		assignmentId: id,
		locationId,
		note,
		occurredAt: input.occurredAt?.toISOString(),
	});
	return once(
		spaceId,
		movementId,
		payloadHash,
		(tx) => byId(tx, id),
		async (tx) => {
			const found = await tx.assignment.findFirst({
				where: { id, spaceId },
				include: { lot: true, issued: true },
			});
			if (!found) throw new HttpError(404, ErrorCodes.NOT_FOUND);
			if (found.returnedAt) invalid('ALREADY_RETURNED');
			await liveLocation(tx, spaceId, locationId).catch(() =>
				invalid('LOCATION_GONE')
			);
			const occurredAt =
				at &&
				new Date(Math.max(Math.min(+at, Date.now()), +found.issuedAt));
			const [row] = found.issued.rowChanges as RowChange[];
			// First: while somebody has it, nothing puts it in stock.
			await tx.assignment.update({
				where: { id },
				data: { openLotId: null, returnedAt: occurredAt ?? new Date() },
			});
			const booked = await bookIn(
				tx,
				actorId,
				{
					movementId,
					spaceId,
					type: 'return',
					productId: found.lot.productId,
					locationId,
					lotId: found.lotId,
					quantity: '1',
					expiresOn: dayDate(row!.expiresOn),
					openedOn: dayDate(row!.openedOn),
					note,
					projectId: found.projectId,
					occurredAt,
				},
				payloadHash
			);
			await tx.assignment.update({
				where: { id },
				data: {
					returnMovementId: movementId,
					returnedAt: booked.occurredAt,
				},
			});
			return byId(tx, id);
		}
	);
}

/// Whether the person has to do with devices handed out: with one of their
/// own, or in a space with the module on or something still out.
export async function concernsDevices(userId: string) {
	const spaces = await allSpaces(userId);
	return (
		spaces.some((s) => s.modules.includes('assignments')) ||
		(await prisma.assignment.count({
			where: {
				returnedAt: null,
				OR: [{ userId }, { spaceId: { in: spaces.map((s) => s.id) } }],
			},
		})) > 0
	);
}

function checkTake(take: number) {
	if (!Number.isInteger(take) || take < 1 || take > 1000) invalid();
}

const openIn = (
	spaceId: string,
	text?: string | null
): Prisma.AssignmentWhereInput => {
	const search = text?.trim();
	return {
		spaceId,
		returnedAt: null,
		...(search && {
			OR: [
				{ lot: { product: productSearch(search) } },
				{ lot: { code: { contains: search } } },
				{ personName: { contains: search } },
			],
		}),
	};
};
/// Overdue ones come first by themselves.
const byDue = [
	{ dueOn: { sort: 'asc', nulls: 'last' } },
	{ issuedAt: 'asc' },
	{ id: 'asc' },
] satisfies Prisma.AssignmentOrderByWithRelationInput[];

export async function listAssignments(
	spaceId: string,
	{ search, take }: { search?: string | null; take: number }
) {
	checkTake(take);
	const { timezone } = await prisma.space.findUniqueOrThrow({
		where: { id: spaceId },
		select: { timezone: true },
	});
	const found = await prisma.assignment.findMany({
		where: openIn(spaceId, search),
		include: assignmentInclude,
		orderBy: byDue,
		take: take + 1,
	});
	const open = openIn(spaceId);
	return {
		assignments: found.slice(0, take),
		hasMore: found.length > take,
		open: await prisma.assignment.count({ where: open }),
		overdue: await prisma.assignment.count({
			where: { ...open, dueOn: { lt: dayIn(timezone, new Date(), 0) } },
		}),
	};
}

/// shortcut: reads all matching assignments to group them (5,000 devices out:
/// 0.5 s for a page of 50 persons, 1 s and 2.1 MB for all 200 persons), page in
/// the database once a space has tens of thousands of devices out.
export async function listPersons(
	spaceId: string,
	{ search, take }: { search?: string | null; take: number }
) {
	checkTake(take);
	const persons = new Map<
		string,
		{ key: string; assignments: AssignmentRow[] }
	>();
	for (const row of await prisma.assignment.findMany({
		where: openIn(spaceId, search),
		include: assignmentInclude,
		orderBy: byDue,
	})) {
		const key = row.userId
			? `u:${row.userId}`
			: `n:${nameKey(row.personName)}`;
		const person = persons.get(key);
		if (person) person.assignments.push(row);
		else persons.set(key, { key, assignments: [row] });
	}
	const order = new Intl.Collator('de');
	const nameOf = (p: { assignments: AssignmentRow[] }) =>
		p.assignments[0]!.personName;
	const sorted = [...persons.values()].sort(
		(a, b) =>
			order.compare(nameOf(a), nameOf(b)) || a.key.localeCompare(b.key)
	);
	return {
		persons: sorted.slice(0, take),
		hasMore: sorted.length > take,
	};
}

/// The assignments of these bookings of issue and return, by booking.
export async function byMovement(ids: readonly string[], db: Tx = prisma) {
	const list = [...ids];
	const rows = await db.assignment.findMany({
		where: {
			OR: [{ id: { in: list } }, { returnMovementId: { in: list } }],
		},
		include: assignmentInclude,
	});
	return new Map(
		rows.flatMap((a) => [
			[a.id, a] as const,
			...(a.returnMovementId ? [[a.returnMovementId, a] as const] : []),
		])
	);
}

/// The name to show: once the device is back it goes with the account, as in
/// the history.
export async function shownNames(
	rows: Pick<AssignmentRow, 'userId' | 'returnedAt' | 'personName'>[]
) {
	const live = new Set(
		(
			await prisma.user.findMany({
				where: {
					id: {
						in: rows.flatMap((a) =>
							a.userId && a.returnedAt ? [a.userId] : []
						),
					},
				},
				select: { id: true },
			})
		).map((u) => u.id)
	);
	return (a: (typeof rows)[number]) =>
		a.userId && a.returnedAt && !live.has(a.userId) ? '' : a.personName;
}

/// Who had the device, by the booking of issue or return, for the files.
export async function personByMovement(
	movements: { id: string; type: string }[]
) {
	const found = await byMovement(
		movements
			.filter((m) => m.type === 'issue' || m.type === 'return')
			.map((m) => m.id)
	);
	const nameOf = await shownNames([...found.values()]);
	return (id: string) => {
		const assignment = found.get(id);
		return assignment ? nameOf(assignment) : '';
	};
}
