import prisma from '../database.js';
import { type LotKind, Prisma } from '../generated/prisma/client.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';
import { gaveUp } from '../utils/gaveUp.js';
import { uuidv7 } from '../utils/uuid.js';
import { recordImport } from './AuditService.js';
import { addChange, averageOf, averages } from './AveragePrice.js';
import {
	appliesTo,
	choicesOf,
	type FieldDefinition,
	liveFields,
	normalValue,
	valuesOf,
} from './customFieldValues.js';
import { productsLeft } from './LimitService.js';
import { assertMovementId } from './LocationService.js';
import {
	completeSetting,
	onHand,
	syncMinStock,
	underBookingLocks,
} from './MinStockService.js';
import { activeModules, type Module } from './modules.js';
import {
	completeProduct,
	createProduct,
	MAX_BULK,
	MAX_TAGS,
	MAX_UNITS,
	type OwnerKey,
	ownerWhere,
	recordProduct,
	sameName,
	toBase,
} from './ProductService.js';
import {
	type BookingInput,
	bookIn,
	dayIn,
	expiryOf,
	hashOf,
} from './StockService.js';

type Tx = Prisma.TransactionClient;
type Decimal = Prisma.Decimal;
const { Decimal } = Prisma;

const MAX_ROWS = 5000;
/// Per `importRows`: the locks are held for well under a second, so people can
/// book in between (a booking gives up after 5 s).
const MAX_BATCH = 50;
/// For the same reason: the serial numbers of one `importRows`.
const MAX_DEVICES = 1000;
/// More levels than any real place has.
const MAX_LEVELS = 20;

/// A line of the file, texts as they stand there.
export type ImportRow = {
	line: number;
	name?: string | null;
	code?: string | null;
	quantity?: string | null;
	unit?: string | null;
	location?: string | null;
	category?: string | null;
	tags?: string | null;
	manufacturer?: string | null;
	manufacturerNumber?: string | null;
	shelfLifeDays?: string | null;
	openedLifeDays?: string | null;
	expiresOn?: string | null;
	openedOn?: string | null;
	minQuantity?: string | null;
	note?: string | null;
	units?: string | null;
	/// The numbers and the price. Absent (null) is not the same as empty: the
	/// file has no such column.
	batch?: string | null;
	serials?: string | null;
	price?: string | null;
	/// Of `set`: other devices of this place that are not there any more.
	removes?: string[] | null;
	/// Of custom fields, texts as in the file too.
	customFields?: { fieldId: string; value?: string | null }[] | null;
	mode?: 'add' | 'set' | 'skip' | null;
};
type Column = Exclude<
	keyof ImportRow,
	'line' | 'mode' | 'customFields' | 'removes'
>;
type Field = Column | `custom:${string}`;

type Options = {
	spaceId: string;
	createLocations?: boolean | null;
	/// For lines without a place whose product has no default one.
	locationId?: string | null;
	/// `comma` is 1.234,5; else 1,234.5.
	numberFormat?: 'comma' | 'point' | null;
	/// Products the import creates get their tracking from the numbers they have.
	trackNew?: boolean | null;
};

/// Why the prices of a file are not read.
export type NoPrices = 'RIGHT' | 'MODULE';

export type Importer = {
	userId: string;
	ownerKey: OwnerKey;
	/// Only managers create or change products, locations and minimum stock.
	manager: boolean;
	/// The products the caller sees.
	visible: Prisma.ProductWhereInput;
	/// Null: the caller sees and sets prices here.
	noPrices: NoPrices | null;
};

type Unit = { id?: string; name: string; factor: Decimal };
/// `id` is missing on what a line creates until it is stored.
type Place = { key: string; id?: string; name: string; path: string } & {
	parent: Place | null;
};
type Item = {
	key: string;
	id?: string;
	name: string;
	baseUnit: string;
	tracking: string;
	category: string | null;
	manufacturer: string | null;
	manufacturerNumber: string | null;
	shelfLifeDays: number | null;
	openedLifeDays: number | null;
	tags: string[];
	/// In lower case, with the unit the code belongs to.
	codes: Map<string, Unit | null>;
	units: Unit[];
	/// Of custom fields.
	values: Map<string, string>;
	min: Decimal | null;
	defaultAt: Place | null;
	/// The caller may book it by its code, but does not see it.
	hidden: boolean;
};

function invalid(message: string): never {
	throw Object.assign(new HttpError(400, ErrorCodes.VALIDATION), { message });
}

/// Why a line cannot be imported.
class LineError extends Error {
	constructor(
		readonly reason: string,
		readonly field: Field
	) {
		super(reason);
	}
}
function fail(reason: string, field: Field): never {
	throw new LineError(reason, field);
}

const lower = (s: string) => s.toLowerCase();
/// Equal for the unique index on unit names (case and accents ignored).
const sameUnit = (a: string, b: string) =>
	a.localeCompare(b, 'en', { sensitivity: 'base' }) === 0;

/// The export joins codes with ", "; a code has no spaces but may have a comma.
const codesOf = (text: string | null | undefined) => [
	...new Set(
		(text ?? '')
			.split(/,\s+/)
			.map((c) => c.replace(/\s+/g, ''))
			.filter(Boolean)
	),
];

/// As Excel shortens a long number (4,00638E+12): the last digits are lost.
const SHORTENED = /^\d[\d.,]*E\+\d+$/i;

/// Thousands separators only where they belong; `0.500` has none. The number
/// as `1234.5`, or null. Keep in step with the
/// function of this name in apps/web/src/lib/csvImport.ts.
function plainNumber(text: string, comma: boolean, digits = 3): string | null {
	const [group, point] = comma ? ['.', ','] : [',', '.'];
	const [whole = '', fraction, ...more] = text.split(point);
	const [first = '', ...groups] = whole.split(group);
	const ok =
		!more.length &&
		(fraction === undefined ||
			(/^\d+$/.test(fraction) && fraction.length <= digits)) &&
		(groups.length
			? /^[1-9]\d{0,2}$/.test(first) &&
				groups.every((g) => /^\d{3}$/.test(g))
			: /^\d+$/.test(first));
	return ok ? [first, ...groups].join('') + `.${fraction ?? 0}` : null;
}

function amount(
	text: string,
	comma: boolean,
	reason: string,
	field: Field,
	digits?: number
): Decimal {
	if (/^[-\u2212]\d/.test(text))
		fail(field === 'price' ? reason : 'NEGATIVE', field);
	const value = new Decimal(
		plainNumber(text, comma, digits) ?? fail(reason, field)
	);
	return value.lt('1e15') ? value : fail(reason, field);
}

function dateOf(text: string, field: Field): Date {
	const iso = /^([1-9]\d{3})-(\d{2})-(\d{2})$/.exec(text);
	const de = /^(\d{1,2})\.(\d{1,2})\.([1-9]\d{3})$/.exec(text);
	const [y, m, d] = iso
		? [iso[1], iso[2], iso[3]]
		: de
			? [de[3], de[2], de[1]]
			: [];
	// Only a custom field may mean "no end" by a late year.
	if (y && y > '2999' && !field.startsWith('custom:')) fail('DATE', field);
	const day = `${y}-${m?.padStart(2, '0')}-${d?.padStart(2, '0')}`;
	const date = new Date(`${day}T00:00:00Z`);
	// 31.02. would become a day in March.
	return !Number.isNaN(date.getTime()) &&
		date.toISOString().slice(0, 10) === day
		? date
		: fail('DATE', field);
}

/// `Karton=12;Pack=6` as the export writes it (`escapeUnit`).
function parseUnits(text: string, comma: boolean): Unit[] {
	const units: Unit[] = [];
	for (const part of text.match(/(?:\\.|[^\\;])+/gs) ?? []) {
		const m = /^((?:\\.|[^\\=])+)=([^=]*)$/s.exec(part);
		if (!m) return fail('UNITS', 'units');
		const name = m[1]!.replace(/\\(.)/gs, '$1').trim();
		const factor = amount(m[2]!.trim(), comma, 'UNITS', 'units');
		if (
			!name ||
			name.length > 32 ||
			!factor.gt(0) ||
			units.some((u) => sameUnit(u.name, name))
		)
			fail('UNITS', 'units');
		units.push({ name, factor });
	}
	return units;
}

