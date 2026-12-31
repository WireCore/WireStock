import prisma from '../database.js';
import { Prisma, type ProjectStatus } from '../generated/prisma/client.js';
import { conflictError } from '../graphql/errors.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';
import { assignmentInclude } from './AssignmentService.js';
import { type By, changed, record } from './AuditService.js';
import { dayDate, dayText } from './CountState.js';
import { assertMovementId } from './LocationService.js';
import { assertModule, assertModuleAt } from './modules.js';
import {
	optionalText,
	type OwnerKey,
	ownerOfSpace,
	ownerWhere,
	sameName,
	text,
	withCodes,
} from './ProductService.js';
import type { ProjectName } from './projectName.js';
import { hashOf } from './StockService.js';
import { inCatalog } from './SupplierService.js';

type Tx = Prisma.TransactionClient;
const { Decimal, sql } = Prisma;

function invalid(message: string, reason?: string): never {
	throw Object.assign(new HttpError(400, ErrorCodes.VALIDATION, reason), {
		message,
	});
}

type Page = { take: number; skip: number };
/// One more than asked for tells whether there are more.
function pageOf({ take, skip }: Page) {
	if (!Number.isInteger(take) || take < 1 || take > 200)
		invalid('Invalid take');
	if (!Number.isInteger(skip) || skip < 0) invalid('Invalid skip');
	return { take: take + 1, skip };
}

/// The projects the space booked on: all that it shows with the module off.
export const usedIn = (spaceId: string): Prisma.ProjectWhereInput => ({
	OR: [
		{ movements: { some: { spaceId } } },
		{ assignments: { some: { spaceId } } },
	],
});

export const isUsedIn = async (spaceId: string, id?: string) =>
	(await prisma.project.count({
		where: { ...usedIn(spaceId), ...(id && { id }) },
		take: 1,
	})) > 0;

export const findProject = (ownerKey: OwnerKey, id: string) =>
	prisma.project.findFirst({ where: { id, ...ownerWhere(ownerKey) } });

/// The newest first. `lastUsed`: what the caller booked on last in the space, as
/// long as it takes withdrawals.
export async function listProjects(
	ownerKey: OwnerKey,
	{ userId, spaceId }: By,
	{
		search,
		status,
		...page
	}: Page & { search?: string | null; status?: ProjectStatus[] | null }
) {
	const contains = search?.normalize('NFC').trim();
	const rows = await prisma.project.findMany({
		where: {
			...ownerWhere(ownerKey),
			...(status && { status: { in: status } }),
			...(contains && {
				OR: [
					{ name: { contains } },
					{ number: { contains } },
					{ customer: { contains } },
				],
			}),
		},
		orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
		...pageOf(page),
	});
	const last = await prisma.movement.findFirst({
		where: {
			spaceId,
			userId,
			projectId: { not: null },
			type: { in: ['consume', 'issue'] },
		},
		orderBy: { seq: 'desc' },
		include: { project: true },
	});
	return {
		projects: rows.slice(0, page.take),
		hasMore: rows.length > page.take,
		lastUsed: last?.project?.status === 'closed' ? null : last?.project,
	};
}

/// When something of these spaces was last taken on each project.
export async function lastWithdrawals(ids: string[], spaceIds: string[]) {
	const rows = await prisma.movement.groupBy({
		by: ['projectId'],
		where: {
			projectId: { in: ids },
			type: 'consume',
			spaceId: { in: spaceIds },
		},
		_max: { occurredAt: true },
	});
	return new Map(rows.map((r) => [r.projectId!, r._max.occurredAt]));
}

export type ProjectInput = {
	name?: string | null;
	number?: string | null;
	customer?: string | null;
	note?: string | null;
};

/// Validated columns for the fields present in `input`; `null` clears, the name
/// it keeps.
function columns({ name, number, customer, note }: ProjectInput) {
	const clean = (value: string | null, what: string, max: number) =>
		optionalText(value?.normalize('NFC'), what, max);
	return {
		...(name != null && {
			name: text(name.normalize('NFC'), 'name', 255),
		}),
		...(number !== undefined && { number: clean(number, 'number', 64) }),
		...(customer !== undefined && {
			customer: clean(customer, 'customer', 255),
		}),
		...(note !== undefined && { note: clean(note, 'note', 1000) }),
	};
}

