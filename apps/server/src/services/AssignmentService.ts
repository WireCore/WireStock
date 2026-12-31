import prisma from '../database.js';
import { Prisma } from '../generated/prisma/client.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';
import type { RowChange } from './CountState.js';
import { dayDate } from './CountState.js';
import { assertModule } from './modules.js';
import {
	lockCatalog,
	ownerOfSpace,
	ownerWhere,
	productSearch,
	withCodes,
} from './ProductService.js';
import { peopleOf } from './SpaceService.js';
import {
	bookIn,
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

/// The account with access to the space, or the free name.
async function personOf(
	tx: Tx,
	spaceId: string,
	{ userId, personName }: { userId?: string | null; personName?: string }
) {
	if (!userId) return { userId: null, personName: personName! };
	const person = (await peopleOf(tx, spaceId)).find((p) => p.id === userId);
	return person
		? { userId, personName: person.name }
		: invalid('NOT_A_MEMBER');
}

/// Hands a device out of the space: its booking (`issue`) and the assignment,
/// both or none, once per id.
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
	}
) {
	const { id, spaceId, lotId, userId } = input;
	const personName = input.personName?.trim() || undefined;
	const dueOn = input.dueOn ?? null;
	const note = cleanNote(input.note);
	if (!userId === !personName || (personName && personName.length > 100))
		invalid();
	const payloadHash = hashOf(actorId, {
		type: 'issue',
		spaceId,
		lotId,
		userId: userId ?? undefined,
		personName,
		dueOn: dueOn?.toISOString().slice(0, 10),
		note,
	});
	return once(
		spaceId,
		id,
		payloadHash,
		(tx) => byId(tx, id),
		async (tx) => {
			await assertModule(tx, spaceId, 'assignments');
			const ownerKey = await ownerOfSpace(spaceId, tx);
			await lockCatalog(tx, ownerKey);
			const lot = await tx.lot.findFirst({
				where: {
					id: lotId,
					kind: 'serial',
					product: ownerWhere(ownerKey),
				},
				include: {
					stockItems: { where: { quantity: { gt: 0 } } },
					assignments: { where: { returnedAt: null } },
				},
			});
			if (!lot) throw new HttpError(404, ErrorCodes.NOT_FOUND);
			if (lot.assignments.length) invalid('SERIAL_ISSUED', [lot.code]);
			const row = lot.stockItems.find((r) => r.spaceId === spaceId);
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
			if (dueOn && dueOn < dayIn(timezone, new Date(), 0))
				invalid('DUE_PAST');
			const person = await personOf(tx, spaceId, { userId, personName });
			await bookIn(
				tx,
				actorId,
				{
					movementId: id,
					spaceId,
					type: 'issue',
					productId: lot.productId,
					locationId: row.locationId,
					lotId,
					quantity: '1',
					note,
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
								issuedAt,
							},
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

/// shortcut: reads all matching assignments to group them, page in the database
/// once a space has tens of thousands of devices out.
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