/// The text of a cell as the value of a custom field.
function customValue(
	field: FieldDefinition,
	text: string,
	comma: boolean,
	stored: string | undefined
): string {
	const at = `custom:${field.id}` as const;
	const of = (value: string, reason: string) =>
		normalValue(field, value, stored) ?? fail(reason, at);
	const same = lower(text);
	switch (field.type) {
		case 'text':
			return of(text, 'TOO_LONG');
		case 'number': {
			const [, minus = '', digits = ''] = /^([-\u2212]?)(.*)$/s.exec(
				text
			)!;
			const plain =
				plainNumber(digits, comma) ?? fail('FIELD_NUMBER', at);
			return of(`${minus && '-'}${plain}`, 'FIELD_NUMBER');
		}
		case 'date':
			return day(dateOf(text, at));
		case 'choice': {
			const named = choicesOf(field).filter(
				(c) => lower(c.name) === same
			);
			// One that was removed counts only where the product has it.
			const choice =
				named.find((c) => !c.removed) ??
				named.find((c) => c.id === stored);
			return choice?.id ?? fail('FIELD_CHOICE', at);
		}
		case 'boolean':
			if (['ja', 'yes', 'true', '1'].includes(same)) return 'true';
			if (['nein', 'no', 'false', '0'].includes(same)) return 'false';
			return fail('FIELD_BOOLEAN', at);
	}
}

/// Several serial numbers in one cell.
const serialsOf = (text: string | null | undefined) =>
	(text ?? '')
		.split(/[\r\n\t,;]+/)
		.map((s) => s.trim())
		.filter(Boolean);

const MODULE_OF = {
	batch: 'batches',
	serial: 'serials',
} as const satisfies Record<LotKind, Module>;
const COLUMN_OF = { batch: 'batch', serial: 'serials' } as const;

const pathKey = (path: string) =>
	path
		.split('/')
		.map((name) => lower(name.trim()))
		.join('/');

function put<T>(map: Map<string, T[]>, key: string, value: T) {
	const list = map.get(key);
	if (list) list.push(value);
	else map.set(key, [value]);
}

/// What the lines meet: the products, places and stock they name. Planning
/// reads it, `commit` carries a planned line over into it, so that the next
/// line sees what the earlier ones did.
type State = {
	byCode: Map<string, Item>;
	byName: Map<string, Item[]>;
	places: Map<string, Place[]>;
	fallback: Place | null;
	/// By `stockKey`, `batchKey` and `devicesKey`.
	stock: Map<string, Decimal>;
	/// Batches and devices, by `lotKey`: those the lines name or the space has.
	lots: Map<string, Known>;
	/// The lots with stock, by product and place, then by `lotKey`.
	lotted: Map<string, Map<string, LotKind>>;
	/// Of a batch at a place its amounts with stock, by `dayKey`: they differ by
	/// the shown date.
	packs: Map<string, Set<string>>;
	/// Lots (`lotKey`) and amounts of a batch (`batchKey`) the import has named,
	/// with the lines of this request.
	told: Map<string, number[]>;
	/// Devices an earlier line has, by `lotKey`, with that line.
	named: Map<string, number>;
	/// All lines of the file are here: what one line means may depend on a later
	/// one, so the preview looks at that in the end.
	whole: boolean;
	/// Products the import created, or of which nothing was ever booked: they may
	/// still get a tracking.
	fresh: Set<string>;
	averages: Map<string, Decimal>;
	modules: string[];
	trackNew: boolean;
	noPrices: NoPrices | null;
	/// The rows earlier lines have set, and how often.
	counted: Map<string, number>;
	/// What holds one of them (`wider`).
	partly: Set<string>;
	/// Lines with a device another one has too.
	twice: Set<number>;
	/// Dated and opened rows and those of lots together, by product and place.
	others: Map<string, Decimal>;
	/// What has no number, the same way.
	loose: Map<string, Decimal>;
	/// The custom fields of the catalog.
	fields: Map<string, FieldDefinition>;
	left: number | null;
	manager: boolean;
	createLocations: boolean;
	comma: boolean;
	today: Date;
};

const day = (date: Date | null) => date?.toISOString().slice(0, 10) ?? '';
/// A stock row, by the ids or, for what is created, the names.
const stockKey = (
	item: string,
	place: string,
	date: Date | null,
	opened: Date | null
) => [item, place, day(date), day(opened)].join('|');

/// A batch or device as the lines find it.
type Known = {
	code: string;
	kind: LotKind;
	expiresOn: Date | null;
	/// Where a device is: the key of a place, '' in another space; null: nowhere.
	at: string | null;
	/// Of a device there: when it was opened, and the date it shows.
	openedOn: Date | null;
	shown: Date | null;
	/// Dates its rows have of their own: such a one does not become the date of a
	/// batch that has none.
	dates: Set<string>;
	issued: boolean;
};
const lotKey = (item: string, code: string) => [item, lower(code)].join('|');
/// What a place has of a batch: opened that day or not opened (null), with this
/// shown date. Undefined is whatever it is, for a file without the column.
const batchKey = (
	item: string,
	place: string,
	code: string,
	opened: Date | null | undefined,
	/// `shownKey`
	shown?: string
) =>
	[
		item,
		place,
		`lot:${lower(code)}`,
		opened === undefined ? '*' : day(opened),
		opened === undefined || shown === undefined ? '*' : shown,
	].join('|');
/// The amounts of a batch that hold the one of a `batchKey`: of any date, of any
/// opening day.
function wider(key: string) {
	if (!key.includes('|lot:')) return [];
	const parts = key.split('|');
	const shown = parts.pop();
	const opened = parts.pop()!;
	if (opened === '*') return [];
	const all = [...parts, '*', '*'].join('|');
	return shown === '*' ? [all] : [[...parts, opened, '*'].join('|'), all];
}
/// The shown date in a `batchKey`: the one of the batch has no name, it may come
/// with a later line.
const shownKey = (date: Date | null, ofLot: Date | null) =>
	!date || day(date) === day(ofLot) ? 'own' : day(date);
/// An earlier line has set this amount, a part of it, or one that holds it.
const isCounted = (s: State, key: string) =>
	s.counted.has(key) ||
	s.partly.has(key) ||
	wider(key).some((k) => s.counted.has(k));
function count(s: State, key: string) {
	s.counted.set(key, (s.counted.get(key) ?? 0) + 1);
	for (const k of wider(key)) s.partly.add(k);
}
/// The devices with a number, together.
const devicesKey = (item: string, place: string) =>
	[item, place, 'devices'].join('|');

