import prisma from '../database.js';
import {
	type CountSession,
	type Lot,
	Prisma,
	type Product,
} from '../generated/prisma/client.js';
import { conflictError } from '../graphql/errors.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';
import { record, spaceScope } from './AuditService.js';
import {
	addsBeside,
	closedLines,
	type CountedRow,
	dayDate,
	dayText,
	differs,
	type KnownRow,
	knownRows,
	type Line,
	namesRow,
	OPEN_COUNT,
	openLines,
	rowKey,
	type RowKey,
	type StoredRow,
} from './CountState.js';
import type { ExportLocale } from './ExportService.js';
import { subtreeIds } from './LocationService.js';
import { syncMinStock, underBookingLocks } from './MinStockService.js';
import { activeModules } from './modules.js';
import { idOrMerged, toBase, withCodes } from './ProductService.js';
import {
	assertDevices,
	changeOf,
	assertSerials,
	correctRows,
	hashOf,
	lotOf,
	ofProductOrMerged,
	otherLotDate,
	serverTime,
} from './StockService.js';

type Tx = Prisma.TransactionClient;
const { Decimal } = Prisma;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/// Rows of one line that can be counted one by one.
/// Every device at a place is a row of its own.
const MAX_ROWS = 1000;
/// Places that can be chosen for a count.
const MAX_PLACES = 500;

function invalid(
	message: string,
	reason?: string,
	extra?: Record<string, unknown>
): never {
	throw Object.assign(
		new HttpError(400, ErrorCodes.VALIDATION, reason, extra),
		{ message }
	);
}

const withPlaces = {
	places: true,
	space: { select: { name: true, timezone: true } },
} satisfies Prisma.CountSessionInclude;
type Session = Prisma.CountSessionGetPayload<{ include: typeof withPlaces }>;

export const findCount = (id: string) =>
	prisma.countSession.findUnique({ where: { id } });

/// All places of the space, deleted ones too: old counts still name them.
const placesOf = (tx: Tx, spaceId: string) =>
	tx.location.findMany({ where: { spaceId } });
type Places = Awaited<ReturnType<typeof placesOf>>;

/// "Halle / Regal 1".
export function pathOf(places: Places, id: string): string[] {
	const path: string[] = [];
	for (
		let at = places.find((l) => l.id === id);
		at && path.length < places.length;
		at = places.find((l) => l.id === at?.parentId)
	)
		path.unshift(at.name);
	return path;
}

/// A count is called after its places: "Halle / Regal 1 und Regal 2".
function nameOf(session: Session, places: Places, locale: ExportLocale) {
	const de = locale === 'de';
	const { name } = session.space;
	if (session.wholeSpace) return de ? `${name} komplett` : `All of ${name}`;
	const paths = session.places
		.filter((p) => p.root)
		.map((p) => pathOf(places, p.locationId))
		.sort((a, b) =>
			a.join().localeCompare(b.join(), locale, { numeric: true })
		);
	const above = (path: string[]) => path.slice(0, -1).join(' / ');
	const parent = above(paths[0] ?? []);
	const together = parent && paths.every((p) => above(p) === parent);
	const names = paths.map((p) => (together ? p.at(-1)! : p.join(' / ')));
	const more = names.length - 3;
	if (more > 1)
		names.splice(3, more, de ? `${more} weitere` : `${more} more`);
	const list = new Intl.ListFormat(locale).format(names);
	return together ? `${parent} / ${list}` : list;
}

/// A count is recorded under the names of its places (the space's, for all).
async function recordCount(
	tx: Tx,
	userId: string,
	id: string,
	action: 'start' | 'reopen' | 'close' | 'cancel'
) {
	const session = await tx.countSession.findUniqueOrThrow({
		where: { id },
		include: withPlaces,
	});
	const { spaceId, space, wholeSpace } = session;
	const places = await placesOf(tx, spaceId);
	const names = session.places
		.filter((p) => p.root)
		.map((p) => pathOf(places, p.locationId).join(' / '))
		.sort();
	await record(
		tx,
		spaceScope(spaceId),
		{ userId },
		{
			area: 'locations',
			kind: 'count',
			id,
			name: wholeSpace ? space.name : names.join(', '),
			action,
		}
	);
}

