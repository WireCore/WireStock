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

/// Once per id: a retry with the same content gives the stored one, with the
/// module off, too.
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
		await assertModule(tx, by.spaceId, 'projects');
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
/// project is lent, no material. With the returns whose space was deleted.
const ofProjects = (ids: string[], productId?: string) => {
	const of = sql`projectId IN (${Prisma.join(ids)}) ${
		productId ? sql`AND productId = ${productId}` : Prisma.empty
	}`;
	return sql`(
		SELECT projectId, productId, takenFromId, quantity, rowChanges,
			projectValue AS value
		FROM Movement WHERE ${of} AND type IN ('consume', 'receive')
		UNION ALL
		SELECT projectId, productId, takenFromId, quantity, rowChanges, value
		FROM KeptReturn WHERE ${of}
	)`;
};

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
			value: Prisma.Decimal | null;
		}[]
	>`
		SELECT m.takenFromId AS spaceId, c.lotId, c.expiresOn, c.openedOn,
			-SUM(c.delta) AS quantity,
			SUM(m.value * ABS(c.delta) / ABS(m.quantity)) AS value
		FROM ${ofProjects([id], productId)} m, JSON_TABLE(m.rowChanges, '$[*]' COLUMNS (
			lotId VARCHAR(191) PATH '$.lotId',
			expiresOn VARCHAR(10) PATH '$.expiresOn',
			openedOn VARCHAR(10) PATH '$.openedOn',
			delta DECIMAL(18, 3) PATH '$.delta'
		)) c
		WHERE m.takenFromId IN (${Prisma.join(spaceIds)})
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

/// Refuses to bring back more of this space, lot and dates than is out. Tells
/// what that takes off the value of the project (negative): its share of what
/// these withdrawals were worth. The caller holds the catalog lock.
export async function valueOfReturn(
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
	return part.value === null
		? null
		: new Decimal(part.value)
				.times(back.quantity)
				.div(part.quantity)
				.neg()
				.toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
}

/// What material is worth, for `canSeePrices`: `value` to the cent, null while
/// no price was known at any withdrawal; `incomplete`: at some it was not.
export type Value = {
	value: string | null;
	incomplete: boolean;
};

const ZERO = new Decimal(0);
const cents = (value: Prisma.Decimal | null) =>
	value && new Decimal(value).toFixed(2);

const WORTH = sql`ROUND(SUM(m.value), 2) AS value,
	SUM(IF(m.value IS NULL, m.quantity, 0)) <> 0 AS incomplete`;

/// The whole value of the material on each project over these spaces: the sum
/// of the rounded lines of its list. Zero with nothing on it.
export async function materialValues(ids: string[], spaceIds: string[]) {
	const rows =
		ids.length && spaceIds.length
			? await prisma.$queryRaw<
					{
						projectId: string;
						value: Prisma.Decimal | null;
						incomplete: unknown;
					}[]
				>`
		SELECT l.projectId, SUM(l.value) AS value, MAX(l.incomplete) AS incomplete
		FROM (
			SELECT m.projectId, m.productId, ${WORTH} FROM ${ofProjects(ids)} m
			WHERE m.takenFromId IN (${Prisma.join(spaceIds)})
			GROUP BY m.projectId, m.productId HAVING SUM(m.quantity) <> 0
		) l GROUP BY l.projectId`
			: [];
	const found = new Map(rows.map((r) => [r.projectId, r]));
	return ids.map((id): Value => {
		const row = found.get(id);
		return {
			value: cents(row ? row.value : ZERO),
			incomplete: Number(row?.incomplete ?? 0) > 0,
		};
	});
}

/// What is out on the projects over these spaces, by project and product name,
/// with the last withdrawal.
async function sums(ids: string[], spaceIds: string[], limit = Prisma.empty) {
	const found = await prisma.$queryRaw<
		{
			projectId: string;
			productId: string;
			name: string;
			baseUnit: string;
			quantity: Prisma.Decimal;
			value: Prisma.Decimal | null;
			incomplete: unknown;
			exact: Prisma.Decimal | null;
		}[]
	>`
		SELECT m.projectId, p.id AS productId, p.name, p.baseUnit,
			-SUM(m.quantity) AS quantity, ${WORTH}, SUM(m.value) AS exact
		FROM ${ofProjects(ids)} m JOIN Product p ON p.id = m.productId
		WHERE m.takenFromId IN (${Prisma.join(spaceIds)})
		GROUP BY m.projectId, p.id, p.name, p.baseUnit HAVING SUM(m.quantity) <> 0
		ORDER BY m.projectId, p.name, p.id ${limit}`;
	if (!found.length) return [];
	const products = [...new Set(found.map((s) => s.productId))];
	const last = await prisma.$queryRaw<
		{
			projectId: string;
			productId: string;
			at: Date;
			userId: string;
			name: string;
		}[]
	>`
		SELECT w.projectId, w.productId, w.occurredAt AS at, w.userId, COALESCE(u.name, '') AS name FROM (
			SELECT m.projectId, m.productId, m.userId, m.occurredAt, ROW_NUMBER() OVER (
				PARTITION BY m.projectId, m.productId ORDER BY m.occurredAt DESC, m.seq DESC
			) AS n
			FROM Movement m
			WHERE m.projectId IN (${Prisma.join(ids)}) AND m.type = 'consume'
				AND m.takenFromId IN (${Prisma.join(spaceIds)})
				AND m.productId IN (${Prisma.join(products)})
		) w LEFT JOIN User u ON u.id = w.userId WHERE w.n = 1`;
	const key = (r: { projectId: string; productId: string }) =>
		`${r.projectId} ${r.productId}`;
	const byKey = new Map(last.map((l) => [key(l), l]));
	return found.map(({ exact, ...s }) => {
		const quantity = new Decimal(s.quantity);
		const incomplete = Number(s.incomplete) > 0;
		return {
			...s,
			quantity,
			value: cents(s.value),
			incomplete,
			average:
				exact === null || incomplete
					? null
					: new Decimal(exact)
							.div(quantity)
							.toDecimalPlaces(4, Decimal.ROUND_HALF_UP),
			lastWithdrawal: byKey.get(key(s))!,
		};
	});
}

/// The material list over these spaces, by product name.
export async function material(id: string, spaceIds: string[], page: Page) {
	const { take, skip } = pageOf(page);
	const found = await sums([id], spaceIds, sql`LIMIT ${take} OFFSET ${skip}`);
	const shown = found.slice(0, page.take);
	const products = await prisma.product.findMany({
		where: { id: { in: shown.map((s) => s.productId) } },
		include: withCodes,
	});
	return {
		material: shown.map(({ productId, ...line }) => {
			const product = products.find((p) => p.id === productId)!;
			return { ...line, product, gone: product.deletedAt !== null };
		}),
		hasMore: found.length > page.take,
	};
}

/// The projects on which something is out that was taken from other spaces than
/// these, which is all their readers learn of it.
async function withMore(ids: string[], spaceIds: string[]) {
	const rows = await prisma.$queryRaw<{ projectId: string }[]>`
		SELECT DISTINCT o.projectId FROM (
			SELECT m.projectId FROM ${ofProjects(ids)} m
			WHERE m.takenFromId NOT IN (${Prisma.join(spaceIds)})
			GROUP BY m.projectId, m.productId HAVING SUM(m.quantity) <> 0
		) o`;
	return new Set(rows.map((r) => r.projectId));
}
export const moreElsewhere = async (id: string, spaceIds: string[]) =>
	(await withMore([id], spaceIds)).has(id);

/// The whole lists of several projects at once, for the files.
export async function materialOf(ids: string[], spaceIds: string[]) {
	if (!ids.length) return [];
	const [found, more] = await Promise.all([
		sums(ids, spaceIds),
		withMore(ids, spaceIds),
	]);
	const byProject = new Map<string, typeof found>(ids.map((id) => [id, []]));
	for (const s of found) byProject.get(s.projectId)!.push(s);
	return ids.map((id) => ({
		material: byProject.get(id)!,
		elsewhere: more.has(id),
	}));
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