async function load(
	db: Tx,
	who: Importer,
	options: Options,
	rows: ImportRow[]
): Promise<State> {
	const { spaceId } = options;
	const owner = ownerWhere(who.ownerKey);
	const codes = [...new Set(rows.flatMap((r) => codesOf(r.code)))].filter(
		(c) => c.length <= 64
	);
	const names = [
		...new Set(rows.map((r) => r.name?.trim() ?? '').filter(Boolean)),
	];
	const ids = new Set<string>();
	// A statement takes 65,535 parameters.
	for (let i = 0; i < codes.length; i += 10_000) {
		for (const c of await db.productCode.findMany({
			where: {
				ownerKey: who.ownerKey,
				code: { in: codes.slice(i, i + 10_000) },
			},
			select: { productId: true },
		}))
			ids.add(c.productId);
	}
	const named = await db.product.findMany({
		where: {
			...owner,
			name: { in: names },
			OR: [{ deletedAt: null }, { mergedIntoId: { not: null } }],
		},
		select: { id: true, name: true, deletedAt: true, mergedIntoId: true },
	});
	for (const p of named) ids.add(p.deletedAt ? p.mergedIntoId! : p.id);

	const where = { id: { in: [...ids] } };
	const products = await db.product.findMany({
		where: { ...where, deletedAt: null },
		include: {
			codes: true,
			units: true,
			settings: { where: { spaceId } },
		},
	});
	const seen = who.manager
		? null
		: new Set(
				(
					await db.product.findMany({
						where: { AND: [who.visible, where] },
						select: { id: true },
					})
				).map((p) => p.id)
			);

	const locations = await db.location.findMany({
		where: { spaceId, deletedAt: null },
	});
	const rowOf = new Map(locations.map((l) => [l.id, l]));
	const placeOf = new Map<string, Place>();
	const place = (id: string): Place | null => {
		const l = rowOf.get(id);
		if (!l) return null;
		let p = placeOf.get(id);
		if (!p) {
			const parent = l.parentId ? place(l.parentId) : null;
			const path = parent ? `${parent.path} / ${l.name}` : l.name;
			p = { key: id, id, name: l.name, path, parent };
			placeOf.set(id, p);
		}
		return p;
	};
	const places = new Map<string, Place[]>();
	for (const l of locations) {
		const p = place(l.id)!;
		put(places, pathKey(p.path), p);
	}
	const fallback = options.locationId ? place(options.locationId) : null;
	if (options.locationId && !fallback) invalid('Invalid locationId');

	const items = new Map<string, Item>();
	const byCode = new Map<string, Item>();
	for (const p of products) {
		const units = p.units.map(({ id, name, factor }) => ({
			id,
			name,
			factor,
		}));
		const setting = p.settings[0];
		const item: Item = {
			key: p.id,
			id: p.id,
			name: p.name,
			baseUnit: p.baseUnit,
			tracking: p.tracking,
			category: p.category,
			manufacturer: p.manufacturer,
			manufacturerNumber: p.manufacturerNumber,
			shelfLifeDays: p.shelfLifeDays,
			openedLifeDays: p.openedLifeDays,
			tags: p.tags as string[],
			codes: new Map(
				p.codes.map((c) => [
					lower(c.code),
					units.find((u) => u.id === c.unitId) ?? null,
				])
			),
			units,
			values: valuesOf(p),
			min: setting?.minQuantity ?? null,
			defaultAt: setting?.defaultLocationId
				? place(setting.defaultLocationId)
				: null,
			hidden: !!seen && !seen.has(p.id),
		};
		items.set(p.id, item);
		for (const code of item.codes.keys()) byCode.set(code, item);
	}
	const byName = new Map<string, Item[]>();
	for (const p of named) {
		const item = p.deletedAt ? null : items.get(p.id);
		if (item) put(byName, lower(p.name), item);
	}
	// The old name of a merged product, unless a live one has it.
	const live = new Set(byName.keys());
	for (const p of named) {
		const item = p.deletedAt ? items.get(p.mergedIntoId!) : null;
		const name = lower(p.name);
		if (item && !live.has(name) && !byName.get(name)?.includes(item))
			put(byName, name, item);
	}

	const stock = new Map<string, Decimal>();
	const others = new Map<string, Decimal>();
	const loose = new Map<string, Decimal>();
	const lots = new Map<string, Known>();
	const lotted: State['lotted'] = new Map();
	const packs: State['packs'] = new Map();
	const lotCodes = [
		...new Set(
			rows.flatMap((r) => [
				...(r.batch?.trim() ? [r.batch.trim()] : []),
				...serialsOf(r.serials),
				...(r.removes ?? []),
			])
		),
	].filter((c) => c.length <= 64);
	for (let i = 0; items.size && i < lotCodes.length; i += 10_000) {
		for (const l of await db.lot.findMany({
			where: {
				productId: { in: [...items.keys()] },
				code: { in: lotCodes.slice(i, i + 10_000) },
			},
			include: {
				stockItems: {
					where: { quantity: { not: 0 } },
					select: {
						spaceId: true,
						locationId: true,
						openedOn: true,
						expiresOn: true,
					},
				},
				assignments: {
					where: { returnedAt: null },
					select: { id: true },
				},
			},
		})) {
			const [row] = l.stockItems;
			lots.set(lotKey(l.productId, l.code), {
				code: l.code,
				kind: l.kind,
				expiresOn: l.expiresOn,
				at: !row ? null : row.spaceId === spaceId ? row.locationId : '',
				openedOn: row?.openedOn ?? null,
				shown: row?.expiresOn ?? l.expiresOn,
				dates: new Set(
					l.stockItems.flatMap((s) => day(s.expiresOn) || [])
				),
				issued: l.assignments.length > 0,
			});
		}
	}
	const add = (map: Map<string, Decimal>, key: string, quantity: Decimal) =>
		map.set(key, quantity.plus(map.get(key) ?? 0));
	for (const s of await db.stockItem.findMany({
		where: { spaceId, productId: { in: [...items.keys()] } },
		select: {
			productId: true,
			locationId: true,
			expiresOn: true,
			openedOn: true,
			lot: true,
			quantity: true,
		},
	})) {
		const item = items.get(s.productId)!;
		const at = place(s.locationId);
		if (!at) continue;
		const here = stockKey(item.key, at.key, null, null);
		if (!s.lot) {
			stock.set(
				stockKey(item.key, at.key, s.expiresOn, s.openedOn),
				s.quantity
			);
			add(loose, here, s.quantity);
		} else if (!s.quantity.isZero()) {
			const { code, kind, expiresOn } = s.lot;
			const key = lotKey(item.key, code);
			lotted.set(
				here,
				(lotted.get(here) ?? new Map<string, LotKind>()).set(key, kind)
			);
			if (kind === 'serial') {
				add(stock, devicesKey(item.key, at.key), s.quantity);
			} else {
				const own = batchKey(
					item.key,
					at.key,
					code,
					s.openedOn,
					shownKey(expiryOf(s), expiresOn)
				);
				const [ofDay] = wider(own);
				for (const k of [own, ...wider(own)]) add(stock, k, s.quantity);
				packs.set(ofDay!, (packs.get(ofDay!) ?? new Set()).add(own));
			}
			if (!lots.has(key))
				lots.set(key, {
					code,
					kind,
					expiresOn,
					at: at.key,
					openedOn: s.openedOn,
					shown: expiryOf(s),
					// No line names it.
					dates: new Set(),
					issued: false,
				});
		}
		if (s.openedOn || s.expiresOn || s.lot) add(others, here, s.quantity);
	}
	const plain = lotCodes.length
		? [...items.values()].filter((i) => i.tracking === 'none')
		: [];
	const booked = new Set(
		who.manager && plain.length
			? (
					await db.movement.findMany({
						where: { productId: { in: plain.map((i) => i.key) } },
						distinct: ['productId'],
						select: { productId: true },
					})
				).map((m) => m.productId)
			: []
	);
	const { timezone } = await db.space.findUniqueOrThrow({
		where: { id: spaceId },
		select: { timezone: true },
	});
	return {
		byCode,
		byName,
		places,
		fallback,
		stock,
		lots,
		lotted,
		packs,
		told: new Map(),
		named: new Map(),
		whole: false,
		fresh: new Set(
			who.manager
				? plain.map((i) => i.key).filter((id) => !booked.has(id))
				: []
		),
		averages:
			!who.noPrices && rows.some((r) => r.price?.trim())
				? await averages(db, spaceId, { productIds: [...items.keys()] })
				: new Map<string, Decimal>(),
		modules: lotCodes.length ? await activeModules(db, spaceId) : [],
		trackNew: !!options.trackNew,
		noPrices: who.noPrices,
		counted: new Map(),
		partly: new Set(),
		twice: new Set(),
		others,
		loose,
		fields: new Map(
			rows.some((r) => r.customFields?.length)
				? (await liveFields(db, owner)).map((f) => [f.id, f])
				: []
		),
		left: await productsLeft(db, who.ownerKey),
		manager: who.manager,
		createLocations: !!options.createLocations,
		comma: options.numberFormat === 'comma',
		today: dayIn(timezone, new Date(), 0),
	};
}