/// Refuses (`IN_COUNT`) while an open count of any space has a count of one of
/// the products. Names it if it is in a space that `mayRead` allows.
export async function assertNotInCount(
	tx: Tx,
	productIds: string[],
	mayRead: (spaceId: string) => Promise<boolean>,
	locale: ExportLocale
) {
	const sessions = await tx.countSession.findMany({
		where: {
			status: { in: [...OPEN_COUNT] },
			entries: { some: { productId: { in: productIds } } },
		},
		include: withPlaces,
		orderBy: { startedAt: 'asc' },
	});
	if (!sessions.length) return;
	for (const s of sessions) {
		if (!(await mayRead(s.spaceId))) continue;
		const name = nameOf(s, await placesOf(tx, s.spaceId), locale);
		invalid('Product is being counted', 'IN_COUNT', {
			count: { id: s.id, name },
		});
	}
	invalid('Product is being counted', 'IN_COUNT');
}

/// The lines by place and product, with both.
async function shownLines(
	tx: Tx,
	session: Session,
	places: Places,
	only?: { productId: string; locationId: string }
) {
	const lines = await (session.status === 'closed'
		? closedLines(tx, session.id, only)
		: openLines(tx, session, only));
	const ids = [...new Set(lines.map((l) => l.productId))];
	const products = new Map<
		string,
		Prisma.ProductGetPayload<{ include: typeof withCodes }>
	>();
	for (let i = 0; i < ids.length; i += 1000)
		for (const p of await tx.product.findMany({
			where: { id: { in: ids.slice(i, i + 1000) } },
			include: withCodes,
		}))
			products.set(p.id, p);
	const paths = new Map(
		places.map((l) => [l.id, pathOf(places, l.id).join(' / ')])
	);
	const byName = new Intl.Collator('de', { numeric: true }).compare;
	return lines
		.map((line) => ({
			...line,
			id: `${session.id}:${line.locationId}:${line.productId}`,
			difference: line.counted?.minus(line.expected ?? 0) ?? null,
			withheld: line.rows.some((r) => r.withheld),
			product: products.get(line.productId)!,
			location: places.find((l) => l.id === line.locationId)!,
			path: paths.get(line.locationId)!,
		}))
		.sort(
			(a, b) =>
				byName(a.path, b.path) || byName(a.product.name, b.product.name)
		);
}
export type ShownLine = Awaited<ReturnType<typeof shownLines>>[number];

/// The session as the API shows it. The amounts of an open one are worked out
/// now, those of a closed one were stored by closing.
async function shown(
	tx: Tx,
	session: Session,
	locale: ExportLocale,
	places: Places
) {
	const open = OPEN_COUNT.some((s) => s === session.status);
	const lines = open ? await shownLines(tx, session, places) : null;
	const people = await tx.countEntry.findMany({
		where: { sessionId: session.id },
		distinct: ['userId'],
		select: { userId: true },
		orderBy: { seq: 'asc' },
	});
	return {
		...session,
		name: nameOf(session, places, locale),
		locations: session.places
			.filter((p) => p.root)
			.map((p) => places.find((l) => l.id === p.locationId)!),
		locationIds: session.places.map((p) => p.locationId),
		countedLines:
			lines?.filter((l) => l.counted).length ?? session.countedLines ?? 0,
		totalLines: lines?.length ?? session.totalLines ?? 0,
		differences: lines?.filter(differs).length ?? session.differences ?? 0,
		countedByIds: people.map((p) => p.userId),
		/// A cancelled count has no lines any more.
		lines: async ({
			countedOnly,
		}: { countedOnly?: boolean | null } = {}) => {
			const all =
				lines ??
				(session.status === 'closed'
					? await shownLines(prisma, session, places)
					: []);
			return countedOnly ? all.filter((l) => l.counted) : all;
		},
	};
}
export type ShownCount = Awaited<ReturnType<typeof shown>>;

async function show(tx: Tx, id: string, locale: ExportLocale) {
	const session = await tx.countSession.findUniqueOrThrow({
		where: { id },
		include: withPlaces,
	});
	return shown(tx, session, locale, await placesOf(tx, session.spaceId));
}

export const getCount = (id: string, locale: ExportLocale) =>
	show(prisma, id, locale);

