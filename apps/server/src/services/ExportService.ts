import { Readable } from 'node:stream';
import {
	type OrderStatus,
	Prisma,
	type ProjectStatus,
} from '../generated/prisma/client.js';
import prisma from '../database.js';
import { personByMovement, shownNames } from './AssignmentService.js';
import { averages } from './AveragePrice.js';
import {
	choiceName,
	type FieldDefinition,
	liveFields,
	shownValues,
} from './customFieldValues.js';
import {
	type HistoryFilter,
	historyPages,
	kindOf,
	type MovementKind,
} from './HistoryService.js';
import { pageOfOrders } from './OrderService.js';
import { ownerOfSpace, ownerWhere } from './ProductService.js';
import { activeModules } from './modules.js';
import { type ProjectName, projectName, projectText } from './projectName.js';
import { isUsedIn, materialOf, usedIn } from './ProjectService.js';
import { hasReceipts } from './ReceiptService.js';
import { expiryOf, partsOf } from './StockService.js';

export type ExportKind =
	| 'products'
	| 'stock'
	| 'movements'
	| 'assignments'
	| 'suppliers'
	| 'orders'
	| 'projects';
export type ExportLocale = 'de' | 'en';
export const EXPORT_KINDS: readonly string[] = [
	'products',
	'stock',
	'movements',
	'assignments',
	'suppliers',
	'orders',
	'projects',
];

export const TYPES: Record<ExportLocale, Record<MovementKind, string>> = {
	en: {
		receive: 'Receipt',
		consume: 'Consumption',
		move: 'Transfer',
		adjust: 'Correction',
		empty: 'Emptied',
		container_move: 'Container move',
		migration: 'Migration',
		open: 'Opened',
		issue: 'Issue',
		return: 'Return',
		count: 'Stock count',
		identify: 'Number given',
	},
	de: {
		receive: 'Zugang',
		consume: 'Verbrauch',
		move: 'Umlagerung',
		adjust: 'Korrektur',
		empty: 'Geleert',
		container_move: 'Behälter umgelagert',
		migration: 'Übernahme',
		open: 'Geöffnet',
		issue: 'Ausgabe',
		return: 'Rückgabe',
		count: 'Inventur',
		identify: 'Nummer vergeben',
	},
};

const STATUS: Record<ExportLocale, Record<OrderStatus, string>> = {
	en: {
		draft: 'Draft',
		ordered: 'Ordered',
		partial: 'Partly received',
		delivered: 'Received',
		cancelled: 'Cancelled',
	},
	de: {
		draft: 'Entwurf',
		ordered: 'Bestellt',
		partial: 'Teilweise da',
		delivered: 'Geliefert',
		cancelled: 'Storniert',
	},
};

export const PROJECT_STATUS: Record<
	ExportLocale,
	Record<ProjectStatus, string>
> = {
	en: { planned: 'Planned', running: 'Running', closed: 'Closed' },
	de: { planned: 'Geplant', running: 'Läuft', closed: 'Abgeschlossen' },
};

/// Of material that was taken from spaces the reader does not see.
export const ELSEWHERE: Record<ExportLocale, string> = {
	en: 'More material from other spaces',
	de: 'Weiteres Material aus anderen Bereichen',
};

const BATCH = 500;
/// Their material is read at once.
const PROJECTS = 100;
export const BOM = '﻿';

