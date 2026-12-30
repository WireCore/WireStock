import { Readable } from 'node:stream';
import type { MovementType, Prisma } from '../generated/prisma/client.js';
import prisma from '../database.js';
import { ownerOfSpace, ownerWhere } from './ProductService.js';
import { expiryOf, partsOf } from './StockService.js';

export type ExportKind = 'products' | 'stock' | 'movements';
export type ExportLocale = 'de' | 'en';
export const EXPORT_KINDS: readonly string[] = [
	'products',
	'stock',
	'movements',
];

export const TYPES: Record<ExportLocale, Record<MovementType, string>> = {
	en: {
		receive: 'Receipt',
		consume: 'Consumption',
		move: 'Transfer',
		adjust: 'Correction',
		empty: 'Emptied',
		container_move: 'Container move',
		migration: 'Migration',
		open: 'Opened',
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
	},
};

const BATCH = 500;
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
	},
};

/// Two more columns of `stock` and `movements`, once the owner has lots.
const lotHeaders = (locale: ExportLocale) =>
	locale === 'de' ? ['Charge', 'Seriennummer'] : ['Batch', 'Serial number'];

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
	find: (cursor: { id: string } | undefined) => Promise<T[]>
) {
	let cursor: { id: string } | undefined;
	for (;;) {
		const rows = await find(cursor);
		yield rows;
		if (rows.length < BATCH) return;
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

export async function exportCsv(args: {
	spaceId: string;
	kind: ExportKind;
	locale: ExportLocale;
	productWhere: Prisma.ProductWhereInput;
}): Promise<Readable> {
	const { spaceId, kind, locale, productWhere } = args;
	const space = await prisma.space.findUniqueOrThrow({
		where: { id: spaceId },
		select: { timezone: true },
	});
	const f = formats(locale, space.timezone);
	const line = (cells: Cell[]) => csvLine(cells, locale);

	const path = await locationPaths([spaceId]);

	const withLots =
		kind !== 'products' &&
		(await prisma.lot.count({
			where: { product: ownerWhere(await ownerOfSpace(spaceId)) },
			take: 1,
		})) > 0;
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

	async function* rows(): AsyncGenerator<string> {
		yield (
			BOM +
			line([
				...HEADERS[locale][kind],
				...(withLots ? lotHeaders(locale) : []),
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
					]);
				}
			}
		} else if (kind === 'stock') {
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
				for (const s of batch) {
					yield line([
						s.product.name,
						path(s.locationId),
						f.num(s.quantity),
						s.product.baseUnit,
						f.date(expiryOf(s)),
						s.needsReview ? (locale === 'de' ? 'ja' : 'yes') : '',
						f.date(s.openedOn),
						...lotCells([s.lotId], lots),
					]);
				}
			}
		} else {
			const names = new Map<string, string>();
			for await (const batch of pages((cursor) =>
				prisma.movement.findMany({
					where: { spaceId },
					include: { product: true },
					orderBy: { id: 'asc' },
					take: BATCH,
					...(cursor && { cursor, skip: 1 }),
				})
			)) {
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
				for (const m of batch) {
					yield line([
						f.time(m.occurredAt),
						TYPES[locale][m.type],
						m.product?.name,
						f.num(m.quantity),
						path(m.fromLocationId ?? m.movedLocationId),
						path(m.toLocationId),
						f.date(m.expiresOn),
						names.get(m.userId),
						m.note,
						m.unitName,
						f.num(m.unitQuantity),
						...lotCells(lotIds.get(m.id)!, lots),
					]);
				}
			}
		}
	}
	return Readable.from(rows());
}
