import { toCsv } from './csv';
import type { CustomField } from './customFields';
import type { ImportRow } from './imports';

export const MAX_BYTES = 10 * 1024 * 1024;
export const MAX_LINES = 5000;

/// A file that cannot be read; `import.fileErrors` has the texts.
export class CsvError extends Error {
	constructor(
		readonly code: 'SIZE' | 'LINES' | 'EMPTY' | 'QUOTE' | 'TYPE' | 'TEXT'
	) {
		super(code);
	}
}

/// The number is the row a spreadsheet shows: the header is row 1.
export type CsvLine = { line: number; cells: string[] };
export type CsvFile = {
	name: string;
	separator: string;
	header: string[];
	lines: CsvLine[];
};

/// UTF-8 (with or without BOM), else Windows-1252 as Excel writes it.
export function decode(bytes: ArrayBuffer): string {
	let text: string;
	try {
		text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
	} catch {
		text = new TextDecoder('windows-1252').decode(bytes);
	}
	// A workbook or picture has NULs, a text never.
	if (text.includes('\0')) throw new CsvError('TYPE');
	// macOS may write "ä" as two characters; the catalog has one.
	return text.normalize('NFC');
}

/// The most frequent of `;`, `,` and tab in the first row, outside quotes.
function separatorOf(text: string): string {
	const counts = new Map([
		[';', 0],
		[',', 0],
		['\t', 0],
	]);
	let quoted = false;
	for (const c of text) {
		if (c === '"') quoted = !quoted;
		else if (quoted) continue;
		else if (c === '\n' || c === '\r') break;
		else if (counts.has(c)) counts.set(c, counts.get(c)! + 1);
	}
	return [...counts].sort((a, b) => b[1] - a[1])[0]![0];
}

/// Rows of cells; quotes may hold separators, line breaks and doubled quotes.
export function parseCsv(text: string): string[][] {
	const separator = separatorOf(text);
	const rows: string[][] = [];
	let row: string[] = [];
	let cell = '';
	let quoted = false;
	const endRow = () => {
		rows.push([...row, cell]);
		row = [];
		cell = '';
	};
	for (let i = 0; i < text.length; i++) {
		const c = text.charAt(i);
		if (quoted) {
			if (c !== '"') cell += c;
			else if (text.charAt(i + 1) === '"') cell += text.charAt(i++);
			else quoted = false;
		} else if (c === '"' && !cell) quoted = true;
		else if (c === separator) {
			row.push(cell);
			cell = '';
		} else if (c === '\n' || c === '\r') {
			if (c === '\r' && text.charAt(i + 1) === '\n') i++;
			endRow();
		} else cell += c;
	}
	if (quoted) throw new CsvError('QUOTE');
	if (cell || row.length) endRow();
	return rows;
}

/// The last column of the file with the lines that were left out.
const PROBLEM = 'Problem';

/// How the headers of our exports begin; keep in step with `HEADERS` in
/// apps/server/src/services/ExportService.ts. Later columns may be added.
const OWN = [
	'Name;Category;Tags;Codes;Base unit;Manufacturer',
	'Name;Kategorie;Tags;Codes;Basiseinheit;Hersteller',
	'Product;Location;Quantity;Unit;Best before',
	'Produkt;Lagerort;Menge;Einheit;Mindestens haltbar bis',
];

