import { Directory, Paths } from 'expo-file-system';
import {
	deleteDatabaseSync,
	openDatabaseSync,
	type SQLiteBindValue,
	type SQLiteDatabase,
} from 'expo-sqlite';
import { useSyncExternalStore } from 'react';
import type { ProjectName, Row } from './booking';
import { serverUrl } from './config';
import type { CountSession } from './countData';
import type { Changes } from './copySync';
import type { CopySetting } from './productEdit';
import { storage } from './storage';

const FILE = 'wirestock-copy.db';
/// iOS backs up the default directory, but not the caches; Android backs up
/// nothing (`allowBackup` in app.json).
const DIRECTORY = process.env.EXPO_OS === 'ios' ? Paths.cache.uri : undefined;
/// The thumbnails (`thumbs.ts`).
export const THUMBS = new Directory(Paths.cache, 'thumbs');

/// Another version drops the copy and loads it again: raise it with SCHEMA.
const VERSION = 5;
// Amounts are TEXT, as the API sends them. `search` and `codes` are folded;
// `counts`, `modules`, `customFields`, `choices` and `categories` are JSON.
// No prices: whoever finds the phone would read them.
const SCHEMA = `
CREATE TABLE meta (owner TEXT NOT NULL);
CREATE TABLE space (
	id TEXT PRIMARY KEY, cursor TEXT, complete INTEGER NOT NULL,
	syncedAt INTEGER, fullAt INTEGER, counts TEXT, modules TEXT
);
CREATE TABLE product (
	spaceId TEXT, id TEXT, name TEXT, category TEXT, tags TEXT, baseUnit TEXT,
	manufacturer TEXT, manufacturerNumber TEXT, shelfLifeDays INTEGER,
	openedLifeDays INTEGER, wcpdProductId TEXT, imageUrl TEXT,
	labelCode TEXT, tracking TEXT, customFields TEXT, revision INTEGER,
	search TEXT, codes TEXT,
	PRIMARY KEY (spaceId, id)
) WITHOUT ROWID;
CREATE TABLE unit (
	spaceId TEXT, id TEXT, productId TEXT, name TEXT, factor TEXT,
	PRIMARY KEY (spaceId, id)
) WITHOUT ROWID;
CREATE INDEX unit_product ON unit (spaceId, productId);
CREATE TABLE code (
	spaceId TEXT, code TEXT COLLATE NOCASE, productId TEXT, unitId TEXT,
	PRIMARY KEY (spaceId, code)
) WITHOUT ROWID;
CREATE INDEX code_product ON code (spaceId, productId);
CREATE TABLE location (
	spaceId TEXT, id TEXT, parentId TEXT, name TEXT, type TEXT,
	movable INTEGER, imageUrl TEXT, labelCode TEXT, revision INTEGER,
	PRIMARY KEY (spaceId, id)
) WITHOUT ROWID;
CREATE TABLE stock (
	spaceId TEXT, id TEXT, productId TEXT, locationId TEXT, expiresOn TEXT,
	openedOn TEXT, quantity TEXT, needsReview INTEGER, updatedAt TEXT,
	lotId TEXT,
	PRIMARY KEY (spaceId, id)
) WITHOUT ROWID;
CREATE INDEX stock_product ON stock (spaceId, productId);
CREATE TABLE setting (
	spaceId TEXT, productId TEXT, minQuantity TEXT, reorderQuantity TEXT,
	reorderUnitId TEXT, defaultLocationId TEXT, revision INTEGER,
	PRIMARY KEY (spaceId, productId)
) WITHOUT ROWID;
CREATE TABLE lot (
	spaceId TEXT, id TEXT, productId TEXT, kind TEXT,
	code TEXT COLLATE NOCASE, expiresOn TEXT,
	PRIMARY KEY (spaceId, id)
) WITHOUT ROWID;
CREATE TABLE field (
	spaceId TEXT, id TEXT, name TEXT, type TEXT, choices TEXT,
	categories TEXT, required INTEGER, position INTEGER,
	PRIMARY KEY (spaceId, id)
) WITHOUT ROWID;
CREATE TABLE project (
	spaceId TEXT, id TEXT, name TEXT, number TEXT, customer TEXT, note TEXT,
	status TEXT, revision INTEGER, createdAt TEXT, search TEXT,
	PRIMARY KEY (spaceId, id)
) WITHOUT ROWID;
CREATE TABLE assignment (
	spaceId TEXT, id TEXT, lotId TEXT, userId TEXT, personName TEXT,
	dueOn TEXT, note TEXT, projectId TEXT, issuedAt TEXT, fromId TEXT,
	updatedAt TEXT,
	PRIMARY KEY (spaceId, id)
) WITHOUT ROWID;
CREATE TABLE thumb (url TEXT PRIMARY KEY, bytes INTEGER, at INTEGER);
CREATE VIEW picture AS
	SELECT imageUrl AS url FROM product WHERE imageUrl IS NOT NULL
	UNION SELECT imageUrl FROM location WHERE imageUrl IS NOT NULL;
`;