/// Open ones first, then the newest.
export async function listCounts(
	spaceId: string,
	openOnly: boolean,
	locale: ExportLocale
) {
	// shortcut: all counts of the space at once, page them when spaces have
	// hundreds.
	const sessions = await prisma.countSession.findMany({
		where: {
			spaceId,
			...(openOnly && { status: { in: [...OPEN_COUNT] } }),
		},
		include: withPlaces,
		orderBy: [{ startedAt: 'desc' }, { id: 'asc' }],
	});
	const isOpen = (s: CountSession) =>
		Number(OPEN_COUNT.some((o) => o === s.status));
	const places = await placesOf(prisma, spaceId);
	const list: ShownCount[] = [];
	for (const s of sessions.sort((a, b) => isOpen(b) - isOpen(a)))
		list.push(await shown(prisma, s, locale, places));
	return list;
}

export async function startCount(
	userId: string,
	input: { id: string; spaceId: string; locationIds: string[] },
	locale: ExportLocale
) {
	const { id, spaceId } = input;
	if (!UUID.test(id)) invalid('Invalid id');
	if (input.locationIds.length > MAX_PLACES) invalid('Invalid locationIds');
	const wanted = [...new Set(input.locationIds)];
	return underBookingLocks(spaceId, async (tx) => {
		const live = await tx.location.findMany({
			where: { spaceId, deletedAt: null },
		});
		// A place below another chosen one says nothing new.
		const inside = new Set(
			wanted.flatMap((l) => subtreeIds(live, l).slice(1))
		);
		const roots = wanted.filter((l) => !inside.has(l));
		const known = await tx.countSession.findUnique({
			where: { id },
			include: { places: true },
		});
		if (known) {
			const same =
				known.spaceId === spaceId &&
				known.startedById === userId &&
				wanted.every((l) =>
					known.places.some((p) => p.locationId === l)
				) &&
				known.places.every(
					(p) => !p.root || wanted.includes(p.locationId)
				);
			if (!same) invalid('Id already used for another count');
			return show(tx, id, locale);
		}
		if (!(await activeModules(tx, spaceId)).includes('inventory')) {
			invalid('Stock counts are off', 'COUNT_MODULE_OFF');
		}
		if (!roots.length || roots.some((r) => !live.some((l) => l.id === r))) {
			invalid('Invalid locationIds');
		}
		const all = [
			...new Set(roots.flatMap((root) => subtreeIds(live, root))),
		];
		const other = await tx.countSession.findFirst({
			where: {
				spaceId,
				status: { in: [...OPEN_COUNT] },
				places: { some: { locationId: { in: all } } },
			},
			include: withPlaces,
			orderBy: { startedAt: 'asc' },
		});
		if (other) {
			const name = nameOf(other, await placesOf(tx, spaceId), locale);
			invalid(
				`These places are being counted already: ${name}`,
				'COUNT_OVERLAP',
				{ count: { id: other.id, name } }
			);
		}
		await tx.countSession.create({
			data: {
				id,
				spaceId,
				startedById: userId,
				startedAt: new Date(),
				wholeSpace: all.length === live.length,
				places: {
					create: all.map((locationId) => ({
						locationId,
						root: roots.includes(locationId),
					})),
				},
			},
		});
		await recordCount(tx, userId, id, 'start');
		return show(tx, id, locale);
	});
}

export type CountInput = {
	id: string;
	countId: string;
	productId: string;
	locationId: string;
	quantity?: string | null;
	rows?:
		| {
				expiresOn?: Date | null;
				openedOn?: Date | null;
				/// Null: the row without a lot. Absent (an app that knows no
				/// lots): all rows with these dates together.
				lotId?: string | null;
				/// All unopened goods of the lot together, without dates.
				unopenedOfLot?: boolean | null;
				quantity: string;
		  }[]
		| null;
	unitId?: string | null;
	unitFactor?: string | null;
	countedAt?: Date | null;
	/// The clock of the device when it sent the count.
	sentAt?: Date | null;
	expectedSeen?: string | null;
};

const notNegative = (value: string) => {
	const q = new Decimal(value);
	return q.gte(0) ? q : invalid('Invalid quantity');
};