const HEADERS: Record<ExportLocale, Record<ExportKind, string[]>> = {
	en: {
		products: [
			'Name',
			'Category',
			'Tags',
			'Codes',
			'Base unit',
			'Manufacturer',
			'Manufacturer number',
			'Shelf life days',
			'Units',
			'Minimum stock',
			'Default location',
			'Days after opening',
		],
		stock: [
			'Product',
			'Location',
			'Quantity',
			'Unit',
			'Best before',
			'Needs review',
			'Opened on',
		],
		movements: [
			'Time',
			'Type',
			'Product',
			'Quantity',
			'From',
			'To',
			'Best before',
			'Person',
			'Note',
			'Entry unit',
			'Entry quantity',
		],
		assignments: [
			'Device',
			'Serial number',
			'Person',
			'WireStock account',
			'Issued on',
			'Return by',
			'Returned on',
			'From',
			'Returned to',
			'Note',
		],
		suppliers: [
			'Supplier',
			'Customer number',
			'E-mail for orders',
			'Usual lead time in days',
			'Product',
			'Order number',
			'Lead time in days',
			'Preferred',
		],
		orders: [
			'Order',
			'Status',
			'Supplier',
			'Customer number',
			'Ordered on',
			'Delivery date',
			'Deliver to',
			'Product',
			'Order number',
			'Quantity',
			'Unit',
			'Quantity as ordered',
			'Received',
		],
		projects: [
			'Project',
			'Number',
			'Customer',
			'Status',
			'Product',
			'Quantity',
			'Unit',
			'Last withdrawal',
			'Person',
		],
	},
	de: {
		products: [
			'Name',
			'Kategorie',
			'Tags',
			'Codes',
			'Basiseinheit',
			'Hersteller',
			'Herstellernummer',
			'Haltbarkeit in Tagen',
			'Einheiten',
			'Mindestbestand',
			'Standard-Ort',
			'Haltbarkeit nach dem Öffnen in Tagen',
		],
		stock: [
			'Produkt',
			'Lagerort',
			'Menge',
			'Einheit',
			'Mindestens haltbar bis',
			'Prüfen',
			'Geöffnet am',
		],
		movements: [
			'Zeit',
			'Typ',
			'Produkt',
			'Menge',
			'Von',
			'Nach',
			'Mindestens haltbar bis',
			'Person',
			'Notiz',
			'Einheit',
			'Menge in Einheit',
		],
		assignments: [
			'Gerät',
			'Seriennummer',
			'Person',
			'WireStock-Konto',
			'Ausgegeben am',
			'Rückgabe bis',
			'Zurück am',
			'Von',
			'Zurück nach',
			'Notiz',
		],
		suppliers: [
			'Lieferant',
			'Kundennummer',
			'E-Mail für Bestellungen',
			'Übliche Lieferzeit in Tagen',
			'Artikel',
			'Bestellnummer',
			'Lieferzeit in Tagen',
			'Bevorzugt',
		],
		orders: [
			'Bestellung',
			'Status',
			'Lieferant',
			'Kundennummer',
			'Bestellt am',
			'Liefertermin',
			'Lieferort',
			'Artikel',
			'Bestellnummer',
			'Menge',
			'Einheit',
			'Menge wie bestellt',
			'Eingegangen',
		],
		projects: [
			'Projekt',
			'Nummer',
			'Kunde',
			'Status',
			'Artikel',
			'Menge',
			'Einheit',
			'Letzte Entnahme',
			'Person',
		],
	},
};

/// Two more columns of `stock` and `movements`, once the owner has lots.
const lotHeaders = (locale: ExportLocale) =>
	locale === 'de' ? ['Charge', 'Seriennummer'] : ['Batch', 'Serial number'];

/// Three more of `movements`, once the space has receipts of orders.
const RECEIPT_HEADERS: Record<ExportLocale, string[]> = {
	de: ['Bestellung', 'Lieferant', 'Lieferschein'],
	en: ['Order', 'Supplier', 'Delivery note'],
};

/// One more, once a chat client has booked there.
const CLIENT_HEADER: Record<ExportLocale, string> = {
	de: 'Chat-Client',
	en: 'Chat client',
};

/// More of these, for those who may see prices; of `movements` once one has a
/// price, of `projects` and `stock` with the module `valuation`.
export const PRICE_HEADERS: Record<
	ExportLocale,
	Partial<Record<ExportKind, string[]>>
> = {
	de: {
		suppliers: ['Nettopreis in EUR', 'Preis je'],
		orders: ['Nettopreis in EUR', 'Summe netto in EUR'],
		stock: ['Durchschnittspreis netto in EUR'],
		movements: ['Nettopreis in EUR'],
		projects: ['Durchschnittspreis netto in EUR', 'Wert netto in EUR'],
	},
	en: {
		suppliers: ['Net price in EUR', 'Price per'],
		orders: ['Net price in EUR', 'Net sum in EUR'],
		stock: ['Average net price in EUR'],
		movements: ['Net price in EUR'],
		projects: ['Average net price in EUR', 'Net value in EUR'],
	},
};

