import prisma from '../database.js';
import { Prisma } from '../generated/prisma/client.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';
import { gaveUp } from '../utils/gaveUp.js';
import { uuidv7 } from '../utils/uuid.js';
import { recordImport } from './AuditService.js';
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
	syncMinStock,
	underBookingLocks,
} from './MinStockService.js';
import {
	completeProduct,
	createProduct,
	MAX_TAGS,
	MAX_UNITS,
	type OwnerKey,
	ownerWhere,
	sameName,
	toBase,
} from './ProductService.js';
import { bookIn, dayIn, hashOf } from './StockService.js';

type Tx = Prisma.TransactionClient;
type Decimal = Prisma.Decimal;
const { Decimal } = Prisma;

const MAX_ROWS = 5000;
/// Per `importRows`: the locks are held for well under a second, so people can
/// book in between (a booking gives up after 5 s).
const MAX_BATCH = 50;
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
	/// Of custom fields, texts as in the file too.
	customFields?: { fieldId: string; value?: string | null }[] | null;
	mode?: 'add' | 'set' | 'skip' | null;
};
type Column = Exclude<keyof ImportRow, 'line' | 'mode' | 'customFields'>;
type Field = Column | `custom:${string}`;

type Options = {
	spaceId: string;
	createLocations?: boolean | null;
	/// For lines without a place whose product has no default one.
	locationId?: string | null;
	/// `comma` is 1.234,5; else 1,234.5.
	numberFormat?: 'comma' | 'point' | null;
};