/// The counted amounts in base units; row by row when `rows` is given.
async function amounts(tx: Tx, productId: string, input: CountInput) {
	const { unitId, unitFactor } = input;
	const entered = input.rows
		? input.rows.map((r) => notNegative(r.quantity))
		: [notNegative(input.quantity!)];
	const sum = (values: Prisma.Decimal[]) => {
		const all = values.reduce((a, b) => a.plus(b), new Decimal(0));
		return all.lt('1e15') ? all : invalid('Invalid quantity');
	};
	if (unitId == null) return { base: entered, quantity: sum(entered) };
	const unit = await tx.productUnit.findFirst({
		where: ofProductOrMerged(productId, unitId),
	});
	// With the factor the person saw a count whose unit is gone still arrives.
	const factor = unitFactor ?? unit?.factor ?? invalid('Invalid unit');
	const base = entered.map((q) => toBase(q, factor));
	return {
		base,
		quantity: sum(base),
		...(unit && {
			unitName: unit.name,
			unitFactor: factor,
			unitQuantity: sum(entered),
		}),
	};
}

function checkedCount(input: CountInput) {
	const { rows, unitId, unitFactor } = input;
	if (!UUID.test(input.id)) invalid('Invalid id');
	if ((input.quantity == null) === (rows == null)) {
		invalid('Either quantity or rows');
	}
	if (rows && (!rows.length || rows.length > MAX_ROWS)) {
		invalid('Invalid rows');
	}
	if (
		rows?.some(
			(r) => r.unopenedOfLot && (!r.lotId || r.expiresOn || r.openedOn)
		)
	) {
		invalid('Invalid rows');
	}
	const keys = rows?.map((r) => ({
		expiresOn: dayText(r.expiresOn ?? null),
		openedOn: dayText(r.openedOn ?? null),
		...(r.lotId === undefined
			? { allLots: true as const }
			: { lotId: r.lotId }),
	}));
	if (rows?.some((r) => r.lotId) && keys?.some((k) => 'allLots' in k)) {
		invalid('Invalid rows');
	}
	if (keys && new Set(keys.map(rowKey)).size < keys.length) {
		invalid('Invalid rows');
	}
	if (
		unitFactor != null &&
		(unitId == null || !new Decimal(unitFactor).gt(0))
	) {
		invalid('Invalid unitFactor');
	}
	return keys;
}