/// The place of a path, with the places to create for it.
function placeAt(s: State, text: string): { place: Place; fresh: Place[] } {
	const at = (path: string) => {
		const found = s.places.get(pathKey(path));
		if (found && found.length > 1) fail('LOCATION_AMBIGUOUS', 'location');
		return found?.[0];
	};
	const known = at(text);
	if (known) return { place: known, fresh: [] };
	// As the export writes it, so "Shelf 1/2" stays one name in "Hall / Shelf 1/2".
	const names = text
		.split(text.includes(' / ') ? ' / ' : '/')
		.map((name) => name.trim());
	if (
		names.length > MAX_LEVELS ||
		names.some((name) => !name || name.length > 255)
	)
		fail('LOCATION', 'location');
	if (!s.createLocations) fail('LOCATION_UNKNOWN', 'location');
	if (!s.manager) fail('MANAGER', 'location');
	const fresh: Place[] = [];
	let place: Place | null = null;
	for (const [i, name] of names.entries()) {
		const path = names.slice(0, i + 1).join(' / ');
		const next: Place = at(path) ?? {
			key: `new:${pathKey(path)}`,
			name,
			path,
			parent: place,
		};
		if (!next.id && !s.places.has(pathKey(path))) fresh.push(next);
		place = next;
	}
	return { place: place!, fresh };
}

/// The product of a line, null for a new one. By code first; a name that
/// belongs to another product, or two matches, are errors.
function itemOf(s: State, name: string, codes: string[]): Item | null {
	const byCode = new Set(codes.flatMap((c) => s.byCode.get(lower(c)) ?? []));
	if (byCode.size > 1) fail('CODES_DIFFER', 'code');
	const byName = (name && s.byName.get(lower(name))) || [];
	const [item] = byCode;
	if (item) {
		if (byName.length && !byName.includes(item)) fail('CODE_TAKEN', 'code');
		return item;
	}
	if (byName.length > 1) fail('NAME_AMBIGUOUS', 'name');
	return byName[0] ?? null;
}

type Problem = { reason: string; field: Field };
type Need = Problem & {
	/// Of `State.told`.
	keys: string[];
	/// Lines further down may name them too.
	later: boolean;
};
/// For each of these the lines that name it, each list once, in a fixed order.
const linesOf = (s: State, keys: string[]) =>
	[
		...new Map(
			keys.map((k) => [s.told.get(k)?.join() ?? '', s.told.get(k) ?? []])
		).values(),
	].sort((a, b) => (a.join() < b.join() ? -1 : 1));

/// What a line says of batch and devices: which of the two columns it uses, and
/// the tracking the product gets by it. Refuses what neither booking could do.
function lotsIn(
	s: State,
	row: ImportRow,
	item: Item,
	isNew: boolean,
	place: Place | null
) {
	const batch = row.batch?.trim() ?? '';
	const serials = serialsOf(row.serials);
	if (batch.length > 64) fail('TOO_LONG', 'batch');
	if (serials.some((c) => c.length > 64)) fail('TOO_LONG', 'serials');
	if (serials.length > MAX_BULK) fail('SERIALS_MANY', 'serials');
	if (new Set(serials.map(lower)).size < serials.length)
		fail('SERIAL_TWICE', 'serials');
	if (batch && serials.length) fail('LOT_BOTH', 'serials');
	const kind: LotKind | null = batch
		? 'batch'
		: serials.length
			? 'serial'
			: null;
	if (!kind)
		return { kind, codes: [], known: [], tracking: null, only: null };
	// eslint-disable-next-line security/detect-object-injection -- closed union
	const column = COLUMN_OF[kind];
	const codes = batch ? [batch] : serials;
	const known = codes.map((c) => s.lots.get(lotKey(item.key, c)));
	if (known.some((l) => l && l.kind !== kind)) fail('NOT_TRACKED', column);
	const lying =
		place && s.lotted.get(stockKey(item.key, place.key, null, null));
	// What lies there can be counted, whatever the product asks for now.
	if (
		item.tracking !== kind &&
		lying &&
		codes.every((c) => lying.has(lotKey(item.key, c)))
	)
		return { kind, codes, known, tracking: null, only: 'set' as const };
	const tracking = item.tracking === kind ? null : kind;
	if (tracking) {
		// The tracking of a product people have is theirs to change.
		if (item.tracking !== 'none' || !(isNew || s.fresh.has(item.key)))
			fail('NOT_TRACKED', column);
		if (!s.trackNew) fail('TRACK_NEW', column);
	}
	if (
		(tracking || known.includes(undefined)) &&
		// eslint-disable-next-line security/detect-object-injection -- closed union
		!s.modules.includes(MODULE_OF[kind])
	)
		fail('MODULE_OFF', column);
	return { kind, codes, known, tracking, only: null };
}

type Plan = ReturnType<typeof plan>;