export function toFile(name: string, text: string): CsvFile {
	const [header = [], ...rows] = parseCsv(text);
	const failed = header.at(-1) === PROBLEM;
	const own = failed || OWN.some((o) => header.join(';').startsWith(o));
	// Our guard against formulas (`cell` of the export).
	const plain = (cell: string) =>
		own ? cell.replace(/^'(?=[=+\-@\t\r])/, '') : cell;
	if (failed) header.pop();
	const lines = rows
		.map((cells, i) => ({
			line: i + 2,
			cells: cells.map(plain),
		}))
		.filter(({ cells }) => cells.some((c) => c.trim()));
	if (!lines.length) throw new CsvError('EMPTY');
	if (lines.length > MAX_LINES) throw new CsvError('LINES');
	return {
		name,
		separator: separatorOf(text),
		header: header.map((h) => plain(h).trim()),
		lines,
	};
}

export async function readCsv(file: File): Promise<CsvFile> {
	if (file.size > MAX_BYTES) throw new CsvError('SIZE');
	return toFile(file.name, decode(await file.arrayBuffer()));
}

export type NumberFormat = 'comma' | 'point';

/// Thousands separators only where they belong; `0.500` has none. The number
/// as `1234.5`, or null. Keep in step with the
/// function of this name in apps/server/src/services/ImportService.ts.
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

/// The number a text is in a format, null when it does not fit.
export function readNumber(
	text: string,
	format: NumberFormat,
	digits?: number
): number | null {
	const plain = plainNumber(text, format === 'comma', digits);
	return plain === null ? null : Number(plain);
}

const NUMBERS = new Set<Target | ''>([
	'quantity',
	'minQuantity',
	'units',
	'price',
]);
/// Whether a column holds numbers; custom fields know it themselves.
const isNumber = (target: Target | '', custom: readonly CustomColumn[]) =>
	NUMBERS.has(target) ||
	custom.some((c) => c.type === 'number' && customKey(c.id) === target);
export const hasNumbers = (
	mapping: readonly (Target | '')[],
	custom: readonly CustomColumn[] = []
) => mapping.some((f) => isNumber(f, custom));

/// How the file writes numbers. Those that fit one format only decide, then
/// the separator (`;` comes with decimal commas, `,` with points; so do our
/// exports). '' leaves it to the person: numbers of both kinds, or only ones
/// like 1.234 in a file without such a separator. `example` is a number that
/// the format changes.
export function numberFormat(
	file: CsvFile,
	mapping: readonly (Target | '')[],
	custom: readonly CustomColumn[] = []
): { format: NumberFormat | ''; example?: string } {
	let comma: string | undefined;
	let point: string | undefined;
	let either: string | undefined;
	for (const { cells } of file.lines) {
		for (const [i, field] of mapping.entries()) {
			if (!isNumber(field, custom)) continue;
			// Only custom fields take numbers below zero.
			const raw = cells.at(i)?.trim() ?? '';
			const cell = field.startsWith('custom:')
				? raw.replace(/^[-\u2212]/, '')
				: raw;
			const texts =
				field === 'units'
					? [...cell.matchAll(/=([\d.,]+)/g)].map((m) => m[1]!)
					: [cell];
			for (const text of texts) {
				const digits = field === 'price' ? 4 : undefined;
				const c = readNumber(text, 'comma', digits);
				const p = readNumber(text, 'point', digits);
				if (c === p) continue;
				if (c !== null && p !== null) either ??= text;
				else if (c !== null) comma ??= text;
				else point ??= text;
			}
		}
	}
	if (comma && point) return { format: '', example: either ?? comma };
	if (comma || point)
		return { format: comma ? 'comma' : 'point', example: either };
	if (file.separator === '\t' && either)
		return { format: '', example: either };
	return {
		format: file.separator === ';' ? 'comma' : 'point',
		example: either,
	};
}

export type ImportField = Exclude<
	keyof ImportRow,
	'line' | 'mode' | 'customFields' | 'removes'
>;
/// What a column goes to: a field of ours or a custom one.
export type Target = ImportField | `custom:${string}`;
export type CustomColumn = Pick<CustomField, 'id' | 'name' | 'type'>;
export const customKey = (id: string) => `custom:${id}` as const;

/// Header names, letters only and in lower case.
const NAMES: Record<ImportField, string> = {
	name: 'name bezeichnung artikel artikelname artikelbezeichnung produkt produktname product productname item itemname',
	code: 'code codes ean gtin barcode strichcode upc artikelnummer sku',
	quantity: 'menge anzahl bestand stückzahl quantity qty amount count stock',
	unit: 'einheit me mengeneinheit basiseinheit unit baseunit uom',
	location:
		'ort lagerort lagerplatz platz standardort location storagelocation place defaultlocation',
	category: 'kategorie warengruppe category group',
	tags: 'tags tag schlagworte schlagwörter labels',
	manufacturer: 'hersteller marke manufacturer brand',
	manufacturerNumber:
		'herstellernummer herstellerartikelnummer manufacturernumber mpn',
	shelfLifeDays: 'haltbarkeitintagen shelflifedays',
	openedLifeDays: 'haltbarkeitnachdemöffnenintagen daysafteropening',
	expiresOn:
		'mindestenshaltbarbis haltbarbis mhd mindesthaltbarkeitsdatum ablaufdatum bestbefore bestbeforedate expiry expirydate expireson',
	openedOn: 'geöffnetam openedon',
	minQuantity: 'mindestbestand meldebestand minimumstock minstock minimum',
	note: 'notiz bemerkung kommentar note notes comment',
	units: 'einheiten units',
	batch: 'charge chargen chargennummer chargennr batch batchnumber lot lotnumber los losnummer',
	serials:
		'seriennummer seriennummern seriennr serialnumber serialnumbers serial serials',
	price: 'preis nettopreis nettopreisineur einkaufspreis einkaufspreisnetto ekpreis ek durchschnittspreisnettoineur price netprice netpriceineur purchaseprice averagenetpriceineur',
};
export const FIELDS = Object.keys(NAMES) as ImportField[];

/// The titles of our exports, as `NAMES`: a custom field of such a name gets
/// `OWN_FIELD` behind it there (`fieldTitles` in ExportService.ts).
const EXPORTED = new Set(
	(
		'name kategorie tags codes basiseinheit hersteller herstellernummer haltbarkeitintagen einheiten mindestbestand standardort haltbarkeitnachdemöffnenintagen produkt lagerort menge einheit mindestenshaltbarbis geöffnetam charge seriennummer durchschnittspreisnettoineur ' +
		'category baseunit manufacturer manufacturernumber shelflifedays units minimumstock defaultlocation daysafteropening product location quantity unit bestbefore openedon batch serialnumber averagenetpriceineur'
	).split(' ')
);
// eslint-disable-next-line security/detect-unsafe-regex -- one optional group, no nesting
const OWN_FIELD = / \((?:eigenes feld|custom field)(?: \d+)?\)$/;

/// A field per column, '' for none; the first column of a kind wins. A title that
/// is the name of a custom field means that one, unless our exports use it.
export function suggest(
	header: string[],
	fields: readonly ImportField[],
	custom: readonly CustomColumn[] = []
): (Target | '')[] {
	const free = new Set(fields);
	const freeCustom = new Map(
		custom.map((c) => [c.name.toLowerCase(), customKey(c.id)])
	);
	const take = (name: string) => {
		const key = freeCustom.get(name);
		freeCustom.delete(name);
		return key;
	};
	const titles = header.map((title) => title.toLowerCase());
	const letters = (title: string) => title.replace(/[^\p{L}]/gu, '');
	// First the exact names, then the columns that can mean nothing else.
	const exact = titles.map((title) =>
		EXPORTED.has(letters(title)) ? undefined : take(title)
	);
	const marked = titles.map(
		(title, i) =>
			exact.at(i) ??
			(OWN_FIELD.test(title)
				? take(title.replace(OWN_FIELD, ''))
				: undefined)
	);
	return titles.map((title, i) => {
		const found = marked.at(i);
		if (found) return found;
		const name = letters(title);
		for (const field of free) {
			// eslint-disable-next-line security/detect-object-injection -- closed union
			if (!name || !NAMES[field].split(' ').includes(name)) continue;
			free.delete(field);
			return field;
		}
		return '';
	});
}

/// Several serial numbers in one cell; as the server reads them.
export const serialsOf = (text: string | null | undefined) =>
	(text ?? '')
		.split(/[\r\n\t,;]+/)
		.map((s) => s.trim())
		.filter(Boolean);

/// The lines as the server takes them; empty cells are left out, but for those
/// that say "without a batch", "without a number", "not opened" and, of a batch,
/// "with its own date".
export const toRows = (
	file: CsvFile,
	mapping: readonly (Target | '')[]
): ImportRow[] => {
	const told = new Set<Target | ''>([
		'batch',
		'serials',
		...(mapping.includes('batch')
			? (['openedOn', 'expiresOn'] as const)
			: []),
	]);
	return file.lines.map(({ line, cells }) => {
		const given = mapping
			.map((field, i) => [field, cells.at(i)?.trim() ?? ''] as const)
			.filter(([field, value]) => field && (value || told.has(field)));
		const customFields = given
			.filter(([field]) => field.startsWith('custom:'))
			.map(([field, value]) => ({
				fieldId: field.slice('custom:'.length),
				value,
			}));
		return {
			line,
			...Object.fromEntries(
				given.filter(([field]) => !field.startsWith('custom:'))
			),
			...(customFields.length && { customFields }),
		};
	});
};

/// Lines of the file with what is wrong with them, to correct and import again.
export const problemCsv = (
	header: string[],
	lines: { cells: string[]; problem: string }[],
	locale: string
) =>
	toCsv(
		[
			[...header, PROBLEM],
			...lines.map(({ cells, problem }) => [
				...header.map((_, i) => cells.at(i) ?? ''),
				problem,
			]),
		],
		locale
	);