async function assertNumberFree(
	tx: Tx,
	ownerKey: OwnerKey,
	number: string,
	ownId?: string
) {
	// The column collation ignores case and accents; JS decides on accents.
	const found = await tx.project.findMany({
		where: { ...ownerWhere(ownerKey), number },
	});
	if (found.some((p) => p.id !== ownId && sameName(p.number!, number)))
		invalid('Number already used', 'PROJECT_NUMBER_TAKEN');
}

const recordProject = (
	tx: Tx,
	{ userId, spaceId }: By,
	ownerKey: OwnerKey,
	{ id, name }: ProjectName,
	change: {
		action: 'create' | 'update' | 'close' | 'reopen' | 'delete';
		before?: Record<string, unknown>;
		after?: Record<string, unknown>;
	}
) =>
	record(
		tx,
		ownerKey,
		{ userId, viaSpaceId: spaceId },
		{ area: 'catalog', kind: 'project', id, name, ...change }
	);

/// Once per id: a retry with the same content gives the stored one.
export async function createProject(
	by: By,
	ownerKey: OwnerKey,
	{ id, ...input }: ProjectInput & { id: string; name: string }
) {
	assertMovementId(id);
	const data = columns(input);
	const name = data.name ?? invalid('Invalid name');
	const createHash = hashOf(by.userId, {
		name,
		number: data.number ?? null,
		customer: data.customer ?? null,
		note: data.note ?? null,
	});
	return inCatalog(ownerKey, async (tx) => {
		await assertModule(tx, by.spaceId, 'projects');
		const stored = await tx.project.findUnique({ where: { id } });
		if (stored) {
			const { ownerUserId, organizationId } = ownerWhere(ownerKey);
			if (
				stored.ownerUserId !== (ownerUserId ?? null) ||
				stored.organizationId !== (organizationId ?? null)
			)
				invalid('Id already used');
			if (stored.createHash !== createHash)
				invalid('Already saved', 'PROJECT_STORED');
			return stored;
		}
		if (data.number) await assertNumberFree(tx, ownerKey, data.number);
		const project = await tx.project.create({
			data: { ...data, ...ownerWhere(ownerKey), id, name, createHash },
		});
		await recordProject(tx, by, ownerKey, project, { action: 'create' });
		return project;
	});
}

async function stored(tx: Tx, id: string) {
	const now = await tx.project.findUnique({ where: { id } });
	return now ?? invalid('Project is gone', 'PROJECT_GONE');
}
/// Nobody overwrites what changed since they saw it.
function assertSeen(now: Awaited<ReturnType<typeof stored>>, revision: number) {
	if (now.revision === revision) return;
	const { id, name, number, customer, note, status } = now;
	throw conflictError({
		id,
		name,
		number,
		customer,
		note,
		status,
		revision: now.revision,
	});
}

/// What is saved already is no conflict: the retry after a lost answer.
export async function updateProject(
	by: By,
	ownerKey: OwnerKey,
	id: string,
	{ revision, ...input }: ProjectInput & { revision: number }
) {
	const data = columns(input);
	return inCatalog(ownerKey, async (tx) => {
		await assertModule(tx, by.spaceId, 'projects');
		const now = await stored(tx, id);
		const diff = changed(now, data);
		if (!diff) return now;
		assertSeen(now, revision);
		if (data.number) await assertNumberFree(tx, ownerKey, data.number, id);
		const project = await tx.project.update({
			where: { id },
			data: { ...data, revision: { increment: 1 } },
		});
		await recordProject(tx, by, ownerKey, project, {
			action: 'update',
			...diff,
		});
		return project;
	});
}

/// Closes it, or opens it again.
export function setClosed(
	by: By,
	ownerKey: OwnerKey,
	id: string,
	{ revision, closed }: { revision: number; closed: boolean }
) {
	return inCatalog(ownerKey, async (tx) => {
		await assertModule(tx, by.spaceId, 'projects');
		const now = await stored(tx, id);
		if ((now.status === 'closed') === closed) return now;
		assertSeen(now, revision);
		const status = closed
			? 'closed'
			: (await tx.movement.count({
						where: { projectId: id, type: 'consume' },
						take: 1,
				  }))
				? 'running'
				: 'planned';
		const project = await tx.project.update({
			where: { id },
			data: {
				status,
				closedAt: closed ? new Date() : null,
				revision: { increment: 1 },
			},
		});
		await recordProject(tx, by, ownerKey, project, {
			action: closed ? 'close' : 'reopen',
		});
		return project;
	});
}