/// What a line would do, or a LineError. Changes nothing.
function plan(s: State, row: ImportRow) {
	const text = (field: Column, max: number) => {
		// eslint-disable-next-line security/detect-object-injection -- closed union
		const value = row[field]?.trim() ?? '';
		return value.length > max ? fail('TOO_LONG', field) : value;
	};
	const name = text('name', 255);
	const codes = codesOf(row.code);
	if (codes.length > 100 || codes.some((c) => c.length > 64))
		fail('CODE', 'code');
	if (codes.some((c) => SHORTENED.test(c))) fail('CODE_NUMBER', 'code');
	const found = itemOf(s, name, codes);
	if (!found) {
		if (!name) fail('NAME_MISSING', 'name');
		if (!s.manager) fail('MANAGER', 'name');
		if (s.left === 0) fail('LIMIT', 'name');
	}
	const unitName = text('unit', 32);
	const item: Item = found ?? {
		key: `new:${lower(name)}`,
		name,
		baseUnit: unitName || 'Stück',
		tracking: 'none',
		category: null,
		manufacturer: null,
		manufacturerNumber: null,
		shelfLifeDays: null,
		openedLifeDays: null,
		tags: [],
		codes: new Map(),
		units: [],
		values: new Map(),
		min: null,
		defaultAt: null,
		hidden: false,
	};

	const kept: Field[] = [];
	/// The value to fill in; none when the product has one or only managers may.
	const fill = <T>(
		field: Field,
		value: T | null,
		stored: T | null,
		same: (a: T, b: T) => boolean
	): T | undefined => {
		if (value === null || (stored !== null && same(value, stored)))
			return undefined;
		if (stored === null && s.manager) return value;
		kept.push(field);
		return undefined;
	};
	const equal = <T>(a: T, b: T) => a === b;
	const days = (field: Column) => {
		const value = text(field, 32);
		if (!value) return null;
		return /^\d{1,5}$/.test(value) && Number(value) <= 36_500
			? Number(value)
			: fail('DAYS', field);
	};
	if (name && !sameName(name, item.name)) kept.push('name');
	const tags = [
		...new Set(
			(row.tags ?? '')
				.split(',')
				.map((t) => t.trim())
				.filter(Boolean)
		),
	];
	if (tags.length > MAX_TAGS || tags.some((t) => t.length > 64))
		fail('TOO_LONG', 'tags');
	const data = {
		category: fill(
			'category',
			text('category', 255) || null,
			item.category,
			equal
		),
		manufacturer: fill(
			'manufacturer',
			text('manufacturer', 255) || null,
			item.manufacturer,
			equal
		),
		manufacturerNumber: fill(
			'manufacturerNumber',
			text('manufacturerNumber', 255) || null,
			item.manufacturerNumber,
			equal
		),
		shelfLifeDays: fill(
			'shelfLifeDays',
			days('shelfLifeDays'),
			item.shelfLifeDays,
			equal
		),
		openedLifeDays: fill(
			'openedLifeDays',
			days('openedLifeDays'),
			item.openedLifeDays,
			equal
		),
		tags: fill(
			'tags',
			tags.length ? tags : null,
			item.tags.length ? item.tags : null,
			(a, b) => a.length === b.length && a.every((t) => b.includes(t))
		),
	};
	const values = new Map<string, string>();
	const category = item.category ?? data.category ?? null;
	for (const { fieldId, value } of row.customFields ?? []) {
		const cell = value?.trim();
		if (!cell) continue;
		const at = `custom:${fieldId}` as const;
		const field = s.fields.get(fieldId) ?? fail('FIELD_GONE', at);
		const stored = item.values.get(fieldId);
		const read = customValue(field, cell, s.comma, stored);
		if (read === stored) continue;
		// Nobody would see it there.
		if (!appliesTo(field, category)) {
			kept.push(at);
			continue;
		}
		const filled = fill(at, read, stored ?? null, equal);
		if (filled !== undefined) values.set(fieldId, filled);
	}
	let newCodes = codes.filter((c) => !item.codes.has(lower(c)));
	if (newCodes.length && !s.manager) {
		newCodes = [];
		kept.push('code');
	}

	const units: Unit[] = [];
	for (const unit of parseUnits(row.units?.trim() ?? '', s.comma)) {
		if (sameUnit(unit.name, item.baseUnit)) fail('UNITS', 'units');
		const same = item.units.find((u) => sameUnit(u.name, unit.name));
		if (same?.factor.eq(unit.factor)) continue;
		if (!same && s.manager) units.push(unit);
		else if (!kept.includes('units')) kept.push('units');
	}
	if (item.units.length + units.length > MAX_UNITS) fail('UNITS', 'units');

	const minText = text('minQuantity', 32);
	const minimum = minText
		? amount(minText, s.comma, 'MIN_QUANTITY', 'minQuantity')
		: null;
	const min = fill(
		'minQuantity',
		minimum?.gt(0) ? minimum : null,
		item.min,
		(a, b) => a.eq(b)
	);

	// The unit, also for a line that only names the base unit.
	const unit =
		!unitName || sameName(unitName, item.baseUnit)
			? // A pack's code alone counts packs, as when it is scanned.
				(!unitName &&
					codes.length === 1 &&
					item.codes.get(lower(codes[0]!))) ||
				null
			: ([...item.units, ...units].find((u) =>
					sameUnit(u.name, unitName)
				) ?? fail('UNIT', 'unit'));
	const note = text('note', 1000);
	const dateText = text('expiresOn', 32);
	const expiresOn = dateText ? dateOf(dateText, 'expiresOn') : null;
	const openedText = text('openedOn', 32);
	const openedOn = openedText ? dateOf(openedText, 'openedOn') : null;
	if (openedOn && openedOn > s.today) fail('DATE', 'openedOn');

	const quantityText = text('quantity', 32);
	const entered = quantityText
		? amount(quantityText, s.comma, 'QUANTITY', 'quantity')
		: null;
	if (!entered && !s.manager) fail('QUANTITY_MISSING', 'quantity');
	let quantity = entered;
	if (entered && unit) {
		try {
			quantity = toBase(entered, unit.factor);
		} catch {
			fail('QUANTITY', 'quantity');
		}
	}
	const path = row.location?.trim() ?? '';
	const at = path ? placeAt(s, path) : null;
	const defaultAt =
		entered || !at
			? undefined
			: fill('location', at.place, item.defaultAt, (a, b) => a === b);
	// The default place stays another one: nothing to create for it.
	const fresh = entered || defaultAt ? (at?.fresh ?? []) : [];
	const place = entered
		? (at?.place ??
			item.defaultAt ??
			s.fallback ??
			fail('LOCATION_MISSING', 'location'))
		: (at?.place ?? null);
	const lot = lotsIn(s, row, item, !found, place);
	const tracking = lot.tracking ?? item.tracking;
	if (lot.kind && !entered) fail('QUANTITY_MISSING', 'quantity');
	// Devices are whole.
	if (tracking === 'serial' && quantity && !quantity.isInteger())
		fail('QUANTITY', 'quantity');
	const present = !!quantity && !quantity.isZero();
	if (lot.kind === 'serial' && present && !quantity!.eq(lot.codes.length))
		fail('SERIAL_COUNT', 'serials');
	// A file without the column does not tell opened packs of a batch apart.
	const opened = row.openedOn == null ? undefined : openedOn;
	const ofLot = lot.known[0]?.expiresOn ?? null;
	const batchAt = (item: string, place: string, shown?: string) =>
		batchKey(item, place, lot.codes[0]!, opened, shown);
	const amounts =
		lot.kind === 'batch' && place
			? s.packs.get(batchAt(item.key, place.key))
			: undefined;
	const apart =
		!!expiresOn &&
		!openedOn &&
		!ofLot &&
		!!lot.known[0]?.dates.has(day(expiresOn));
	const dated =
		expiresOn && !openedOn && !ofLot && !apart
			? 'own'
			: shownKey(expiresOn, ofLot);
	const shown = row.expiresOn == null ? undefined : dated;
	const otherDate = lot.known.filter(
		(l) =>
			present &&
			expiresOn &&
			l?.expiresOn &&
			(openedOn
				? expiresOn > l.expiresOn
				: day(expiresOn) !== day(l.expiresOn))
	);
	// What is there already can be counted.
	for (const l of otherDate)
		if (
			!(lot.kind === 'batch'
				? opened !== undefined &&
					amounts?.has(batchAt(item.key, place!.key, dated))
				: l!.at === place!.key &&
					day(l!.openedOn) === day(openedOn) &&
					day(l!.shown) === day(expiresOn))
		)
			fail('LOT_DATE', 'expiresOn');
	const priceText = s.noPrices ? '' : text('price', 32);
	const price = priceText
		? amount(priceText, s.comma, 'PRICE', 'price', 4)
		: null;
	if (price?.gte('1e14')) fail('PRICE', 'price');

	const sets = row.mode === 'set';
	const devices = lot.kind === 'serial';
	const keyOf = (item: string, place: string) =>
		devices
			? devicesKey(item, place)
			: lot.kind
				? batchAt(item, place, shown)
				: stockKey(item, place, expiresOn, openedOn);
	const key = entered && keyOf(item.key, place!.key);
	const here = place && stockKey(item.key, place.key, null, null);
	const here_ = (l: Known | undefined) => !!l && l.at === place!.key;
	// Which of the devices are here now.
	const there = devices
		? lot.codes.filter((c) => here_(s.lots.get(lotKey(item.key, c))))
		: [];
	const twice = devices
		? lot.codes.flatMap((c) => s.named.get(lotKey(item.key, c)) ?? [])
		: [];
	if (twice.length) {
		for (const line of twice) s.twice.add(line);
		fail('SERIAL_TWICE', 'serials');
	}
	if (devices && present) {
		if (lot.known.some((l) => l?.issued)) fail('SERIAL_ISSUED', 'serials');
		if (lot.known.some((l) => l && l.at !== null && !here_(l)))
			fail('SERIAL_IN_STOCK', 'serials');
	}
	/// What stops only one of the two ways to book the line.
	const addProblem: Problem | null =
		present && there.length
			? { reason: 'SERIAL_IN_STOCK', field: 'serials' }
			: lot.only === 'set'
				? { reason: 'NOT_TRACKED', field: COLUMN_OF[lot.kind] }
				: otherDate.length
					? { reason: 'LOT_DATE', field: 'expiresOn' }
					: null;
	const lying = !lot.kind && entered ? s.lotted.get(here!) : undefined;
	const columns = [...new Set(lying?.values())].map(
		// eslint-disable-next-line security/detect-object-injection -- closed union
		(kind) => COLUMN_OF[kind]
	);
	// eslint-disable-next-line security/detect-object-injection -- closed union
	const unsaid = columns.find((column) => row[column] == null);
	const own = key && lot.kind === 'batch' ? key : null;
	const beside = [...((own && shown && amounts) || [])].filter(
		(k) => k !== own
	);
	/// What the import has to name too, or a count would add to it: a line without
	/// a number, or without the date of an opened pack, is what lies there besides.
	const need: Need | null = !present
		? null
		: lying && !unsaid
			? {
					reason: 'LOT_NEEDED',
					field: columns[0]!,
					keys: [...lying.keys()],
					later: true,
				}
			: beside.length && (!expiresOn || !amounts!.has(own!))
				? {
						reason: 'LOT_DATE',
						field: 'expiresOn',
						keys: beside,
						later: !expiresOn,
					}
				: null;
	const setProblem: Problem | null = unsaid
		? { reason: 'LOT_NEEDED', field: unsaid }
		: need && !s.whole && need.keys.some((k) => !s.told.has(k))
			? need
			: null;
	/// For the preview: the lines that name them, of those before this one.
	const told = need && !need.later ? linesOf(s, need.keys) : null;
	const problem = sets ? setProblem : row.mode === 'add' ? addProblem : null;
	if (problem) fail(problem.reason, problem.field);
	// The last count would win silently.
	if (sets && !devices && key && !s.whole && isCounted(s, key))
		fail('SET_TWICE', 'quantity');
	const now = key ? (s.stock.get(key) ?? new Decimal(0)) : null;
	const ownCodes = new Set(lot.codes.map(lower));
	const removes =
		sets && devices
			? (row.removes ?? []).filter(
					(c) =>
						!ownCodes.has(lower(c)) &&
						here_(s.lots.get(lotKey(item.key, c)))
				)
			: [];
	const books =
		!!entered &&
		(present ||
			(sets &&
				// No number is stored to say that it is not there.
				(lot.kind === null ||
					there.length > 0 ||
					removes.length > 0 ||
					(!devices && lot.known[0] !== undefined))));
	const after =
		now && quantity && row.mode !== 'skip'
			? !sets
				? now.plus(quantity)
				: devices
					? now
							.plus(quantity)
							.minus(there.length)
							.minus(removes.length)
					: quantity
			: now;
	const average = s.averages.get(item.key);
	// A count is no purchase: its price counts only where there is none yet.
	const startsPrice = !!price && present && s.manager && !average;
	if (price && !(sets ? startsPrice || average?.eq(price) : books))
		kept.push('price');
	const completes =
		Object.values(data).some((v) => v !== undefined) ||
		values.size > 0 ||
		newCodes.length > 0 ||
		units.length > 0;
	return {
		lot,
		opened,
		/// As in `BookingInput`.
		apart,
		/// Undefined: the file has no such column.
		until: row.expiresOn == null ? undefined : expiresOn,
		need,
		told,
		keyOf,
		here,
		there,
		removes,
		addProblem,
		setProblem,
		price,
		startsPrice,
		average,
		item,
		isNew: !found,
		data,
		values,
		codes: newCodes,
		units,
		completes,
		min,
		defaultAt,
		place,
		fresh,
		expiresOn,
		openedOn,
		note,
		entered,
		unit,
		quantity,
		books,
		key,
		sets,
		now,
		after,
		other:
			place && !expiresOn && !openedOn && entered
				? (lot.kind ? s.loose : s.others).get(here!)
				: null,
		kept,
		unchanged: !(
			!found ||
			completes ||
			min ||
			defaultAt ||
			fresh.length ||
			books
		),
	};
}