/// The columns next to `spaceId` that `put` fills, per table.
const COLUMNS = {
	product: [
		'id',
		'name',
		'category',
		'tags',
		'baseUnit',
		'manufacturer',
		'manufacturerNumber',
		'shelfLifeDays',
		'openedLifeDays',
		'wcpdProductId',
		'imageUrl',
		'labelCode',
		'tracking',
		'customFields',
		'revision',
		'search',
		'codes',
	],
	unit: ['id', 'productId', 'name', 'factor'],
	code: ['code', 'productId', 'unitId'],
	location: [
		'id',
		'parentId',
		'name',
		'type',
		'movable',
		'imageUrl',
		'labelCode',
		'revision',
	],
	stock: [
		'id',
		'productId',
		'locationId',
		'expiresOn',
		'openedOn',
		'quantity',
		'needsReview',
		'updatedAt',
		'lotId',
	],
	setting: [
		'productId',
		'minQuantity',
		'reorderQuantity',
		'reorderUnitId',
		'defaultLocationId',
		'revision',
	],
	lot: ['id', 'productId', 'kind', 'code', 'expiresOn'],
	field: [
		'id',
		'name',
		'type',
		'choices',
		'categories',
		'required',
		'position',
	],
	project: [
		'id',
		'name',
		'number',
		'customer',
		'note',
		'status',
		'revision',
		'createdAt',
		'search',
	],
	assignment: [
		'id',
		'lotId',
		'userId',
		'personName',
		'dueOn',
		'note',
		'projectId',
		'issuedAt',
		'fromId',
		'updatedAt',
	],
};
type Table = keyof typeof COLUMNS;

export type CopyProduct = Changes['products'][number];
/// A hit of a product search.
export type FoundProduct = Pick<
	CopyProduct,
	'id' | 'name' | 'category' | 'baseUnit' | 'imageUrl'
>;
export type CopyLocation = Changes['locations'][number];
/// A batch or a device. `gone`: neither in the space nor handed out from it.
export type CopyLot = Changes['lots'][number] & {
	status: 'available' | 'issued' | 'gone';
};
export type CopyProject = Changes['projects'][number];
/// A device that is out.
export type CopyAssignment = {
	id: string;
	lot: { id: string; code: string; expiresOn: string | null };
	product: Row['product'];
	person: Changes['assignments'][number]['person'];
	dueOn: string | null;
	note: string | null;
	project: ProjectName | null;
	issuedAt: string;
	/// Where it lay.
	from: Row['location'] | null;
};
export type CustomField = Changes['customFields'][number];
/// What `writeRows` takes: a page of `changes`, or parts of one.
export type CopyRows = Partial<
	Omit<Changes, 'cursor' | 'hasMore' | 'reload' | 'modules'>
>;

/// A kept space.
export type SpaceCopy = {
	/// Another number after the copy was dropped and asked for again.
	born: number;
	/// Changes with every write of rows.
	version: number;
	cursor: string | null;
	/// False until everything arrived once: only then it is read.
	complete: boolean;
	syncedAt: number | null;
	/// When it was last loaded from the start.
	fullAt: number | null;
	syncing: boolean;
	/// The last sync did not get through.
	failed: boolean;
	/// The open stock counts, null until they were loaded once.
	counts: CountSession[] | null;
	/// The active modules as of `syncedAt`, null until the first page.
	modules: string[] | null;
};

let db: SQLiteDatabase | null = null;
let owner: string | null = null;
let account: string | null = null;
let spaces: ReadonlyMap<string, SpaceCopy> = new Map();
let counter = 0;
const listeners = new Set<() => void>();