/// Only one nobody booked on: whoever may not read where is told to close it.
export function deleteProject(
	by: By,
	ownerKey: OwnerKey,
	id: string,
	revision: number
) {
	return inCatalog(ownerKey, async (tx) => {
		await assertModule(tx, by.spaceId, 'projects');
		const now = await stored(tx, id);
		assertSeen(now, revision);
		const of = { where: { projectId: id }, take: 1 };
		if ((await tx.movement.count(of)) || (await tx.assignment.count(of)))
			invalid('Project has bookings: close it', 'PROJECT_USED');
		await tx.project.delete({ where: { id } });
		await recordProject(tx, by, ownerKey, now, { action: 'delete' });
		return true;
	});
}

const inSpaceCatalog = async (tx: Tx, spaceId: string, id: string) =>
	(await tx.project.findFirst({
		where: { id, ...ownerWhere(await ownerOfSpace(spaceId, tx)) },
	})) ?? invalid('Project is gone', 'PROJECT_GONE');

/// A withdrawal on the project, or a device handed out for it: now, or at `at`,
/// before it was closed. The caller holds the catalog lock.
export async function assertOpen(
	tx: Tx,
	spaceId: string,
	id: string,
	at?: Date | null
) {
	await (at
		? assertModuleAt(tx, spaceId, 'projects', at)
		: assertModule(tx, spaceId, 'projects'));
	const { closedAt } = await inSpaceCatalog(tx, spaceId, id);
	if (closedAt && !(at && at < closedAt))
		invalid('Project is closed', 'PROJECT_CLOSED');
}

/// The first withdrawal starts it. One closed meanwhile stays closed.
export const started = (tx: Tx, id: string) =>
	tx.project.updateMany({
		where: { id, status: 'planned' },
		data: { status: 'running' },
	});

/// Material: what was withdrawn less what came back. A device handed out for the
/// project is lent, no material.
const isMaterial = sql`m.type IN ('consume', 'receive')`;

/// The bookings of a project for material that was taken from these spaces,
/// wherever it came back to.
const ofSpaces = (id: string, spaceIds: string[]) =>
	sql`m.projectId = ${id} AND ${isMaterial} AND m.takenFromId IN (${Prisma.join(spaceIds)})`;

/// What is out on the project of a product, by the space, lot and dates it was
/// taken with. shortcut: at most 1,000 of them, page them once a project has
/// more devices of one product.
export async function partsOut(
	db: Tx,
	id: string,
	productId: string,
	spaceIds: string[],
	/// Of this lot only.
	lotId?: string | null
) {
	const rows = await db.$queryRaw<
		{
			spaceId: string;
			lotId: string | null;
			expiresOn: string | null;
			openedOn: string | null;
			quantity: Prisma.Decimal;
		}[]
	>`
		SELECT m.takenFromId AS spaceId, c.lotId, c.expiresOn, c.openedOn,
			-SUM(c.delta) AS quantity
		FROM Movement m, JSON_TABLE(m.rowChanges, '$[*]' COLUMNS (
			lotId VARCHAR(191) PATH '$.lotId',
			expiresOn VARCHAR(10) PATH '$.expiresOn',
			openedOn VARCHAR(10) PATH '$.openedOn',
			delta DECIMAL(18, 3) PATH '$.delta'
		)) c
		WHERE ${ofSpaces(id, spaceIds)} AND m.productId = ${productId}
			${lotId === undefined ? Prisma.empty : sql`AND c.lotId <=> ${lotId}`}
		GROUP BY m.takenFromId, c.lotId, c.expiresOn, c.openedOn
		HAVING SUM(c.delta) < 0
		ORDER BY c.expiresOn IS NULL, c.expiresOn, c.lotId, m.takenFromId, c.openedOn
		LIMIT 1000`;
	return rows.map((r) => ({
		...r,
		expiresOn: dayDate(r.expiresOn),
		openedOn: dayDate(r.openedOn),
	}));
}