/// What the import takes a title for: its letters. "Problem" is the column of its
/// file of errors.
const letters = (title: string) =>
	title.toLowerCase().replace(/[^\p{L}]/gu, '');
const TAKEN = new Set(
	[
		...Object.values(HEADERS).flatMap((h) => [...h.products, ...h.stock]),
		...lotHeaders('de'),
		...lotHeaders('en'),
		...Object.values(PRICE_HEADERS).flatMap((h) => h.stock ?? []),
		'Problem',
	].map(letters)
);

/// The titles of the custom fields' columns: other ones than our own columns have
/// in either language and than any other field is called. The import knows all
/// forms (`suggest` in apps/web/src/lib/csvImport.ts).
function fieldTitles(names: string[], locale: ExportLocale) {
	const used = new Set(names.map((n) => n.toLowerCase()));
	const mark = locale === 'de' ? 'eigenes Feld' : 'custom field';
	return names.map((name) => {
		if (!TAKEN.has(letters(name))) return name;
		let title = `${name} (${mark})`;
		for (let n = 2; used.has(title.toLowerCase()); n++)
			title = `${name} (${mark} ${n})`;
		return title;
	});
}

/// A formatted quantity: a number, so a leading minus is not a formula.
class Num {
	constructor(readonly text: string) {}
}
type Cell = string | number | null | undefined | Num;