/// What a line names, by the ids of product and place.
const namesOf = (p: Plan, item: string, place: string | undefined) => [
	...[...p.lot.codes, ...p.removes].map((c) => lotKey(item, c)),
	...(p.lot.kind === 'batch' && place ? [p.keyOf(item, place)] : []),
];
function tell(s: State, p: Plan, line: number) {
	if (p.lot.kind)
		for (const k of namesOf(p, p.item.key, p.place?.key))
			s.told.set(k, [...(s.told.get(k) ?? []), line]);
}

/// Carries a planned line over into the state.
function commit(s: State, p: Plan, { line, mode }: ImportRow) {
	const { item } = p;
	for (const place of p.fresh) put(s.places, pathKey(place.path), place);
	if (p.isNew) {
		put(s.byName, lower(item.name), item);
		if (s.left !== null) s.left--;
	}
	for (const code of p.codes) {
		item.codes.set(lower(code), null);
		s.byCode.set(lower(code), item);
	}
	item.category ??= p.data.category ?? null;
	item.manufacturer ??= p.data.manufacturer ?? null;
	item.manufacturerNumber ??= p.data.manufacturerNumber ?? null;
	item.shelfLifeDays ??= p.data.shelfLifeDays ?? null;
	item.openedLifeDays ??= p.data.openedLifeDays ?? null;
	if (p.data.tags) item.tags = p.data.tags;
	item.units.push(...p.units);
	for (const [id, value] of p.values) item.values.set(id, value);
	item.min ??= p.min ?? null;
	item.defaultAt ??= p.defaultAt ?? null;
	if (p.isNew) s.fresh.add(item.key);
	if (p.lot.tracking) item.tracking = p.lot.tracking;
	// Without a mode nobody knows yet what the line does to the stock.
	if (p.key && p.after && mode) s.stock.set(p.key, p.after);
	if (p.key && p.sets) count(s, p.key);
	if (p.price && p.quantity?.gt(0) && !s.averages.has(item.key))
		s.averages.set(item.key, p.price);
	if (!p.lot.kind) return;
	if (p.lot.kind === 'serial')
		for (const c of p.lot.codes) s.named.set(lotKey(item.key, c), line);
	tell(s, p, line);
	if (!p.books) return;
	const gone = p.quantity!.isZero();
	const lying = s.lotted.get(p.here!) ?? new Map<string, LotKind>();
	s.lotted.set(p.here!, lying);
	if (!gone)
		for (const c of p.lot.codes) lying.set(lotKey(item.key, c), p.lot.kind);
	const at = (code: string) => {
		const key = lotKey(item.key, code);
		const known = s.lots.get(key) ?? {
			code,
			kind: p.lot.kind!,
			expiresOn: null,
			at: null,
			openedOn: null,
			shown: null,
			dates: new Set<string>(),
			issued: false,
		};
		s.lots.set(key, known);
		return known;
	};
	for (const code of p.lot.codes) {
		const lot = at(code);
		if (p.expiresOn && !lot.expiresOn) {
			if (p.openedOn) lot.dates.add(day(p.expiresOn));
			else if (!gone && !p.apart) lot.expiresOn = p.expiresOn;
		}
		if (lot.kind === 'batch') continue;
		if (!gone) lot.at = p.place!.key;
		else if (p.there.includes(code)) lot.at = null;
	}
	for (const code of p.removes) at(code).at = null;
}

function checkRows(rows: ImportRow[], max: number) {
	if (
		!rows.length ||
		rows.length > max ||
		new Set(rows.map((r) => r.line)).size < rows.length ||
		rows.some((r) => (r.removes?.length ?? 0) > MAX_BULK)
	)
		invalid('Invalid rows');
}

const failed = (e: unknown) => {
	if (!(e instanceof LineError)) throw e;
	return { reason: e.reason, field: e.field };
};