export type Importer = {
	userId: string;
	ownerKey: OwnerKey;
	/// Only managers create or change products, locations and minimum stock.
	manager: boolean;
	/// The products the caller sees.
	visible: Prisma.ProductWhereInput;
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
function plainNumber(text: string, comma: boolean): string | null {
	const [group, point] = comma ? ['.', ','] : [',', '.'];
	const [whole = '', fraction, ...more] = text.split(point);
	const [first = '', ...groups] = whole.split(group);
	const ok =
		!more.length &&
		(fraction === undefined || /^\d{1,3}$/.test(fraction)) &&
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
	field: Field
): Decimal {
	if (/^[-\u2212]\d/.test(text)) fail('NEGATIVE', field);
	const value = new Decimal(plainNumber(text, comma) ?? fail(reason, field));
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
	/// By `stockKey`; without the rows of lots, which no line names.
	stock: Map<string, Decimal>;
	/// The rows an earlier line has set.
	counted: Set<string>;
	/// Dated and opened rows and those of lots together, by product and place.
	others: Map<string, Decimal>;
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
	for (const s of await db.stockItem.findMany({
		where: { spaceId, productId: { in: [...items.keys()] } },
		select: {
			productId: true,
			locationId: true,
			expiresOn: true,
			openedOn: true,
			lotId: true,
			quantity: true,
		},
	})) {
		const item = items.get(s.productId)!;
		const at = place(s.locationId);
		if (!at) continue;
		if (!s.lotId) {
			stock.set(
				stockKey(item.key, at.key, s.expiresOn, s.openedOn),
				s.quantity
			);
		}
		if (s.openedOn || s.expiresOn || s.lotId) {
			const key = stockKey(item.key, at.key, null, null);
			others.set(key, s.quantity.plus(others.get(key) ?? 0));
		}
	}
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
		counted: new Set(),
		others,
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
	// Devices are whole.
	if (item.tracking === 'serial' && quantity && !quantity.isInteger())
		fail('QUANTITY', 'quantity');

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

	const key = entered && stockKey(item.key, place!.key, expiresOn, openedOn);
	const sets = row.mode === 'set';
	// The last count would win silently.
	if (sets && key && s.counted.has(key)) fail('SET_TWICE', 'quantity');
	const now = key ? (s.stock.get(key) ?? new Decimal(0)) : null;
	const books = !!entered && (sets || entered.gt(0));
	const after =
		now && quantity && row.mode !== 'skip'
			? sets
				? quantity
				: now.plus(quantity)
			: now;
	const completes =
		Object.values(data).some((v) => v !== undefined) ||
		values.size > 0 ||
		newCodes.length > 0 ||
		units.length > 0;
	return {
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
				? s.others.get(stockKey(item.key, place.key, null, null))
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

/// Carries a planned line over into the state.
function commit(s: State, p: Plan) {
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
	if (p.key && p.after) s.stock.set(p.key, p.after);
	if (p.key && p.sets) s.counted.add(p.key);
}

function checkRows(rows: ImportRow[], max: number) {
	if (
		!rows.length ||
		rows.length > max ||
		new Set(rows.map((r) => r.line)).size < rows.length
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
	const { left } = state;
	/// The row as a number: the key has ids the caller may not see.
	const rowsSeen = new Map<string, string>();
	const opaque = (key: string) => {
		if (!rowsSeen.has(key)) rowsSeen.set(key, `${rowsSeen.size}`);
		return rowsSeen.get(key);
	};
	return {
		productsLeft: left,
		rows: rows.map((row) => {
			let p: Plan;
			try {
				p = plan(state, row);
			} catch (e) {
				return {
					line: row.line,
					action: 'error',
					...failed(e),
					newLocation: false,
					kept: [],
					unchanged: false,
				};
			}
			if (row.mode !== 'skip') commit(state, p);
			const { hidden } = p.item;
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
			};
		}),
	};
}

/// Writes a planned line; what it creates gets its id. Returns the movement.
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
			{ name, baseUnit, ...p.data, codes: p.codes, values: p.values },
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
	return bookIn(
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
			note: p.note,
		},
		hash,
		undefined,
		false
	);
}

type Result = {
	line: number;
	outcome: 'created' | 'added' | 'set' | 'skipped' | 'failed';
	reason?: string;
	field?: Field;
	booked?: string;
};
/// As stored, with the row a `set` counted and the product it changed.
type Stored = Result & { counted?: string; product?: string };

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
			if (counted) state.counted.add(counted);
		}
		const stored: Prisma.ImportLineCreateManyInput[] = [];
		/// Whether stock was added, by product.
		const touched = new Map<string, boolean>();
		const lines = { added: 0, set: 0, filled: 0, locations: 0 };
		const created = new Set<string>();
		const completed = new Set<string>();

		const run = async (row: ImportRow): Promise<Result> => {
			const { line, mode } = row;
			const hash = hashOf(who.userId, [options, row]);
			const before = known.get(line);
			if (before) {
				const result = { ...(before.result as Stored) };
				delete result.counted;
				delete result.product;
				return before.payloadHash === hash
					? result
					: { line, outcome: 'failed', reason: 'LINE_USED' };
			}
			if (mode === 'skip') return { line, outcome: 'skipped' };
			let p: Plan;
			try {
				p = plan(state, row);
			} catch (e) {
				return { line, outcome: 'failed', ...failed(e) };
			}
			await tx.$executeRaw`SAVEPOINT import_line`;
			let booked: string | undefined;
			try {
				const movement = await apply(tx, who, spaceId, p, mode, hash);
				booked = movement?.quantity?.toString();
				if (!p.unchanged) {
					const id = p.item.id!;
					const added =
						!!movement?.quantity?.gt(0) && p.quantity!.gt(0);
					touched.set(id, added || !!touched.get(id));
				}
			} catch (e) {
				// The client sends the batch again.
				if (gaveUp(e)) throw e;
				await tx.$executeRaw`ROLLBACK TO SAVEPOINT import_line`;
				// eslint-disable-next-line no-console -- no request logger here
				console.error('import line failed', e);
				return { line, outcome: 'failed', reason: 'FAILED' };
			}
			commit(state, p);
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
					...(p.key &&
						p.sets && {
							counted: stockKey(
								p.item.id!,
								p.place!.id!,
								p.expiresOn,
								p.openedOn
							),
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