/// Neutralises a spreadsheet formula, then quotes when needed.
export function cell(value: Cell, sep: string): string {
	let text =
		value instanceof Num ? value.text : value == null ? '' : String(value);
	if (!(value instanceof Num) && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
	return /["\r\n]/.test(text) || text.includes(sep)
		? `"${text.replaceAll('"', '""')}"`
		: text;
}

/// A line of a file, separated as spreadsheets of the language expect.
export function csvLine(cells: Cell[], locale: ExportLocale) {
	const sep = locale === 'de' ? ';' : ',';
	return cells.map((c) => cell(c, sep)).join(sep) + '\r\n';
}

/// In the units column (`Karton=12;Pack=6`) a `;`, `=` or backslash of a name
/// follows a backslash; `parseUnits` of the import reads it.
const escapeUnit = (name: string) => name.replace(/[\\;=]/g, '\\$&');

/// `<name>-<kind>-<date>.csv` with letters and digits only.
export function exportFilename(
	name: string,
	kind: string,
	day: string,
	type: 'csv' | 'pdf' = 'csv'
) {
	const clean =
		name
			.replace(/[^\p{L}\p{N}]+/gu, '-')
			.replace(/^-|-$/g, '')
			.slice(0, 80) || 'space';
	return `${clean}-${kind}-${day}.${type}`;
}

/// Tells an amount in EUR, with up to `digits` decimals: 2 for sums, 4 for prices.
export const euros =
	(locale: ExportLocale) =>
	(value: { toString(): string } | null, digits: number) =>
		value === null
			? '–'
			: new Intl.NumberFormat(locale, {
					style: 'currency',
					currency: 'EUR',
					minimumFractionDigits: 2,
					maximumFractionDigits: digits,
				}).format(value.toString() as `${number}`);

const two = (n: number) => String(n).padStart(2, '0');

export function formats(locale: ExportLocale, timezone: string) {
	const de = locale === 'de';
	const num = (v: { toString(): string } | null) =>
		new Num(
			v == null ? '' : de ? v.toString().replace('.', ',') : v.toString()
		);
	const date = (d: Date | null) =>
		d
			? de
				? `${two(d.getUTCDate())}.${two(d.getUTCMonth() + 1)}.${d.getUTCFullYear()}`
				: d.toISOString().slice(0, 10)
			: '';
	const zoned = new Intl.DateTimeFormat('en-GB', {
		timeZone: timezone,
		year: 'numeric',
		month: '2-digit',
		day: '2-digit',
		hour: '2-digit',
		hour12: false,
		minute: '2-digit',
	});
	const time = (d: Date) => {
		const p = Object.fromEntries(
			zoned.formatToParts(d).map((x) => [x.type, x.value])
		);
		const hm = `${p.hour === '24' ? '00' : p.hour}:${p.minute}`;
		return de
			? `${p.day}.${p.month}.${p.year} ${hm}`
			: `${p.year}-${p.month}-${p.day} ${hm}`;
	};
	return { num, date, time };
}

/// Pages through `find` with a cursor so a large space is never held whole.
async function* pages<T extends { id: string }>(
	find: (cursor: { id: string } | undefined) => Promise<T[]>,
	/// What `find` takes.
	size = BATCH
) {
	let cursor: { id: string } | undefined;
	for (;;) {
		const rows = await find(cursor);
		yield rows;
		if (rows.length < size) return;
		cursor = { id: rows[rows.length - 1]?.id ?? '' };
	}
}

/// Tells a location's name with those above it: "Kitchen / Fridge".
export async function locationPaths(spaceIds: string[]) {
	const locations = await prisma.location.findMany({
		where: { spaceId: { in: spaceIds } },
		select: { id: true, name: true, parentId: true },
	});
	const byId = new Map(locations.map((l) => [l.id, l]));
	return (id: string | null) => {
		const names: string[] = [];
		for (let l = id ? byId.get(id) : undefined; l;) {
			names.push(l.name);
			l = l.parentId ? byId.get(l.parentId) : undefined;
		}
		return names.reverse().join(' / ');
	};
}

type Used = Awaited<ReturnType<typeof materialOf>>[number]['material'][number];
/// The cells of a product on the material list of a project, with `values` also
/// what it was worth.
export const materialRow = (
	{ name, baseUnit, quantity, average, value, lastWithdrawal: last }: Used,
	f: ReturnType<typeof formats>,
	values: boolean
) => [
	name,
	f.num(quantity),
	baseUnit,
	f.time(last.at),
	last.name,
	...(values ? [f.num(average), f.num(value)] : []),
];

export async function exportCsv(args: {
	spaceId: string;
	kind: ExportKind;
	locale: ExportLocale;
	productWhere: Prisma.ProductWhereInput;
	/// Those of the catalog the caller may read.
	spaceIds: string[];
	/// `canSeePrices`: without it no column says a price.
	prices: boolean;
	/// `showsValues`: the same for averages and values.
	values: boolean;
	/// Of `movements`: only these.
	history?: HistoryFilter;
}): Promise<Readable> {
	const { spaceId, kind, locale, productWhere, spaceIds, prices } = args;
	const space = await prisma.space.findUniqueOrThrow({
		where: { id: spaceId },
		select: { timezone: true },
	});
	const f = formats(locale, space.timezone);
	const line = (cells: Cell[]) => csvLine(cells, locale);

	const path = await locationPaths([spaceId]);

	const withLots =
		(kind === 'stock' || kind === 'movements') &&
		(await prisma.lot.count({
			where: { product: ownerWhere(await ownerOfSpace(spaceId)) },
			take: 1,
		})) > 0;
	const withReceipts = kind === 'movements' && (await hasReceipts(spaceId));
	const withClients =
		kind === 'movements' &&
		(await prisma.movement.findFirst({
			where: { spaceId, clientName: { not: null } },
			select: { id: true },
		})) !== null;
	const withProjects =
		(kind === 'movements' || kind === 'assignments') &&
		(await isUsedIn(spaceId));
	const projectCell = (project: ProjectName | null) =>
		withProjects ? [project && projectText(project)] : [];
	const lotsById = async (ids: (string | null | undefined)[]) =>
		new Map(
			(withLots
				? await prisma.lot.findMany({
						where: { id: { in: ids.filter((id) => id != null) } },
					})
				: []
			).map((l) => [l.id, l])
		);
	/// The codes of batches and of devices, each once.
	const lotCells = (
		ids: (string | null | undefined)[],
		lots: Awaited<ReturnType<typeof lotsById>>
	) =>
		withLots
			? (['batch', 'serial'] as const).map((kind) =>
					[...new Set(ids)]
						.flatMap((id) => lots.get(id ?? '') ?? [])
						.filter((l) => l.kind === kind)
						.map((l) => l.code)
						.join(', ')
				)
			: [];

	const withPrices =
		prices &&
		kind === 'movements' &&
		(await prisma.movement.count({
			where: { spaceId, unitPrice: { not: null } },
			take: 1,
		})) > 0;
	const priceColumns =
		kind === 'movements'
			? withPrices
			: kind === 'projects' || kind === 'stock'
				? args.values
				: prices;

	const fields =
		kind === 'products'
			? await liveFields(prisma, ownerWhere(await ownerOfSpace(spaceId)))
			: [];
	const [yes, no] = locale === 'de' ? ['ja', 'nein'] : ['yes', 'no'];
	const fieldCell = ({ type, choices }: FieldDefinition, value: string) =>
		type === 'number'
			? f.num(value)
			: type === 'date'
				? f.date(new Date(value))
				: type === 'choice'
					? choiceName({ choices }, value)
					: type === 'boolean'
						? value === 'true'
							? yes
							: no
						: value;

	async function* rows(): AsyncGenerator<string> {
		yield (
			BOM +
			line([
				...HEADERS[locale][kind],
				...(withLots ? lotHeaders(locale) : []),
				// eslint-disable-next-line security/detect-object-injection -- closed union
				...(withReceipts ? RECEIPT_HEADERS[locale] : []),
				...(withProjects
					? [locale === 'de' ? 'Projekt' : 'Project']
					: []),
				// eslint-disable-next-line security/detect-object-injection -- closed union
				...(withClients ? [CLIENT_HEADER[locale]] : []),
				// eslint-disable-next-line security/detect-object-injection -- closed unions
				...((priceColumns && PRICE_HEADERS[locale][kind]) || []),
				...fieldTitles(
					fields.map((field) => field.name),
					locale
				),
			])
		);
		if (kind === 'products') {
			const where = { AND: [productWhere, { deletedAt: null }] };
			for await (const batch of pages((cursor) =>
				prisma.product.findMany({
					where,
					include: {
						codes: { orderBy: { code: 'asc' } },
						units: {
							orderBy: [{ factor: 'asc' }, { name: 'asc' }],
						},
						settings: { where: { spaceId } },
					},
					orderBy: { id: 'asc' },
					take: BATCH,
					...(cursor && { cursor, skip: 1 }),
				})
			)) {
				for (const p of batch) {
					const values = new Map(
						shownValues(fields, p).map(({ field, value }) => [
							field.id,
							fieldCell(field, value),
						])
					);
					yield line([
						p.name,
						p.category,
						(p.tags as string[]).join(', '),
						p.codes.map((c) => c.code).join(', '),
						p.baseUnit,
						p.manufacturer,
						p.manufacturerNumber,
						p.shelfLifeDays,
						p.units
							.map(
								(u) =>
									`${escapeUnit(u.name)}=${f.num(u.factor).text}`
							)
							.join(';'),
						f.num(p.settings[0]?.minQuantity ?? null),
						path(p.settings[0]?.defaultLocationId ?? null),
						p.openedLifeDays,
						...fields.map((field) => values.get(field.id)),
					]);
				}
			}
		} else if (kind === 'stock') {
			// Per base unit, as the import takes it.
			const prices = args.values
				? await averages(prisma, spaceId)
				: new Map<string, never>();
			// One line for what looks the same: a batch may have several rows, some
			// from before it got its date. Empty ones say nothing.
			type Shown = Prisma.StockItemGetPayload<{ include: { lot: true } }>;
			const lookOf = (s: Shown) =>
				[
					s.productId,
					s.locationId,
					s.lotId,
					s.openedOn?.getTime(),
					expiryOf(s)?.getTime(),
				].join();
			for await (const batch of pages((cursor) =>
				prisma.stockItem.findMany({
					// A merged product keeps its joined rows, empty.
					where: { spaceId, product: { deletedAt: null } },
					include: { product: true, lot: true },
					orderBy: { id: 'asc' },
					take: BATCH,
					...(cursor && { cursor, skip: 1 }),
				})
			)) {
				const lots = await lotsById(batch.map((s) => s.lotId));
				const same = new Map<string, Shown[]>();
				for (const s of await prisma.stockItem.findMany({
					where: {
						spaceId,
						lotId: { in: batch.flatMap((s) => s.lotId ?? []) },
					},
					include: { lot: true },
					orderBy: { id: 'asc' },
				}))
					same.set(lookOf(s), [...(same.get(lookOf(s)) ?? []), s]);
				for (const s of batch) {
					const rows = same.get(lookOf(s)) ?? [s];
					const quantity = rows.reduce(
						(sum, r) => sum.plus(r.quantity),
						new Prisma.Decimal(0)
					);
					if (s.lotId && (rows[0]!.id !== s.id || quantity.isZero()))
						continue;
					yield line([
						s.product.name,
						path(s.locationId),
						f.num(quantity),
						s.product.baseUnit,
						f.date(expiryOf(s)),
						rows.some((r) => r.needsReview)
							? locale === 'de'
								? 'ja'
								: 'yes'
							: '',
						f.date(s.openedOn),
						...lotCells([s.lotId], lots),
						...(args.values
							? [f.num(prices.get(s.productId) ?? null)]
							: []),
					]);
				}
			}
		} else if (kind === 'assignments') {
			for await (const batch of pages((cursor) =>
				prisma.assignment.findMany({
					where: { spaceId },
					include: {
						lot: { include: { product: true } },
						issued: true,
						returned: true,
						project: projectName,
					},
					orderBy: { id: 'asc' },
					take: BATCH,
					...(cursor && { cursor, skip: 1 }),
				})
			)) {
				const nameOf = await shownNames(batch);
				for (const a of batch) {
					yield line([
						a.lot.product.name,
						a.lot.code,
						nameOf(a),
						a.userId ? yes : no,
						f.time(a.issuedAt),
						f.date(a.dueOn),
						a.returnedAt && f.time(a.returnedAt),
						path(a.issued.fromLocationId),
						path(a.returned?.toLocationId ?? null),
						a.note,
						...projectCell(a.project),
					]);
				}
			}
		} else if (kind === 'suppliers') {
			const where = {
				...ownerWhere(await ownerOfSpace(spaceId)),
				deletedAt: null,
			};
			for await (const batch of pages((cursor) =>
				prisma.supplier.findMany({
					where,
					orderBy: { id: 'asc' },
					take: BATCH,
					...(cursor && { cursor, skip: 1 }),
				})
			)) {
				const own = new Map(
					batch.map((s) => [
						s.id,
						[s.name, s.customerNumber, s.email, s.leadTimeDays],
					])
				);
				const without = new Set(own.keys());
				for await (const entries of pages((cursor) =>
					prisma.supplierProduct.findMany({
						where: {
							supplierId: { in: [...own.keys()] },
							product: productWhere,
						},
						include: { product: true },
						orderBy: [{ supplierId: 'asc' }, { id: 'asc' }],
						take: BATCH,
						...(cursor && { cursor, skip: 1 }),
					})
				)) {
					for (const e of entries) {
						without.delete(e.supplierId);
						yield line([
							...own.get(e.supplierId)!,
							e.product.name,
							e.orderNumber,
							e.leadTimeDays,
							e.preferred ? (locale === 'de' ? 'ja' : 'yes') : '',
							...(prices
								? [f.num(e.price), e.product.baseUnit]
								: []),
						]);
					}
				}
				for (const id of without)
					yield line([
						...own.get(id)!,
						...Array<null>(prices ? 6 : 4).fill(null),
					]);
			}
		} else if (kind === 'orders') {
			for await (const batch of pages((cursor) =>
				pageOfOrders({ spaceId }, prices, {
					take: BATCH,
					...(cursor && { cursor, skip: 1 }),
				})
			)) {
				for (const o of batch) {
					for (const l of o.lines) {
						yield line([
							o.number,
							// eslint-disable-next-line security/detect-object-injection -- closed unions
							STATUS[locale][o.status],
							o.supplier.name,
							o.supplier.customerNumber,
							o.orderedAt && f.time(o.orderedAt),
							f.date(o.deliveryOn),
							path(o.locationId),
							l.name,
							l.orderNumber,
							f.num(l.quantity),
							l.baseUnit,
							l.unitQuantity &&
								`${f.num(l.unitQuantity).text} ${l.unitName}`,
							f.num(l.received),
							...(prices ? [f.num(l.price), f.num(l.sum)] : []),
						]);
					}
				}
			}
		} else if (kind === 'projects') {
			const where = {
				...ownerWhere(await ownerOfSpace(spaceId)),
				// What the module shows, and without it what the space has.
				...(!(await activeModules(prisma, spaceId)).includes(
					'projects'
				) && usedIn(spaceId)),
			};
			for await (const batch of pages(
				(cursor) =>
					prisma.project.findMany({
						where,
						orderBy: { id: 'asc' },
						take: PROJECTS,
						...(cursor && { cursor, skip: 1 }),
					}),
				PROJECTS
			)) {
				const lists = await materialOf(
					batch.map((p) => p.id),
					spaceIds
				);
				for (const [i, p] of batch.entries()) {
					const own = [
						p.name,
						p.number,
						p.customer,
						// eslint-disable-next-line security/detect-object-injection -- closed unions
						PROJECT_STATUS[locale][p.status],
					];
					const { material, elsewhere } = lists.at(i)!;
					for (const m of material)
						yield line([...own, ...materialRow(m, f, args.values)]);
					if (elsewhere)
						yield line([
							...own,
							// eslint-disable-next-line security/detect-object-injection -- closed union
							ELSEWHERE[locale],
							...Array<null>(args.values ? 6 : 4).fill(null),
						]);
					else if (!material.length)
						yield line([
							...own,
							...Array<null>(args.values ? 7 : 5).fill(null),
						]);
				}
			}
		} else {
			const names = new Map<string, string>();
			for await (const ids of historyPages(
				spaceId,
				args.history ?? {},
				BATCH
			)) {
				const batch = await prisma.movement.findMany({
					where: { id: { in: ids } },
					include: {
						product: true,
						receipt: { include: { order: true } },
						project: projectName,
					},
					orderBy: { seq: 'asc' },
				});
				const missing = batch
					.map((m) => m.userId)
					.filter((id) => !names.has(id));
				const users = await prisma.user.findMany({
					where: { id: { in: missing } },
					select: { id: true, name: true },
				});
				for (const u of users) names.set(u.id, u.name);
				const lotIds = new Map(
					batch.map((m) => [m.id, partsOf(m).map((p) => p.lotId)])
				);
				const lots = await lotsById([...lotIds.values()].flat());
				const person = await personByMovement(batch);
				for (const m of batch) {
					yield line([
						f.time(m.occurredAt),
						TYPES[locale][kindOf(m)],
						m.product?.name,
						f.num(m.quantity),
						m.type === 'return'
							? person(m.id)
							: path(m.fromLocationId ?? m.movedLocationId),
						m.type === 'issue'
							? person(m.id)
							: path(m.toLocationId),
						f.date(m.expiresOn),
						names.get(m.userId),
						m.note,
						m.unitName,
						f.num(m.unitQuantity),
						...lotCells(lotIds.get(m.id)!, lots),
						...(withReceipts
							? [
									m.receipt?.order.number,
									m.receipt?.order.supplierName,
									m.receipt?.deliveryNote,
								]
							: []),
						...projectCell(m.project),
						...(withClients ? [m.clientName] : []),
						...(withPrices ? [f.num(m.unitPrice)] : []),
					]);
				}
			}
		}
	}
	return Readable.from(rows());
}