export function subscribeCopy(listener: () => void) {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

function set(spaceId: string, copy: SpaceCopy | null) {
	const next = new Map(spaces);
	if (copy) next.set(spaceId, copy);
	else next.delete(spaceId);
	spaces = next;
	listeners.forEach((listener) => listener());
}

/// The open database, for the thumbnails; another one after a sign-out.
export const copyDb = () => db;

/// The kept spaces by id; the same object while nothing changed.
export const keptSpaces = () => spaces;

/// The copy of a space when it can be read, else null.
export function readableCopy(spaceId: string): SpaceCopy | null {
	const copy = spaces.get(spaceId);
	return copy?.complete ? copy : null;
}

export const useKeptSpaces = () =>
	useSyncExternalStore(subscribeCopy, keptSpaces);

/// `readableCopy` for screens. Memoize what is read by `version`.
export const useCopy = (spaceId: string) =>
	useSyncExternalStore(subscribeCopy, () => readableCopy(spaceId));

/// Which spaces the account keeps (true) or removed by hand (false). In the
/// kv-store, so a new schema version loads the same spaces again.
const choicesKey = () => `wirestock.copy.${account}`;
function choices(): Record<string, boolean> {
	try {
		return JSON.parse(storage.getItemSync(choicesKey()) ?? '{}') as Record<
			string,
			boolean
		>;
	} catch {
		// A damaged entry counts as none.
		return {};
	}
}
function choose(spaceId: string, keep: boolean | undefined) {
	storage.setItemSync(
		choicesKey(),
		// undefined is left out.
		JSON.stringify({ ...choices(), [spaceId]: keep })
	);
}
export const removedByHand = (spaceId: string) =>
	// eslint-disable-next-line security/detect-object-injection -- own keys
	choices()[spaceId] === false;

const fresh = (): SpaceCopy => ({
	born: ++counter,
	version: ++counter,
	cursor: null,
	complete: false,
	syncedAt: null,
	fullAt: null,
	syncing: false,
	failed: false,
	counts: null,
	modules: null,
});

function wipe() {
	if (THUMBS.exists) THUMBS.delete();
	// Deleting a missing database throws, and on Android expo-file-system says
	// that nothing is there (/data/data/...): opening makes sure there is one.
	openDatabaseSync(FILE, {}, DIRECTORY).closeSync();
	deleteDatabaseSync(FILE, DIRECTORY);
}

/// Whether the file is of this version and owner, and not damaged.
function usable(file: SQLiteDatabase, key: string): boolean {
	try {
		return (
			file.getFirstSync<{ user_version: number }>('PRAGMA user_version')
				?.user_version === VERSION &&
			file.getFirstSync<{ owner: string }>('SELECT owner FROM meta')
				?.owner === key &&
			file.getFirstSync<{ quick_check: string }>('PRAGMA quick_check(1)')
				?.quick_check === 'ok'
		);
	} catch {
		return false;
	}
}

function open(key: string): SQLiteDatabase {
	const file = openDatabaseSync(FILE, {}, DIRECTORY);
	if (usable(file, key)) return file;
	file.closeSync();
	wipe();
	const next = openDatabaseSync(FILE, {}, DIRECTORY);
	next.withTransactionSync(() => {
		next.execSync(SCHEMA);
		next.runSync('INSERT INTO meta (owner) VALUES (?)', key);
		next.execSync(`PRAGMA user_version = ${VERSION}`);
	});
	return next;
}

/// Opens the copy of the account on the current server; one of another
/// account, server or version is deleted. Null deletes it.
export function openCopy(accountId: string | null): void {
	const key = accountId && `${accountId}|${serverUrl()}`;
	if (key && key === owner && db) return;
	const before = db;
	db = null;
	owner = key;
	account = accountId;
	spaces = new Map();
	try {
		before?.closeSync();
		if (key) {
			db = open(key);
			const stored = new Map(
				db
					.getAllSync<{
						id: string;
						cursor: string | null;
						complete: number;
						syncedAt: number | null;
						fullAt: number | null;
						counts: string | null;
						modules: string | null;
					}>('SELECT * FROM space')
					.map(({ id, ...s }) => [
						id,
						{
							...s,
							complete: !!s.complete,
							counts: JSON.parse(s.counts ?? 'null') as
								CountSession[] | null,
							modules: JSON.parse(s.modules ?? 'null') as
								string[] | null,
						},
					])
			);
			spaces = new Map(
				Object.entries(choices()).flatMap(([id, keep]) =>
					keep ? [[id, { ...fresh(), ...stored.get(id) }]] : []
				)
			);
			for (const id of stored.keys()) if (!spaces.has(id)) empty(db, id);
		} else wipe();
	} catch {
		// Without a copy (e.g. a full disk) the app asks the server. What could
		// not be deleted belongs to another owner and goes with the next try.
		db = null;
	}
	listeners.forEach((listener) => listener());
}

/// Keeps a space from now on; its rows come with the next sync.
export function keepSpace(spaceId: string): void {
	if (!db || spaces.has(spaceId)) return;
	try {
		// What `dropSpace` could not delete.
		empty(db, spaceId);
		choose(spaceId, true);
	} catch {
		// E.g. a full disk: the app goes on asking the server.
		return;
	}
	set(spaceId, fresh());
}

/// Deletes the copy of a space at once. `byHand`: opening the space does not
/// bring it back. Never throws.
export function dropSpace(spaceId: string, byHand: boolean): void {
	if (!db) return;
	const file = db;
	// Not read any more, whatever the disk says.
	set(spaceId, null);
	try {
		choose(spaceId, byHand ? false : undefined);
		empty(file, spaceId);
		// Needs room to work; without it only the file stays as large.
		file.execSync('VACUUM');
	} catch {
		// E.g. a full disk: `openCopy` tries again.
	}
}

function empty(file: SQLiteDatabase, spaceId: string) {
	file.withTransactionSync(() => {
		clear(file, spaceId);
		file.runSync('DELETE FROM space WHERE id = ?', spaceId);
	});
}

function clear(file: SQLiteDatabase, spaceId: string) {
	for (const table of Object.keys(COLUMNS))
		file.runSync(`DELETE FROM ${table} WHERE spaceId = ?`, spaceId);
}

/// What a sync knows about its state; nothing while the space is not kept.
export function markSpace(
	spaceId: string,
	mark: Partial<Pick<SpaceCopy, 'syncing' | 'failed'>>
): void {
	const copy = spaces.get(spaceId);
	if (copy) set(spaceId, { ...copy, ...mark });
}

/// Lower case without accents, so "äpfel" and "apfel" find "Äpfel" like the
/// server's collation does (SQLite folds ASCII only).
export const fold = (text: string) =>
	text
		.toLowerCase()
		.normalize('NFD')
		.replace(/[\u0300-\u036f]/g, '')
		.replace(/ß/g, 'ss');

/// A batch or serial number as the server compares them: no case or width, but
/// accents (utf8mb4_uca1400_as_ci).
export const foldCode = (code: string) =>
	code.trim().normalize('NFKC').toLowerCase().replace(/ς/g, 'σ');

/// Inserts or replaces rows in one statement: one call into native code, not
/// one per row.
function put(
	file: SQLiteDatabase,
	table: Table,
	spaceId: string,
	rows: object[]
) {
	if (!rows.length) return;
	// eslint-disable-next-line security/detect-object-injection -- closed union
	const columns = COLUMNS[table];
	file.runSync(
		`INSERT OR REPLACE INTO ${table} (spaceId, ${columns.join()})
		SELECT ?, ${columns.map((c) => `value ->> '${c}'`).join()} FROM json_each(?)`,
		spaceId,
		JSON.stringify(rows)
	);
}

const IDS = 'IN (SELECT value FROM json_each(?))';
/// The `updatedAt` of a device that is back: it never goes out again under this
/// id, whatever an older answer says.
const RETURNED = '9999';
const OUT = `updatedAt <> '${RETURNED}'`;

/// The rows that are not older than the stored ones: an answer that was on its
/// way for longer must not undo a newer one.
function current<T extends object>(
	file: SQLiteDatabase,
	table: 'product' | 'stock' | 'setting' | 'assignment',
	column: 'revision' | 'updatedAt',
	spaceId: string,
	rows: T[],
	idOf: (row: T) => string
): T[] {
	const id = table === 'setting' ? 'productId' : 'id';
	const known = new Map(
		file
			.getAllSync<{ id: string; v: string | number }>(
				`SELECT ${id} AS id, ${column} AS v FROM ${table} WHERE spaceId = ? AND ${id} ${IDS}`,
				spaceId,
				JSON.stringify(rows.map(idOf))
			)
			.map((r) => [r.id, r.v])
	);
	return rows.filter((r) => {
		const stored = known.get(idOf(r));
		// eslint-disable-next-line security/detect-object-injection -- closed union
		const next = (r as Record<string, unknown>)[column] as string | number;
		return stored === undefined || stored <= next;
	});
}

function write(file: SQLiteDatabase, spaceId: string, rows: CopyRows) {
	const goneProducts = JSON.stringify(rows.deletedProductIds ?? []);
	const goneLocations = JSON.stringify(rows.deletedLocationIds ?? []);
	file.runSync(
		`DELETE FROM product WHERE spaceId = ? AND id ${IDS}`,
		spaceId,
		goneProducts
	);
	for (const table of ['unit', 'code', 'stock', 'setting', 'lot'])
		file.runSync(
			`DELETE FROM ${table} WHERE spaceId = ? AND productId ${IDS}`,
			spaceId,
			goneProducts
		);
	file.runSync(
		`DELETE FROM location WHERE spaceId = ? AND id ${IDS}`,
		spaceId,
		goneLocations
	);
	file.runSync(
		`DELETE FROM stock WHERE spaceId = ? AND locationId ${IDS}`,
		spaceId,
		goneLocations
	);
	for (const [table, gone] of [
		['field', rows.deletedCustomFieldIds],
		['project', rows.deletedProjectIds],
	] as const)
		file.runSync(
			`DELETE FROM ${table} WHERE spaceId = ? AND id ${IDS}`,
			spaceId,
			JSON.stringify(gone ?? [])
		);
	file.runSync(
		`UPDATE assignment SET updatedAt = '${RETURNED}' WHERE spaceId = ? AND id ${IDS}`,
		spaceId,
		JSON.stringify(rows.returnedAssignmentIds ?? [])
	);

	const products = current(
		file,
		'product',
		'revision',
		spaceId,
		rows.products ?? [],
		(p) => p.id
	);
	put(
		file,
		'product',
		spaceId,
		products.map((p) => ({
			...p,
			search: fold(
				[
					p.name,
					p.category,
					p.manufacturer,
					p.manufacturerNumber,
					...p.tags,
				]
					.filter(Boolean)
					.join('\n')
			),
			codes: fold(p.codes.join('\n')),
		}))
	);
	// Codes and units come whole with their product.
	const ids = JSON.stringify(products.map((p) => p.id));
	for (const table of ['unit', 'code'])
		file.runSync(
			`DELETE FROM ${table} WHERE spaceId = ? AND productId ${IDS}`,
			spaceId,
			ids
		);
	put(
		file,
		'unit',
		spaceId,
		products.flatMap((p) => p.units.map((u) => ({ ...u, productId: p.id })))
	);
	put(
		file,
		'code',
		spaceId,
		products.flatMap((p) =>
			p.codes.map((code) => ({
				code,
				productId: p.id,
				unitId: p.units.find((u) => u.codes.includes(code))?.id,
			}))
		)
	);
	put(
		file,
		'location',
		spaceId,
		(rows.locations ?? []).map((l) => ({ ...l, parentId: l.parent?.id }))
	);
	put(
		file,
		'setting',
		spaceId,
		current(
			file,
			'setting',
			'revision',
			spaceId,
			rows.settings ?? [],
			(s) => s.productId
		)
	);
	put(
		file,
		'stock',
		spaceId,
		current(
			file,
			'stock',
			'updatedAt',
			spaceId,
			rows.stockItems ?? [],
			(s) => s.id
		).map((s) => ({
			...s,
			productId: s.product.id,
			locationId: s.location.id,
		}))
	);
	put(file, 'lot', spaceId, rows.lots ?? []);
	put(file, 'field', spaceId, rows.customFields ?? []);
	put(
		file,
		'project',
		spaceId,
		(rows.projects ?? []).map((p) => ({
			...p,
			search: fold(
				[p.name, p.number, p.customer].filter(Boolean).join('\n')
			),
		}))
	);
	put(
		file,
		'assignment',
		spaceId,
		current(
			file,
			'assignment',
			'updatedAt',
			spaceId,
			rows.assignments ?? [],
			(a) => a.id
		).map((a) => ({
			...a,
			lotId: a.lot.id,
			userId: a.person.userId,
			personName: a.person.name,
			projectId: a.project?.id,
			fromId: a.from?.id,
		}))
	);
	// A closed project is only kept for the devices that are out for it.
	file.runSync(
		`DELETE FROM project WHERE spaceId = ?1 AND status = 'closed'
			AND id NOT IN (SELECT projectId FROM assignment
				WHERE spaceId = ?1 AND projectId IS NOT NULL AND ${OUT})`,
		spaceId
	);
}

const NOT_ZERO = 'CAST(s.quantity AS REAL) <> 0';

/// Writes a page of a sync with its cursor, all or nothing. `replace`: these
/// pages are everything there is.
export function writePages(
	spaceId: string,
	pages: Changes[],
	replace = false
): void {
	const copy = spaces.get(spaceId);
	const last = pages.at(-1);
	if (!db || !copy || !last) return;
	const file = db;
	const now = Date.now();
	const complete = copy.complete || !last.hasMore;
	const next = {
		cursor: last.cursor,
		complete,
		syncedAt: last.hasMore ? copy.syncedAt : now,
		fullAt: replace || (complete && !copy.complete) ? now : copy.fullAt,
		modules: last.modules,
	};
	file.withTransactionSync(() => {
		if (replace) clear(file, spaceId);
		for (const page of pages) write(file, spaceId, page);
		// Until now `writeRows` kept them, see there.
		file.runSync(
			`DELETE FROM stock AS s WHERE spaceId = ? AND NOT ${NOT_ZERO}`,
			spaceId
		);
		file.runSync(
			`DELETE FROM assignment WHERE spaceId = ? AND NOT ${OUT}`,
			spaceId
		);
		file.runSync(
			`INSERT INTO space (id, cursor, complete, syncedAt, fullAt, modules)
			VALUES (?, ?, ?, ?, ?, ?)
			ON CONFLICT (id) DO UPDATE SET cursor = excluded.cursor,
				complete = excluded.complete, syncedAt = excluded.syncedAt,
				fullAt = excluded.fullAt, modules = excluded.modules`,
			spaceId,
			next.cursor,
			Number(complete),
			next.syncedAt,
			next.fullAt,
			JSON.stringify(next.modules)
		);
	});
	const changed =
		replace ||
		complete !== copy.complete ||
		pages.some((p) =>
			Object.entries(p).some(
				([key, v]) => key !== 'modules' && Array.isArray(v) && v.length
			)
		);
	set(spaceId, {
		...copy,
		...next,
		...(changed && { version: ++counter }),
	});
}

/// Stores the open stock counts of a kept space. In memory first: they show also
/// when the disk is full.
export function writeCounts(spaceId: string, counts: CountSession[]): void {
	const copy = spaces.get(spaceId);
	if (!db || !copy) return;
	set(spaceId, { ...copy, counts });
	db.runSync(
		'UPDATE space SET counts = ? WHERE id = ?',
		JSON.stringify(counts),
		spaceId
	);
}

let answers = 0;
/// Goes up with every `writeRows`.
export const answerCount = () => answers;

/// Writes rows of another answer than a sync's (a booking, a new product) into
/// the copy of a kept space. Rows at 0 and devices that came back stay until the
/// next page, so a page that was asked for before cannot bring them back.
export function writeRows(spaceId: string, rows: CopyRows): void {
	const copy = spaces.get(spaceId);
	if (!db || !copy) return;
	const file = db;
	answers++;
	file.withTransactionSync(() => write(file, spaceId, rows));
	set(spaceId, { ...copy, version: ++counter });
}

const all = <T>(sql: string, ...params: SQLiteBindValue[]): T[] =>
	db?.getAllSync<T>(sql, ...params) ?? [];

const MATCHES = '(instr(p.search, ?) OR instr(p.codes, ?))';
/// The parameters of MATCHES; codes are stored without spaces.
const words = (search: string) => {
	const folded = fold(search.trim());
	return [folded, folded.replace(/\s+/g, '')];
};

/// The ids of the products whose name, category, manufacturer, its number,
/// tags or codes contain `search`.
export const copyMatches = (spaceId: string, search: string) =>
	new Set(
		all<{ id: string }>(
			`SELECT id FROM product p WHERE spaceId = ? AND ${MATCHES}`,
			spaceId,
			...words(search)
		).map((p) => p.id)
	);

/// The stock of a space without waiting bookings, by product name and date;
/// `search` as in `copyMatches`. Screens use `useStock`.
export function copyStock(
	spaceId: string,
	{ search = '', productId }: { search?: string; productId?: string } = {}
): Row[] {
	return all<{
		id: string;
		expiresOn: string | null;
		openedOn: string | null;
		quantity: string;
		needsReview: number;
		updatedAt: string;
		lotId: string | null;
		kind: CopyLot['kind'] | null;
		code: string;
		lotExpiresOn: string | null;
		productId: string;
		name: string;
		baseUnit: string;
		imageUrl: string | null;
		tracking: CopyProduct['tracking'];
		locationId: string;
		location: string;
	}>(
		`SELECT s.id, s.expiresOn, s.openedOn, s.quantity, s.needsReview,
			s.updatedAt, s.lotId, b.kind, b.code, b.expiresOn AS lotExpiresOn,
			s.productId, p.name, p.baseUnit, p.imageUrl, p.tracking,
			s.locationId, l.name AS location
		FROM stock s
		JOIN product p ON p.spaceId = s.spaceId AND p.id = s.productId
		JOIN location l ON l.spaceId = s.spaceId AND l.id = s.locationId
		LEFT JOIN lot b ON b.spaceId = s.spaceId AND b.id = s.lotId
		WHERE s.spaceId = ? AND ${NOT_ZERO}
			${productId ? 'AND s.productId = ?' : ''}
			${search.trim() ? `AND ${MATCHES}` : ''}
		ORDER BY p.search, p.id, coalesce(s.expiresOn, b.expiresOn, '9999'),
			s.openedOn IS NULL, s.openedOn, s.id`,
		spaceId,
		...(productId ? [productId] : []),
		...(search.trim() ? words(search) : [])
	).map((r) => ({
		id: r.id,
		expiresOn: r.expiresOn,
		openedOn: r.openedOn,
		quantity: r.quantity,
		needsReview: !!r.needsReview,
		updatedAt: r.updatedAt,
		lotId: r.lotId,
		lot: r.kind && {
			kind: r.kind,
			code: r.code,
			expiresOn: r.lotExpiresOn,
		},
		product: {
			id: r.productId,
			name: r.name,
			baseUnit: r.baseUnit,
			imageUrl: r.imageUrl,
			tracking: r.tracking,
		},
		location: { id: r.locationId, name: r.location },
	}));
}

/// A product with its codes and units, null when the copy does not have it.
export function copyProduct(spaceId: string, id: string): CopyProduct | null {
	const [row] = all<
		Omit<CopyProduct, 'tags' | 'codes' | 'units' | 'customFields'> & {
			tags: string;
			customFields: string;
		}
	>(
		`SELECT id, name, category, tags, baseUnit, manufacturer,
			manufacturerNumber, shelfLifeDays, openedLifeDays, wcpdProductId,
			imageUrl, labelCode, tracking, customFields, revision
		FROM product WHERE spaceId = ? AND id = ?`,
		spaceId,
		id
	);
	if (!row) return null;
	const codes = all<{ code: string; unitId: string | null }>(
		'SELECT code, unitId FROM code WHERE spaceId = ? AND productId = ? ORDER BY code',
		spaceId,
		id
	);
	return {
		...row,
		tags: JSON.parse(row.tags) as string[],
		customFields: JSON.parse(
			row.customFields
		) as CopyProduct['customFields'],
		codes: codes.map((c) => c.code),
		units: all<{ id: string; name: string; factor: string }>(
			`SELECT id, name, factor FROM unit WHERE spaceId = ? AND productId = ?
			ORDER BY CAST(factor AS REAL), name`,
			spaceId,
			id
		).map((u) => ({
			...u,
			codes: codes.filter((c) => c.unitId === u.id).map((c) => c.code),
		})),
	};
}

/// What the space keeps of a product; revision 0 while nothing was set.
export function copySetting(spaceId: string, productId: string): CopySetting {
	const [row] = all<CopySetting>(
		`SELECT productId, minQuantity, reorderQuantity, reorderUnitId,
			defaultLocationId, revision
		FROM setting WHERE spaceId = ? AND productId = ?`,
		spaceId,
		productId
	);
	return (
		row ?? {
			productId,
			minQuantity: null,
			reorderQuantity: null,
			reorderUnitId: null,
			defaultLocationId: null,
			revision: 0,
		}
	);
}

/// The products `search` finds (as in `copyMatches`), by name.
export const copyProducts = (
	spaceId: string,
	search: string,
	limit: number
): FoundProduct[] =>
	all<FoundProduct>(
		`SELECT id, name, category, baseUnit, imageUrl FROM product p
		WHERE spaceId = ? AND ${MATCHES} ORDER BY p.search, p.id LIMIT ?`,
		spaceId,
		...words(search),
		limit
	);

/// What a code stands for in the copy: a product and, for the code of a pack,
/// its unit. Null: the copy does not know it, the server may.
export function copyCode(spaceId: string, code: string) {
	const [hit] = all<{ productId: string; unitId: string | null }>(
		'SELECT productId, unitId FROM code WHERE spaceId = ? AND code = ?',
		spaceId,
		code.replace(/\s+/g, '')
	);
	const product = hit && copyProduct(spaceId, hit.productId);
	return product
		? {
				product,
				unit: product.units.find((u) => u.id === hit.unitId) ?? null,
			}
		: null;
}

/// Where the code of a label is known: the spaces with a readable copy that have
/// the place or product, `first` before the others.
export const copyLabel = (
	kind: 'location' | 'product',
	code: string,
	first: string
) =>
	all<{ spaceId: string; id: string }>(
		`SELECT spaceId, id FROM ${kind} WHERE labelCode = ?
		ORDER BY spaceId <> ?, spaceId`,
		code,
		first
	).filter((r) => readableCopy(r.spaceId));

/// The places of a space by name, flat.
export const copyLocations = (spaceId: string): CopyLocation[] =>
	all<
		Omit<CopyLocation, 'parent' | 'movable'> & {
			parentId: string | null;
			movable: number;
		}
	>(
		`SELECT id, parentId, name, type, movable, imageUrl, labelCode, revision
		FROM location WHERE spaceId = ?`,
		spaceId
	)
		.map(({ parentId, movable, ...l }) => ({
			...l,
			movable: !!movable,
			parent: parentId ? { id: parentId } : null,
		}))
		.sort((a, b) => a.name.localeCompare(b.name));

/// The batches and devices of products, or of all, without what became of them.
const lotNames = (spaceId: string, productIds?: string[]) =>
	all<Omit<CopyLot, 'status'>>(
		`SELECT id, productId, kind, code, expiresOn FROM lot
		WHERE spaceId = ?1 AND (?2 IS NULL OR productId ${IDS.replace('?', '?2')})`,
		spaceId,
		productIds ? JSON.stringify(productIds) : null
	);

/// Finds the batches of these products by their code, as the server does; reads
/// the copy once.
export function lotFinder(spaceId: string, productIds: string[]) {
	const keyOf = (productId: string, code: string) =>
		`${productId}|${foldCode(code)}`;
	const lots = new Map(
		lotNames(spaceId, productIds).map((l) => [
			keyOf(l.productId, l.code),
			l,
		])
	);
	return (productId: string, code: string) =>
		lots.get(keyOf(productId, code));
}

/// The batches and devices of a space or product, or those with a code, by code.
export const copyLots = (
	spaceId: string,
	{
		productId,
		code,
		id,
	}: { productId?: string; code?: string; id?: string } = {}
): CopyLot[] => {
	const ids =
		code === undefined
			? id && [id]
			: lotNames(spaceId, productId ? [productId] : undefined)
					.filter((l) => foldCode(l.code) === foldCode(code))
					.map((l) => l.id);
	return all<CopyLot>(
		`SELECT id, productId, kind, code, expiresOn, CASE
			WHEN id IN (SELECT lotId FROM assignment
				WHERE spaceId = ?1 AND ${OUT}) THEN 'issued'
			WHEN id IN (SELECT lotId FROM stock s
				WHERE spaceId = ?1 AND CAST(quantity AS REAL) > 0) THEN 'available'
			ELSE 'gone' END AS status
		FROM lot WHERE spaceId = ?1
			AND (?2 IS NULL OR productId = ?2) AND (?3 IS NULL OR id ${IDS.replace('?', '?3')})
		ORDER BY code, id`,
		spaceId,
		productId ?? null,
		ids ? JSON.stringify(ids) : null
	);
};

/// The custom fields of the catalog in their order.
export const copyFields = (spaceId: string): CustomField[] =>
	all<
		Omit<CustomField, 'choices' | 'categories' | 'required'> & {
			choices: string;
			categories: string;
			required: number;
		}
	>(
		`SELECT id, name, type, choices, categories, required, position
		FROM field WHERE spaceId = ? ORDER BY position, id`,
		spaceId
	).map((f) => ({
		...f,
		choices: JSON.parse(f.choices) as CustomField['choices'],
		categories: JSON.parse(f.categories) as string[],
		required: !!f.required,
	}));

/// The projects whose name, number or customer contain `search`, the newest
/// first: planned and running ones, and closed ones a device is out for.
export const copyProjects = (spaceId: string, search = ''): CopyProject[] =>
	all<CopyProject>(
		`SELECT id, name, number, customer, note, status, revision, createdAt
		FROM project WHERE spaceId = ? AND instr(search, ?)
		ORDER BY createdAt DESC, id`,
		spaceId,
		fold(search.trim())
	);

/// The devices that are out, the earliest return date first, without one last.
export const copyAssignments = (spaceId: string): CopyAssignment[] =>
	all<{
		id: string;
		lotId: string;
		code: string;
		expiresOn: string | null;
		productId: string;
		name: string;
		baseUnit: string;
		imageUrl: string | null;
		tracking: CopyProduct['tracking'];
		userId: string | null;
		personName: string;
		dueOn: string | null;
		note: string | null;
		projectId: string | null;
		project: string;
		number: string | null;
		issuedAt: string;
		fromId: string | null;
		location: string;
	}>(
		`SELECT a.id, a.lotId, b.code, b.expiresOn, p.id AS productId, p.name,
			p.baseUnit, p.imageUrl, p.tracking, a.userId, a.personName, a.dueOn,
			a.note, j.id AS projectId, j.name AS project, j.number, a.issuedAt,
			l.id AS fromId, l.name AS location
		FROM assignment a
		JOIN lot b ON b.spaceId = a.spaceId AND b.id = a.lotId
		JOIN product p ON p.spaceId = a.spaceId AND p.id = b.productId
		LEFT JOIN project j ON j.spaceId = a.spaceId AND j.id = a.projectId
		LEFT JOIN location l ON l.spaceId = a.spaceId AND l.id = a.fromId
		WHERE a.spaceId = ? AND a.${OUT}
		ORDER BY a.dueOn IS NULL, a.dueOn, a.issuedAt, a.id`,
		spaceId
	).map((a) => ({
		id: a.id,
		lot: { id: a.lotId, code: a.code, expiresOn: a.expiresOn },
		product: {
			id: a.productId,
			name: a.name,
			baseUnit: a.baseUnit,
			imageUrl: a.imageUrl,
			tracking: a.tracking,
		},
		person: { userId: a.userId, name: a.personName },
		dueOn: a.dueOn,
		note: a.note,
		project: a.projectId
			? { id: a.projectId, name: a.project, number: a.number }
			: null,
		issuedAt: a.issuedAt,
		from: a.fromId ? { id: a.fromId, name: a.location } : null,
	}));

/// Bytes on the device: the data and the thumbnails.
export function copySize(): { data: number; thumbs: number } {
	const [data] = all<{ n: number }>(
		`SELECT (page_count - freelist_count) * page_size AS n
		FROM pragma_page_count, pragma_freelist_count, pragma_page_size`
	);
	const [thumbs] = all<{ n: number | null }>(
		'SELECT SUM(bytes) AS n FROM thumb'
	);
	return { data: data?.n ?? 0, thumbs: thumbs?.n ?? 0 };
}