/// What `importRows` would do, line by line. Writes nothing.
export async function importPreview(
	who: Importer,
	{ rows, ...options }: Options & { rows: ImportRow[] }
) {
	checkRows(rows, MAX_ROWS);
	const state = await load(prisma, who, options, rows);
	state.whole = true;
	const { left } = state;
	/// What lies there before the import: what comes with it is named by it.
	const lotsBefore = new Map(
		[...state.lotted].map(([here, lots]) => [here, [...lots.keys()]])
	);
	const plans = new Map<number, Plan>();
	/// The devices that were there, by product and place.
	const devices = new Map<string, string[]>();
	for (const [key, l] of state.lots)
		if (l.kind === 'serial' && l.at) {
			const item = key.slice(0, key.indexOf('|'));
			put(devices, stockKey(item, l.at, null, null), l.code);
		}
	/// Those the file has, also in a line that is skipped or wrong.
	const named = new Set<string>();
	const counts = new Map<string, { key: string; item: string }>();
	/// The row as a number: the key has ids the caller may not see.
	const rowsSeen = new Map<string, string>();
	const opaque = (key: string) => {
		if (!rowsSeen.has(key)) rowsSeen.set(key, `${rowsSeen.size}`);
		return rowsSeen.get(key);
	};
	const lines = rows.map((row) => {
		let p: Plan;
		try {
			p = plan(state, row);
		} catch (e) {
			for (const c of serialsOf(row.serials)) named.add(lotKey('', c));
			return {
				line: row.line,
				action: 'error',
				...failed(e),
				newLocation: false,
				kept: [],
				unchanged: false,
			};
		}
		if (row.mode !== 'skip') commit(state, p, row);
		else tell(state, p, row.line);
		plans.set(row.line, p);
		const { hidden } = p.item;
		if (p.lot.kind === 'serial') {
			for (const c of p.lot.codes) named.add(lotKey(p.item.key, c));
			if (!hidden && p.key)
				counts.set(p.here!, { key: p.key, item: p.item.key });
		}
		return {
			line: row.line,
			action: p.isNew ? 'create' : 'update',
			productId: hidden ? null : p.item.id,
			productName: hidden ? null : p.item.name,
			baseUnit: hidden ? null : p.item.baseUnit,
			locationPath: p.place?.path,
			newLocation: p.fresh.length > 0,
			expiresOn: p.expiresOn,
			openedOn: p.openedOn,
			quantity: p.quantity,
			stockNow: p.now,
			stockAfter: p.after,
			stockKey: p.key && opaque(p.key),
			otherStock: p.other?.isZero() ? null : p.other,
			kept: hidden ? [] : p.kept,
			unchanged: p.unchanged,
			batch: p.lot.kind === 'batch' ? p.lot.codes[0] : null,
			tracking: p.lot.tracking,
			devicesHere: p.lot.kind === 'serial' ? p.there.length : null,
			addReason: p.addProblem?.reason,
			addField: p.addProblem?.field,
			setReason: p.setProblem?.reason,
			setField: p.setProblem?.field,
			price: p.price,
			startsPrice: p.startsPrice,
			averagePrice: p.price && p.average,
		};
	});
	const leftover = [...counts].flatMap(([here, { key, item }]) => {
		const serials = (devices.get(here) ?? []).filter(
			(c) => !named.has(lotKey(item, c)) && !named.has(lotKey('', c))
		);
		return serials.length
			? [
					{
						stockKey: opaque(key),
						serials: serials.sort().slice(0, MAX_BULK),
						total: serials.length,
					},
				]
			: [];
	});
	// What depends on the lines further down.
	const refused = (
		{ line }: { line: number },
		{ reason, field }: Problem
	) => ({
		line,
		action: 'error',
		reason,
		field,
		newLocation: false,
		kept: [],
		unchanged: false,
	});
	/// Lines that will not be imported: they name nothing.
	const out = new Set(
		rows.filter((r) => r.mode === 'skip').map((r) => r.line)
	);
	const needs = new Map<string, object>();
	const apart = lines.map((shown) => {
		const p = plans.get(shown.line);
		const twice: Problem | null = state.twice.has(shown.line)
			? { reason: 'SERIAL_TWICE', field: 'serials' }
			: p?.sets &&
				  p.key &&
				  p.lot.kind !== 'serial' &&
				  (state.counted.get(p.key)! > 1 ||
						state.partly.has(p.key) ||
						wider(p.key).some((k) => state.counted.has(k)))
				? { reason: 'SET_TWICE', field: 'quantity' }
				: null;
		if (!twice) return shown;
		if (!p?.sets)
			return { ...shown, setReason: twice.reason, setField: twice.field };
		out.add(shown.line);
		return refused(shown, twice);
	});
	const told = apart.map((shown) => {
		const p = plans.get(shown.line);
		if (!p?.need || (p.sets && out.has(shown.line))) return shown;
		const { reason, field } = p.need;
		const loose = !p.lot.kind;
		const keys = loose ? (lotsBefore.get(p.here!) ?? []) : p.need.keys;
		if (!keys.length) return shown;
		if (p.sets) {
			const named = p.told ?? linesOf(state, keys);
			if (named.every((by) => by.some((l) => !out.has(l)))) return shown;
			out.add(shown.line);
			return refused(shown, p.need);
		}
		const key = loose ? p.here! : `${p.key}|${shown.line}`;
		if (!needs.has(key)) {
			// Devices no line has, which the person may book out instead.
			const left = keys.filter((k) => !state.told.has(k));
			const devices =
				loose &&
				left.length &&
				leftover.find(
					(l) =>
						l.total === left.length &&
						l.stockKey ===
							rowsSeen.get(devicesKey(p.item.key, p.place!.key))
				);
			needs.set(key, {
				key: opaque(key),
				reason,
				field,
				named:
					p.told ??
					linesOf(
						state,
						devices ? keys.filter((k) => state.told.has(k)) : keys
					),
				leftover: devices ? devices.stockKey : null,
			});
		}
		return { ...shown, needs: opaque(key) };
	});
	return {
		productsLeft: left,
		pricesIgnored: rows.some((r) => r.price?.trim()) ? who.noPrices : null,
		leftover,
		needs: [...needs.values()],
		rows: told,
	};
}

/// Writes a planned line; what it creates gets its id. Returns what the stock
/// changed by, null when nothing was booked.
async function apply(
	tx: Tx,
	who: Importer,
	spaceId: string,
	p: Plan,
	mode: ImportRow['mode'],
	hash: string
) {
	const { item } = p;
	for (const place of p.fresh) {
		const { id } = await tx.location.create({
			data: {
				spaceId,
				parentId: place.parent?.id ?? null,
				name: place.name,
				type: 'other',
			},
		});
		place.id = id;
	}
	if (p.isNew) {
		const { name, baseUnit } = item;
		const product = await createProduct(
			who.ownerKey,
			{
				name,
				baseUnit,
				...(p.lot.tracking && { tracking: p.lot.tracking }),
				...p.data,
				codes: p.codes,
				values: p.values,
			},
			tx
		);
		item.id = product.id;
	} else if (p.completes) {
		await completeProduct(
			tx,
			who.ownerKey,
			item.id!,
			p.data,
			p.codes,
			p.values
		);
	}
	const productId = item.id!;
	// Created by this import without one.
	if (!p.isNew && p.lot.tracking)
		await recordProduct(
			tx,
			{ userId: who.userId, spaceId },
			await tx.product.update({
				where: { id: productId },
				data: { tracking: p.lot.tracking, revision: { increment: 1 } },
			}),
			{
				action: 'update',
				before: { tracking: 'none' },
				after: { tracking: p.lot.tracking },
			}
		);
	for (const unit of p.units) {
		const { name, factor } = unit;
		const { id } = await tx.productUnit.create({
			data: { productId, name, factor },
		});
		unit.id = id;
	}
	if (p.min || p.defaultAt) {
		await completeSetting(
			tx,
			{ spaceId, productId },
			{ minQuantity: p.min, defaultLocationId: p.defaultAt?.id }
		);
	}
	if (!p.books) return null;
	const book = async (input: Partial<BookingInput>) =>
		(
			await bookIn(
				tx,
				who.userId,
				{
					movementId: uuidv7(),
					spaceId,
					type: mode === 'set' ? 'adjust' : 'receive',
					productId,
					locationId: p.place!.id,
					quantity: p.entered!.toString(),
					unitId: p.unit?.id,
					expiresOn: p.expiresOn,
					openedOn: p.openedOn,
					apart: p.apart,
					note: p.note,
					...(mode !== 'set' &&
						p.price && { unitPrice: p.price.toString() }),
					...input,
				},
				hash,
				undefined,
				false
			)
		).quantity!;
	const { kind, codes } = p.lot;
	/// A count takes the lot as the file tells it.
	const as =
		mode === 'set' && kind
			? { openedOn: p.opened, expiresOn: p.until }
			: {};
	/// These devices are not there, opened or not.
	const without = (lotCodes: string[]) =>
		lotCodes.length
			? book({
					lotCodes,
					quantity: '0',
					unitId: null,
					expiresOn: null,
				})
			: new Decimal(0);
	const booked =
		kind === 'batch'
			? await book({ lotCode: codes[0], ...as })
			: kind === 'serial' && p.quantity!.isZero()
				? await without(p.there)
				: await book(kind ? { lotCodes: codes, ...as } : {});
	const changed = booked.plus(await without(p.removes));
	if (mode === 'set' && p.startsPrice) {
		const [stock] = await onHand(tx, [{ spaceId, productId }]);
		if (stock!.gt(0) && !(await averageOf(tx, spaceId, productId)))
			await addChange(tx, {
				spaceId,
				productId,
				kind: 'start',
				price: p.price!,
				average: p.price!,
				note: p.note || null,
				userId: who.userId,
			});
	}
	return changed;
}