/// Stores what somebody counted. Idempotent on `id`; of several counts of a
/// line the latest `countedAt` counts, whatever arrives first.
export async function countLine(
	userId: string,
	spaceId: string,
	input: CountInput
): Promise<ShownLine> {
	const keys = checkedCount(input);
	const countedAt = serverTime(input.countedAt, input.sentAt);
	// Without the times: a phone may send a queued count with other ones.
	const payloadHash = hashOf(userId, [
		input.countId,
		input.productId,
		input.locationId,
		input.quantity == null ? null : new Decimal(input.quantity).toString(),
		input.rows?.map((r, i) => [
			// eslint-disable-next-line security/detect-object-injection -- array index
			rowKey(keys![i]!),
			new Decimal(r.quantity).toString(),
			...(r.unopenedOfLot ? ['unopened'] : []),
		]) ?? null,
		input.unitId ?? null,
		input.unitFactor == null
			? null
			: new Decimal(input.unitFactor).toString(),
	]);
	return underBookingLocks(spaceId, async (tx) => {
		const session = await tx.countSession.findUniqueOrThrow({
			where: { id: input.countId },
			include: withPlaces,
		});
		const answer = async (productId: string) => {
			const places = await placesOf(tx, spaceId);
			const [line] = await shownLines(tx, session, places, {
				productId,
				locationId: input.locationId,
			});
			return line!;
		};
		const done = await tx.countEntry.findUnique({
			where: { id: input.id },
		});
		if (done) {
			if (done.payloadHash !== payloadHash) {
				invalid('Id already used for another count');
			}
			return answer(done.productId);
		}
		const now = new Date();
		const at = new Date(
			Math.max(
				Math.min(countedAt?.getTime() ?? Infinity, +now),
				+session.startedAt
			)
		);
		if (session.status === 'closed') {
			invalid('The count is closed', 'COUNT_CLOSED');
		}
		if (session.status === 'cancelled') {
			invalid('The count was cancelled', 'COUNT_CANCELLED');
		}
		const submitted = session.status === 'submitted';
		if (submitted && at > session.submittedAt!) {
			invalid('The count waits for its check', 'COUNT_SUBMITTED');
		}
		if (!session.places.some((p) => p.locationId === input.locationId)) {
			invalid('Not a place of this count', 'COUNT_PLACE');
		}
		const product =
			(await tx.product.findFirst({
				where: { ...idOrMerged(input.productId), deletedAt: null },
			})) ?? invalid('Product is gone', 'PRODUCT_GONE');
		await assertNotMergedSince(tx, product, at);
		const { base, ...sums } = await amounts(tx, product.id, input);
		const place = { productId: product.id, locationId: input.locationId };
		const known = input.rows?.some((r) => r.lotId)
			? await knownRows(tx, spaceId, place, at)
			: [];
		const counted: CountedRow[] = [];
		for (const [i, key] of (keys ?? []).entries()) {
			const lotId = 'lotId' in key && key.lotId;
			const lot = lotId ? await lotOf(tx, product.id, lotId) : null;
			assertDevices(product, base.at(i)!, lot);
			const pile = !!input.rows!.at(i)!.unopenedOfLot;
			if (pile && lot!.kind === 'serial')
				invalid('One serial number for each device', 'SERIAL_COUNT');
			counted.push({
				...key,
				...(pile && {
					expiresOn: dayText(lot!.expiresOn),
					unopenedOfLot: true as const,
				}),
				...(lot &&
					!pile &&
					datesOf(
						lot,
						known.filter((r) => r.lotId === lot.id),
						input.rows!.at(i)!,
						base.at(i)!.isZero()
					)),
				...(lot && { lotId: lot.id }),
				...(lot?.kind === 'serial' && { serial: true }),
				quantity: base.at(i)!.toString(),
			});
		}
		const twice = (pile: CountedRow) =>
			counted.some(
				(r) => r !== pile && !r.openedOn && r.lotId === pile.lotId
			);
		if (
			new Set(counted.map(rowKey)).size < counted.length ||
			counted.some((r) => r.unopenedOfLot && twice(r))
		) {
			invalid('Invalid rows');
		}
		if (!keys) assertDevices(product, sums.quantity);
		await tx.countEntry.create({
			data: {
				id: input.id,
				sessionId: session.id,
				productId: product.id,
				locationId: input.locationId,
				...sums,
				rows: keys && counted,
				expectedSeen: input.expectedSeen,
				userId,
				countedAt: at,
				payloadHash,
			},
		});
		// The manager checks other amounts than they saw: `closeCount` refuses.
		if (submitted) {
			await tx.countSession.updateMany({
				where: { id: session.id },
				data: { revision: { increment: 1 } },
			});
		}
		return answer(product.id);
	});
}

/// The dates of the row somebody counted of a lot, never those of another row
/// than the one named. `known`: its rows there. Both dates sent (null is one,
/// left out is not) name a known row; an empty one only when counted as 0
/// (`none`), as goods are not found where nothing lies. A new row only where
/// the lot does not lie, or lies only in rows that cannot be the one meant: an
/// opening day none has, or unopened with the lot's date beside opened ones.
function datesOf(
	lot: Lot,
	known: KnownRow[],
	sent: { expiresOn?: Date | null; openedOn?: Date | null },
	none: boolean
): Pick<RowKey, 'expiresOn' | 'openedOn'> {
	const lotDate = dayText(lot.expiresOn);
	const expiresOn = dayText(sent.expiresOn ?? null);
	const openedOn = dayText(sent.openedOn ?? null);
	const complete =
		sent.expiresOn !== undefined && sent.openedOn !== undefined;
	if (
		complete &&
		known.some(
			(r) =>
				(r.held || none) &&
				r.expiresOn === expiresOn &&
				r.openedOn === openedOn
		)
	)
		return { expiresOn, openedOn };
	const there = known.filter((r) => r.held);
	const other = openedOn
		? there.every((r) => r.openedOn !== openedOn)
		: expiresOn === lotDate && there.every((r) => r.openedOn);
	if (there.length && !(complete && other)) {
		invalid('The lot lies here already: name the row', 'LOT_ROWS');
	}
	// Only an opened pack has a date of its own, an earlier one.
	const own = openedOn && expiresOn && (!lotDate || expiresOn < lotDate);
	if (expiresOn && expiresOn !== lotDate && !own) otherLotDate(lot);
	return { expiresOn: expiresOn ?? lotDate, openedOn };
}