/// Refuses to bring back more of this space, lot and dates than is out. The
/// caller holds the catalog lock.
export async function assertOnProject(
	tx: Tx,
	spaceId: string,
	id: string,
	back: {
		takenFromId: string;
		productId: string;
		lotId: string | null;
		expiresOn?: Date | null;
		openedOn?: Date | null;
		quantity: Prisma.Decimal;
	}
) {
	await inSpaceCatalog(tx, spaceId, id);
	const { productId, takenFromId, lotId } = back;
	const parts = await partsOut(tx, id, productId, [takenFromId], lotId);
	const part = parts.find(
		(p) =>
			dayText(p.expiresOn) === dayText(back.expiresOn ?? null) &&
			dayText(p.openedOn) === dayText(back.openedOn ?? null)
	);
	if (!part || back.quantity.gt(part.quantity))
		invalid('Not that much is on the project', 'NOT_ON_PROJECT');
}

/// The material list over these spaces, by product name.
export async function material(id: string, spaceIds: string[], page: Page) {
	const { take, skip } = pageOf(page);
	const from = ofSpaces(id, spaceIds);
	const sums = await prisma.$queryRaw<
		{ productId: string; quantity: Prisma.Decimal }[]
	>`
		SELECT p.id AS productId, -SUM(m.quantity) AS quantity
		FROM Movement m JOIN Product p ON p.id = m.productId
		WHERE ${from}
		GROUP BY p.id, p.name HAVING SUM(m.quantity) <> 0
		ORDER BY p.name, p.id LIMIT ${take} OFFSET ${skip}`;
	const shown = sums.slice(0, page.take);
	const ids = shown.map((s) => s.productId);
	const last = ids.length
		? await prisma.$queryRaw<
				{ productId: string; at: Date; userId: string; name: string }[]
			>`
		SELECT w.productId, w.occurredAt AS at, w.userId, COALESCE(u.name, '') AS name FROM (
			SELECT m.productId, m.userId, m.occurredAt, ROW_NUMBER() OVER (
				PARTITION BY m.productId ORDER BY m.occurredAt DESC, m.seq DESC
			) AS n
			FROM Movement m
			WHERE ${from} AND m.type = 'consume' AND m.productId IN (${Prisma.join(ids)})
		) w LEFT JOIN User u ON u.id = w.userId WHERE w.n = 1`
		: [];
	const products = await prisma.product.findMany({
		where: { id: { in: ids } },
		include: withCodes,
	});
	return {
		material: shown.map(({ productId, quantity }) => {
			const product = products.find((p) => p.id === productId)!;
			return {
				product,
				gone: product.deletedAt !== null,
				quantity: new Decimal(quantity),
				lastWithdrawal: last.find((l) => l.productId === productId)!,
			};
		}),
		hasMore: sums.length > page.take,
	};
}

/// Something is out on it that was taken from other spaces than these, which is
/// all their readers learn of it.
export async function moreElsewhere(id: string, spaceIds: string[]) {
	const [other] = await prisma.$queryRaw<unknown[]>`
		SELECT 1 FROM Movement m
		WHERE m.projectId = ${id} AND ${isMaterial}
			AND m.takenFromId NOT IN (${Prisma.join(spaceIds)})
		GROUP BY m.productId HAVING SUM(m.quantity) <> 0 LIMIT 1`;
	return !!other;
}

/// The whole list in steps, for the files.
export async function* materialPages(id: string, spaceIds: string[]) {
	for (let skip = 0; ; skip += 200) {
		const page = await material(id, spaceIds, { take: 200, skip });
		yield page.material;
		if (!page.hasMore) return;
	}
}

/// The devices that are out for the project, handed out from these spaces.
export async function devicesOut(id: string, spaceIds: string[], take: number) {
	const out = { projectId: id, returnedAt: null };
	const found = await prisma.assignment.findMany({
		where: { ...out, spaceId: { in: spaceIds } },
		include: assignmentInclude,
		orderBy: [{ issuedAt: 'desc' }, { id: 'asc' }],
		take: pageOf({ take, skip: 0 }).take,
	});
	return {
		assignments: found.slice(0, take),
		hasMore: found.length > take,
		elsewhere:
			(await prisma.assignment.count({
				where: { ...out, spaceId: { notIn: spaceIds } },
				take: 1,
			})) > 0,
	};
}
