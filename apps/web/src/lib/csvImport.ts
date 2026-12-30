import { toCsv } from './csv';
import type { ImportRow } from './imports';

export const MAX_BYTES = 10 * 1024 * 1024;
export const MAX_LINES = 5000;

/// A file that cannot be read; `import.fileErrors` has the texts.
export class CsvError extends Error {
	constructor(readonly code: 'SIZE' | 'LINES' | 'EMPTY' | 'QUOTE' | 'TYPE') {
		super(code);
	}
}

/// The number is the row a spreadsheet shows: the header is row 1.
export type CsvLine = { line: number; cells: string[] };
export type CsvFile = { name: string; header: string[]; lines: CsvLine[] };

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
	if (failed) header.pop();
	const lines = rows
		.map((cells, i) => ({
			line: i + 2,
			cells: own
				? // Our guard against formulas (`cell` of the export).
					cells.map((c) => c.replace(/^'(?=[=+\-@\t\r])/, ''))
				: cells,
		}))
		.filter(({ cells }) => cells.some((c) => c.trim()));
	if (!lines.length) throw new CsvError('EMPTY');
	if (lines.length > MAX_LINES) throw new CsvError('LINES');
	return { name, header: header.map((h) => h.trim()), lines };
}

export async function readCsv(file: File): Promise<CsvFile> {
	if (file.size > MAX_BYTES) throw new CsvError('SIZE');
	return toFile(file.name, decode(await file.arrayBuffer()));
}

export type ImportField = Exclude<keyof ImportRow, 'line' | 'mode'>;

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
	expiresOn:
		'mindestenshaltbarbis haltbarbis mhd mindesthaltbarkeitsdatum ablaufdatum bestbefore bestbeforedate expiry expirydate expireson',
	minQuantity: 'mindestbestand meldebestand minimumstock minstock minimum',
	note: 'notiz bemerkung kommentar note notes comment',
	units: 'einheiten units',
};
export const FIELDS = Object.keys(NAMES) as ImportField[];

/// A field per column, '' for none; the first column of a kind wins.
export function suggest(
	header: string[],
	fields: readonly ImportField[]
): (ImportField | '')[] {
	const free = new Set(fields);
	return header.map((title) => {
		const name = title.toLowerCase().replace(/[^\p{L}]/gu, '');
		for (const field of free) {
			// eslint-disable-next-line security/detect-object-injection -- closed union
			if (!name || !NAMES[field].split(' ').includes(name)) continue;
			free.delete(field);
			return field;
		}
		return '';
	});
}

/// The lines as the server takes them; empty cells are left out.
export const toRows = (
	file: CsvFile,
	mapping: readonly (ImportField | '')[]
): ImportRow[] =>
	file.lines.map(({ line, cells }) => ({
		line,
		...Object.fromEntries(
			mapping
				.map((field, i) => [field, cells.at(i)?.trim()] as const)
				.filter(([field, value]) => field && value)
		),
	}));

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