/// Somebody who counted before two products became one counted only one of
/// them; as a count of both it would take the other's stock away.
async function assertNotMergedSince(tx: Tx, product: Product, at: Date) {
	const merged = await tx.product.count({
		where: { mergedIntoId: product.id, deletedAt: { gt: at } },
	});
	if (merged) invalid('Merged since it was counted', 'COUNT_MERGED');
}

type Step = {
	from: CountSession['status'][];
	/// Where the step has been done already: a retry changes nothing.
	done: CountSession['status'][];
	data: (now: Date) => Prisma.CountSessionUpdateManyMutationInput;
	/// Recorded as a change (`submitCount` is not: a step of the counting).
	records?: { userId: string; action: 'reopen' | 'close' | 'cancel' };
};

/// Changes the status for somebody who saw the current revision.
async function step(
	{ id, spaceId }: CountSession,
	revision: number,
	{ from, done, data, records }: Step,
	locale: ExportLocale,
	work?: (tx: Tx, session: Session, now: Date) => Promise<object>
) {
	return underBookingLocks(spaceId, async (tx) => {
		const session = await tx.countSession.findUniqueOrThrow({
			where: { id },
			include: withPlaces,
		});
		const { status } = session;
		if (!done.includes(status)) {
			if (!from.includes(status)) {
				invalid(
					`The count is ${status}`,
					`COUNT_${status.toUpperCase()}`
				);
			}
			if (session.revision !== revision) {
				throw conflictError({
					id,
					status,
					revision: session.revision,
				});
			}
			const now = new Date();
			const result = await work?.(tx, session, now);
			await tx.countSession.updateMany({
				where: { id },
				data: {
					...data(now),
					...result,
					revision: { increment: 1 },
				},
			});
			if (records)
				await recordCount(tx, records.userId, id, records.action);
		}
		return show(tx, id, locale);
	});
}

export const submitCount = (
	userId: string,
	session: CountSession,
	revision: number,
	locale: ExportLocale
) =>
	step(
		session,
		revision,
		{
			from: ['running'],
			done: ['submitted', 'closed'],
			data: (now) => ({
				status: 'submitted',
				submittedById: userId,
				submittedAt: now,
			}),
		},
		locale
	);

export const reopenCount = (
	userId: string,
	session: CountSession,
	revision: number,
	locale: ExportLocale
) =>
	step(
		session,
		revision,
		{
			from: ['submitted'],
			done: ['running'],
			data: () => ({
				status: 'running',
				submittedById: null,
				submittedAt: null,
			}),
			records: { userId, action: 'reopen' },
		},
		locale
	);

export const cancelCount = (
	userId: string,
	session: CountSession,
	revision: number,
	locale: ExportLocale
) =>
	step(
		session,
		revision,
		{
			from: ['running', 'submitted'],
			done: ['cancelled'],
			data: (now) => ({
				status: 'cancelled',
				closedById: userId,
				closedAt: now,
			}),
			records: { userId, action: 'cancel' },
		},
		locale
	);

/// Books the corrections and stores every line as it is now.
export const closeCount = (
	userId: string,
	session: CountSession,
	revision: number,
	locale: ExportLocale
) =>
	step(
		session,
		revision,
		{
			from: ['submitted'],
			done: ['closed'],
			data: (now) => ({
				status: 'closed',
				closedById: userId,
				closedAt: now,
			}),
			records: { userId, action: 'close' },
		},
		locale,
		async (tx, open, now) => {
			const lines = await openLines(tx, open);
			const doubled = await doubledLots(tx, open, lines);
			await correctRows(tx, {
				userId,
				session: open,
				corrections: lines.flatMap(({ productId, locationId, rows }) =>
					rows
						.filter((r) => !r.correction.isZero())
						.map(({ expiresOn, openedOn, lotId, correction }) => ({
							productId,
							locationId,
							expiresOn,
							openedOn,
							lotId,
							delta: correction.toString(),
						}))
				),
				occurredAt: now,
			});
			await assertSerials(
				tx,
				lines.flatMap((l) => l.rows.filter((r) => r.correction.gt(0)))
			);
			await setMarks(tx, open, lines);
			if (doubled.length) {
				await tx.stockItem.updateMany({
					where: { OR: doubled, quantity: { gt: 0 } },
					data: { needsReview: true },
				});
			}
			const booked = lines
				.filter((l) => l.rows.some((r) => !r.correction.isZero()))
				.map((l) => l.productId);
			if (booked.length) {
				await syncMinStock(tx, userId, open.spaceId, [
					...new Set(booked),
				]);
			}
			await tx.countLine.createMany({
				data: lines.map((line) => ({
					sessionId: open.id,
					productId: line.productId,
					locationId: line.locationId,
					// What was in stock where nobody counted is not a result.
					expected: line.counted && line.expected,
					counted: line.counted,
					correction: line.correction,
					skipped: line.skipped,
					rows: line.counted
						? line.rows.map((r): StoredRow => ({
								expiresOn: r.expiresOn,
								openedOn: r.openedOn,
								...(r.lotId && { lotId: r.lotId }),
								expected: r.expected.toString(),
								counted: r.counted?.toString() ?? null,
								correction: r.correction.toString(),
								...(r.withheld && { withheld: true }),
							}))
						: [],
				})),
			});
			return {
				countedLines: lines.filter((l) => l.counted).length,
				totalLines: lines.length,
				differences: lines.filter(differs).length,
			};
		}
	);