/// What a booking may refuse although the line was planned.
const REFUSALS: Record<string, Field> = {
	LOT_DATE: 'expiresOn',
	MODULE_OFF: 'batch',
	NOT_TRACKED: 'batch',
	SERIAL_COUNT: 'serials',
	SERIAL_IN_STOCK: 'serials',
	SERIAL_ISSUED: 'serials',
};

type Result = {
	line: number;
	outcome: 'created' | 'added' | 'set' | 'skipped' | 'failed';
	reason?: string;
	field?: Field;
	booked?: string;
};
/// As stored, with the row a `set` counted and the product it changed.
type Stored = Result & {
	counted?: string;
	product?: string;
	/// What it names, for `State.told`.
	told?: string[];
	/// A product a later line may still give a tracking.
	fresh?: string;
};

/// Imports lines in one transaction under the booking locks. A line that was
/// carried out is remembered by import and line number, with its answer; a
/// failed one is undone alone and may come again.
export async function importRows(
	who: Importer,
	{
		importId,
		rows,
		...options
	}: Options & { importId: string; rows: ImportRow[] }
): Promise<Result[]> {
	assertMovementId(importId);
	checkRows(rows, MAX_BATCH);
	const devices = rows.flatMap((r) => [
		...serialsOf(r.serials),
		...(r.removes ?? []),
	]);
	if (devices.length > MAX_DEVICES) invalid('Too many serial numbers');
	const { spaceId } = options;
	return underBookingLocks(spaceId, async (tx) => {
		const known = new Map(
			(
				await tx.importLine.findMany({
					where: { importId, line: { in: rows.map((r) => r.line) } },
				})
			).map((l) => [l.line, l])
		);
		const open = rows.filter((r) => !known.has(r.line));
		const state = await load(tx, who, options, open);
		// Lines carried out before still count for `SET_TWICE`.
		for (const l of known.values()) {
			const { counted } = l.result as Stored;
			if (counted) count(state, counted);
		}
		// What earlier batches did, where the numbers of the file ask for it.
		if (open.some((r) => (r.batch ?? r.serials) != null)) {
			const before = await tx.$queryRaw<
				{ fresh: string | null; told: string | null }[]
			>`
				SELECT DISTINCT JSON_VALUE(result, '$.fresh') AS fresh,
					JSON_QUERY(result, '$.told') AS told
				FROM ImportLine WHERE importId = ${importId} AND spaceId = ${spaceId}`;
			for (const { fresh, told } of before) {
				if (fresh) state.fresh.add(fresh);
				if (told)
					for (const k of JSON.parse(told) as string[]) {
						state.told.set(k, []);
						// A date some of a batch had stays one of its own, also when
						// those goods are gone since.
						const [, item, code, shown] =
							/^([^|]*)\|[^|]*\|lot:(.*)\|[^|]*\|(\d[^|]*)$/.exec(
								k
							) ?? [];
						if (shown)
							state.lots
								.get(lotKey(item!, code!))
								?.dates.add(shown);
					}
			}
		}
		const stored: Prisma.ImportLineCreateManyInput[] = [];
		/// Whether stock was added, by product.
		const touched = new Map<string, boolean>();
		const lines = { added: 0, set: 0, filled: 0, locations: 0 };
		const created = new Set<string>();
		const completed = new Set<string>();

		// Left out when off, so lines of an import begun before it existed stay the
		// same.
		const { trackNew, ...sent } = options;
		const hashed = { ...sent, ...(trackNew && { trackNew }) };
		const run = async (row: ImportRow): Promise<Result> => {
			const { line, mode } = row;
			const hash = hashOf(who.userId, [hashed, row]);
			const before = known.get(line);
			if (before) {
				const result = { ...(before.result as Stored) };
				delete result.counted;
				delete result.product;
				delete result.told;
				delete result.fresh;
				return before.payloadHash === hash
					? result
					: { line, outcome: 'failed', reason: 'LINE_USED' };
			}
			if (mode === 'skip') return { line, outcome: 'skipped' };
			let p: Plan;
			try {
				p = plan(state, { ...row, mode: mode ?? 'add' });
			} catch (e) {
				return { line, outcome: 'failed', ...failed(e) };
			}
			await tx.$executeRaw`SAVEPOINT import_line`;
			let booked: string | undefined;
			try {
				const by = await apply(tx, who, spaceId, p, mode, hash);
				booked = by?.toString();
				if (!p.unchanged) {
					const id = p.item.id!;
					const added = !!by?.gt(0) && p.quantity!.gt(0);
					touched.set(id, added || !!touched.get(id));
				}
			} catch (e) {
				// The client sends the batch again.
				if (gaveUp(e)) throw e;
				await tx.$executeRaw`ROLLBACK TO SAVEPOINT import_line`;
				const reason = e instanceof HttpError ? e.reason : undefined;
				// eslint-disable-next-line security/detect-object-injection -- our own codes
				const field = reason && REFUSALS[reason];
				if (field) return { line, outcome: 'failed', reason, field };
				// eslint-disable-next-line no-console -- no request logger here
				console.error('import line failed', e);
				return { line, outcome: 'failed', reason: 'FAILED' };
			}
			commit(state, p, { ...row, mode: mode ?? 'add' });
			const id = p.item.id!;
			lines.locations += p.fresh.length;
			if (!p.unchanged)
				lines[!p.books ? 'filled' : p.sets ? 'set' : 'added']++;
			if (p.isNew) created.add(id);
			else if (p.completes && !created.has(id)) completed.add(id);
			const result: Result = {
				line,
				outcome: p.isNew
					? 'created'
					: p.unchanged
						? 'skipped'
						: mode === 'set' && p.books
							? 'set'
							: 'added',
				...(booked !== undefined && { booked }),
			};
			stored.push({
				importId,
				line,
				spaceId,
				payloadHash: hash,
				result: {
					...result,
					...((p.isNew || p.completes) && { product: id }),
					...(state.fresh.has(p.item.key) &&
						p.item.tracking === 'none' && { fresh: id }),
					...(p.key &&
						p.sets && {
							counted: p.keyOf(p.item.id!, p.place!.id!),
						}),
					...(p.lot.kind && {
						told: namesOf(p, p.item.id!, p.place!.id),
					}),
				} satisfies Stored,
			});
			return result;
		};
		const results: Result[] = [];
		for (const row of rows) results.push(await run(row));

		// A product counts once per import, also over several batches.
		const counted = completed.size
			? await tx.$queryRaw<{ id: string }[]>`
				SELECT DISTINCT JSON_VALUE(result, '$.product') AS id
				FROM ImportLine WHERE importId = ${importId}
				AND JSON_VALUE(result, '$.product') IN (${Prisma.join([...completed])})`
			: [];
		await tx.importLine.createMany({ data: stored });
		await recordImport(
			tx,
			{ userId: who.userId, spaceId },
			who.ownerKey,
			importId,
			lines,
			{
				created: created.size,
				completed: completed.size - counted.length,
			}
		);
		for (const added of [true, false]) {
			const ids = [...touched.keys()].filter(
				(id) => touched.get(id) === added
			);
			if (ids.length)
				await syncMinStock(tx, who.userId, spaceId, ids, added);
		}
		return results;
	});
}

/// Deletes what is remembered of imports of more than 90 days ago. The web
/// app offers to continue an import for a few days only.
export async function purgeImportLines(now: Date) {
	await prisma.importLine.deleteMany({
		where: {
			createdAt: { lt: new Date(now.getTime() - 90 * 86_400_000) },
		},
	});
}