/// The lots `markDoubled` marked a row of that nobody counted since, while
/// closing adds goods to another one or to one without a lot: all these rows
/// stay to be checked.
async function doubledLots(tx: Tx, session: Session, lines: Line[]) {
	const marked = await tx.stockItem.findMany({
		where: {
			spaceId: session.spaceId,
			locationId: { in: session.places.map((p) => p.locationId) },
			lotId: { not: null },
			needsReview: true,
			quantity: { gt: 0 },
		},
	});
	return marked.flatMap((item) => {
		const { productId, locationId, lotId } = item;
		const line = lines.find(
			(l) => l.productId === productId && l.locationId === locationId
		);
		const added = line && addsBeside(line, changeOf(item, item.quantity));
		if (!added) return [];
		const place = { productId, locationId };
		return [
			{ ...place, lotId },
			...added
				.filter((r) => !r.lotId)
				.map((r) => ({
					...place,
					lotId: null,
					expiresOn: dayDate(r.expiresOn),
					openedOn: dayDate(r.openedOn),
				})),
		];
	});
}

/// A counted row has nothing left to check, also where nothing was wrong; it has
/// where closing only reports the amount. An amount that names no batch or device
/// (a sum, or that of an app that knows no lots) says nothing about them: marks
/// stay, and where closing booked a difference it guessed which ones changed.
async function setMarks(tx: Tx, session: Session, lines: Line[]) {
	const byLine = new Map(
		lines.map((l) => [`${l.locationId}:${l.productId}`, l])
	);
	const changed = lines.filter(
		(l) => l.counted && l.rows.some((r) => !r.correction.isZero())
	);
	const items = await tx.stockItem.findMany({
		where: {
			spaceId: session.spaceId,
			locationId: { in: session.places.map((p) => p.locationId) },
			quantity: { gte: 0 },
			OR: [
				{ needsReview: true },
				{ productId: { in: changed.map((l) => l.productId) } },
			],
		},
		include: { product: { select: { tracking: true } } },
	});
	const marked: string[] = [];
	const clear: string[] = [];
	for (const item of items) {
		const line = byLine.get(`${item.locationId}:${item.productId}`);
		if (!line?.counted) continue;
		const row = changeOf(item, item.quantity);
		const counted = line.entries[0]?.rows as CountedRow[] | null;
		const sums = counted?.filter((r) => r.allLots);
		const unnamed =
			(item.lotId || item.product.tracking !== 'none') &&
			(!sums || namesRow(sums, row));
		if (unnamed) {
			const booked = line.rows.some(
				(r) => !r.correction.isZero() && (!sums || namesRow(sums, r))
			);
			if (booked && item.quantity.gt(0)) marked.push(item.id);
		} else if (
			!counted ||
			line.rows.some(
				(r) => r.counted && !r.withheld && rowKey(r) === rowKey(row)
			)
		)
			clear.push(item.id);
	}
	for (const [ids, needsReview] of [
		[marked, true],
		[clear, false],
	] as const)
		await tx.stockItem.updateMany({
			where: { id: { in: ids } },
			data: { needsReview },
		});
}
