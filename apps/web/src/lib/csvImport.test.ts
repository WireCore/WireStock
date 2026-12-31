import { describe, expect, it } from 'vitest';
import {
	decode,
	FIELDS,
	hasNumbers,
	MAX_LINES,
	numberFormat,
	parseCsv,
	problemCsv,
	readCsv,
	readNumber,
	serialsOf,
	suggest,
	toFile,
	toRows,
} from './csvImport';
import { toCsv } from './csv';

const utf8 = (text: string) => new TextEncoder().encode(text).buffer;
const rowsOf = (text: string) => {
	const file = toFile('a.csv', text);
	return toRows(file, suggest(file.header, FIELDS));
};

describe('decode', () => {
	it('reads UTF-8 with and without BOM, and Windows-1252', () => {
		expect(decode(utf8('\uFEFFStück'))).toBe('Stück');
		expect(decode(utf8('Stück'))).toBe('Stück');
		// "Stück €" as Excel saves it.
		const bytes = [0x53, 0x74, 0xfc, 0x63, 0x6b, 0x20, 0x80];
		expect(decode(new Uint8Array(bytes).buffer)).toBe('Stück €');
		// "ü" in two characters.
		expect(decode(utf8('Stu\u0308ck'))).toBe('Stück');
	});
	it('refuses what is no text', () => {
		expect(() =>
			decode(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0]).buffer)
		).toThrow('TYPE');
	});
});

describe('parseCsv', () => {
	it.each([';', ',', '\t'])('finds the separator %j', (s) => {
		expect(parseCsv(`a${s}"b;,;,\t\t"${s}c\r\n1${s}2${s}3\n`)).toEqual([
			['a', 'b;,;,\t\t', 'c'],
			['1', '2', '3'],
		]);
	});
	it('reads quotes, line breaks in quotes and empty cells', () => {
		expect(
			parseCsv('a;b;c\n"x\r\ny";"say ""hi""";\n;"";5" tube\r"";;')
		).toEqual([
			['a', 'b', 'c'],
			['x\r\ny', 'say "hi"', ''],
			['', '', '5" tube'],
			['', '', ''],
		]);
	});
	it('refuses a quote that never ends', () => {
		expect(() => parseCsv('a;b\n"x;y\n1;2')).toThrow('QUOTE');
	});
});

describe('files', () => {
	it('numbers lines as a spreadsheet does and leaves empty ones out', () => {
		const { lines } = toFile('a.csv', 'Name\n"a\nb"\n\n ; \nc');
		expect(lines).toEqual([
			{ line: 2, cells: ['a\nb'] },
			{ line: 5, cells: ['c'] },
		]);
	});
	it('has limits', async () => {
		const big = new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'a.csv');
		await expect(readCsv(big)).rejects.toThrow('SIZE');
		await expect(readCsv(new File(['Name\n\n'], 'a'))).rejects.toThrow(
			'EMPTY'
		);
		await expect(readCsv(new File([''], 'a'))).rejects.toThrow('EMPTY');
		const lines = 'x\n'.repeat(MAX_LINES);
		expect(toFile('a', `Name\n${lines}`).lines).toHaveLength(MAX_LINES);
		expect(() => toFile('a', `Name\n${lines}x`)).toThrow('LINES');
	});
	it('takes the guard off formula cells in our own files only', () => {
		const own =
			'\uFEFFName;Kategorie;Tags;Codes;Basiseinheit;Hersteller;x\r\n';
		const text = '\'=1+1;\'-a;\'+b;\'@c;\'tis;"\'=""x"""\r\n';
		expect(toFile('a', own.slice(1) + text).lines[0]!.cells).toEqual([
			'=1+1',
			'-a',
			'+b',
			'@c',
			"'tis",
			'="x"',
		]);
		expect(toFile('a', `Name;b\n${text}`).lines[0]!.cells[0]).toBe("'=1+1");
	});
});

describe('suggest', () => {
	it('knows the columns of the mockup and takes each field once', () => {
		expect(
			suggest(
				[
					'Bezeichnung',
					'EAN',
					'Menge',
					'ME',
					'Lagerplatz',
					'Lieferant',
				],
				FIELDS
			)
		).toEqual(['name', 'code', 'quantity', 'unit', 'location', '']);
		expect(suggest(['Name', 'Artikel', ''], FIELDS)).toEqual([
			'name',
			'',
			'',
		]);
		expect(suggest(['Name', 'MHD'], ['name'])).toEqual(['name', '']);
	});
});

// As apps/server/src/services/ExportService.ts writes them.
describe('our own exports', () => {
	const product = {
		line: 2,
		name: '=Tea, green',
		category: 'Drinks',
		tags: 'hot, green',
		code: '111, 222',
		unit: 'Pack',
		manufacturer: 'Leaf',
		location: 'Hall / Shelf 1/2',
		manufacturerNumber: 'N1',
		shelfLifeDays: '30',
		openedLifeDays: '5',
	};
	it('reads products in both languages', () => {
		expect(
			rowsOf(
				'Name;Kategorie;Tags;Codes;Basiseinheit;Hersteller;Herstellernummer;Haltbarkeit in Tagen;Einheiten;Mindestbestand;Standard-Ort;Haltbarkeit nach dem Öffnen in Tagen\r\n' +
					'\'=Tea, green;Drinks;hot, green;111, 222;Pack;Leaf;N1;30;"a\\;b=2,5;Box=12";1,5;Hall / Shelf 1/2;5\r\n'
			)
		).toEqual([
			{ ...product, units: 'a\\;b=2,5;Box=12', minQuantity: '1,5' },
		]);
		expect(
			rowsOf(
				'Name,Category,Tags,Codes,Base unit,Manufacturer,Manufacturer number,Shelf life days,Units,Minimum stock,Default location,Days after opening\r\n' +
					'"\'=Tea, green",Drinks,"hot, green","111, 222",Pack,Leaf,N1,30,a\\;b=2.5;Box=12,1.5,Hall / Shelf 1/2,5\r\n'
			)
		).toEqual([
			{ ...product, units: 'a\\;b=2.5;Box=12', minQuantity: '1.5' },
		]);
	});
	it('reads stock in both languages', () => {
		const row = {
			line: 2,
			name: 'Tea',
			location: 'Hall',
			unit: 'Pack',
		};
		expect(
			rowsOf(
				'Produkt;Lagerort;Menge;Einheit;Mindestens haltbar bis;Prüfen;Geöffnet am\r\nTea;Hall;2,5;Pack;31.01.2030;ja;02.01.2026\r\n'
			)
		).toEqual([
			{
				...row,
				quantity: '2,5',
				expiresOn: '31.01.2030',
				openedOn: '02.01.2026',
			},
		]);
		expect(
			rowsOf(
				'Product,Location,Quantity,Unit,Best before,Needs review,Opened on\r\nTea,Hall,2.5,Pack,2030-01-31,,\r\n'
			)
		).toEqual([{ ...row, quantity: '2.5', expiresOn: '2030-01-31' }]);
	});
});

describe('batch, serial numbers and price', () => {
	const row = { line: 2, name: 'Glue', location: 'Hall', unit: 'Pc' };
	it('come back from our own export in both languages', () => {
		expect(
			rowsOf(
				'Produkt;Lagerort;Menge;Einheit;Mindestens haltbar bis;Prüfen;Geöffnet am;Charge;Seriennummer;Durchschnittspreis netto in EUR\r\nGlue;Hall;2;Pc;;;;L1;;3,1234\r\n'
			)
		).toEqual([
			{
				...row,
				quantity: '2',
				expiresOn: '',
				openedOn: '',
				batch: 'L1',
				serials: '',
				price: '3,1234',
			},
		]);
		expect(
			rowsOf(
				'Product,Location,Quantity,Unit,Best before,Needs review,Opened on,Batch,Serial number,Average net price in EUR\r\nGlue,Hall,1,Pc,,,,,S1,3.1234\r\n'
			)
		).toEqual([
			{
				...row,
				quantity: '1',
				expiresOn: '',
				openedOn: '',
				batch: '',
				serials: 'S1',
				price: '3.1234',
			},
		]);
	});
	it.each([
		[['Chargennummer', 'Seriennummern', 'EK-Preis']],
		[['Lot number', 'Serial numbers', 'Purchase price']],
		[['Losnummer', 'Serials', 'Einkaufspreis (netto)']],
	])('are known as %j', (header) => {
		expect(suggest(header, FIELDS)).toEqual(['batch', 'serials', 'price']);
	});
	it('stay ours beside custom fields of such names', () => {
		const custom = [{ id: 'c', name: 'Charge', type: 'text' as const }];
		expect(
			suggest(['Charge', 'Charge (eigenes Feld)'], FIELDS, custom)
		).toEqual(['batch', 'custom:c']);
	});
	it('prices have four decimals, quantities three', () => {
		expect(readNumber('1,2345', 'comma')).toBeNull();
		expect(readNumber('1,2345', 'comma', 4)).toBe(1.2345);
		const file = toFile('a', 'Name\tPreis\nx\t1,2345');
		expect(numberFormat(file, ['name', 'price']).format).toBe('comma');
		expect(hasNumbers(['price'])).toBe(true);
	});
	it('several numbers in one cell are read as the server does', () => {
		expect(serialsOf(' A1, B 2;C3\n\tD4,, ')).toEqual([
			'A1',
			'B 2',
			'C3',
			'D4',
		]);
		expect(serialsOf(undefined)).toEqual([]);
	});
});

describe('numbers', () => {
	it('fit a format or not', () => {
		for (const [text, comma, point] of [
			['1.234', 1234, 1.234],
			['1,234', 1.234, 1234],
			['1.234,5', 1234.5, null],
			['0.500', null, 0.5],
			['12', 12, 12],
			['1.2345', null, null],
			['ca. 12', null, null],
		] as const) {
			expect(readNumber(text, 'comma')).toBe(comma);
			expect(readNumber(text, 'point')).toBe(point);
		}
	});
	it.each([
		// Other numbers decide before the separator.
		[';', ['1.234', '2,5'], 'comma', '1.234'],
		[';', ['1.234', '2.5'], 'point', '1.234'],
		// Then the separator.
		[';', ['1.234'], 'comma', '1.234'],
		[',', ['1.234'], 'point', '1.234'],
		[';', ['12', '-3', 'x'], 'comma', undefined],
		// Left open.
		['\t', ['7', '1.234'], '', '1.234'],
		[';', ['1.5', '1,5'], '', '1,5'],
		// Nothing to decide.
		['\t', ['7'], 'point', undefined],
	])('%j with %j is %j', (separator, cells, format, example) => {
		const file = toFile(
			'a',
			['Name', 'Menge'].join(separator) +
				cells.map((c) => `\nx${separator}${c}`).join('')
		);
		expect(numberFormat(file, ['name', 'quantity'])).toEqual({
			format,
			example,
		});
		// Only the columns that hold numbers count.
		expect(numberFormat(file, ['name', 'code']).example).toBeUndefined();
	});
	it('are found in the units column', () => {
		const file = toFile('a', 'Name\tUnits\nx\tBox=12;Can=2,5');
		expect(numberFormat(file, ['name', 'units']).format).toBe('comma');
	});
});

describe('custom fields', () => {
	const custom = [
		{ id: 'q', name: 'Menge', type: 'number' as const },
		{ id: 'b', name: 'Marke', type: 'text' as const },
		{ id: 'v', name: 'Volt', type: 'number' as const },
	];
	it('take their own columns, ours stay ours', () => {
		// As exported: a name of ours has a mark, wherever the column is.
		for (const mark of ['(eigenes Feld)', '(custom field)'])
			expect(
				suggest(
					['Name', 'Menge', `Menge ${mark}`, 'Marke', 'VOLT'],
					FIELDS,
					custom
				)
			).toEqual(['name', 'quantity', 'custom:q', 'custom:b', 'custom:v']);
		// Each once, and none without a definition.
		expect(suggest(['Volt', 'Volt', 'Watt'], FIELDS, custom)).toEqual([
			'custom:v',
			'',
			'',
		]);
		expect(suggest(['Marke'], FIELDS)).toEqual(['manufacturer']);
	});
	it.each([[false], [true]])(
		'come back to their own columns, also with names like our titles (turned: %s)',
		(turned) => {
			// The titles as the export writes them, in German and English.
			const all = [
				['Menge', 'Menge (eigenes Feld 3)', 'Menge (custom field)'],
				['Menge (eigenes Feld)', 'Menge (eigenes Feld)', ''],
				['Menge (eigenes Feld 2)', 'Menge (eigenes Feld 2)', ''],
				['Gewicht', 'Gewicht', ''],
				['Gewicht (custom field)', 'Gewicht (custom field)', ''],
				['+Pol', '+Pol', ''],
				['=Summe', '=Summe', ''],
			].map(([name, de, en]) => ({
				name: name!,
				de: de!,
				en: en || de!,
			}));
			if (turned) all.reverse();
			const fields = all.map(({ name }) => ({
				id: name,
				name,
				type: 'text' as const,
			}));
			for (const locale of ['de', 'en'] as const) {
				const own = ['Name', 'Category', 'Tags', 'Codes', 'Base unit'];
				const header = [
					...own,
					'Manufacturer',
					// eslint-disable-next-line security/detect-object-injection -- closed union
					...all.map((f) => f[locale]),
				];
				const text = toCsv([header, header.map(() => 'x')], locale);
				const file = toFile('a.csv', text.replace('\uFEFF', ''));
				expect(suggest(file.header, FIELDS, fields).slice(6)).toEqual(
					all.map((f) => `custom:${f.name}`)
				);
			}
		}
	);
	it('keep a leading apostrophe of a file that is not ours', () => {
		expect(toFile('a.csv', "Name;'+Pol\nx;y").header[1]).toBe("'+Pol");
	});
	it('are sent by id, empty cells are left out', () => {
		const file = toFile('a.csv', 'Name;Volt;Marke\nx;230;\ny;;');
		expect(toRows(file, suggest(file.header, FIELDS, custom))).toEqual([
			{
				line: 2,
				name: 'x',
				customFields: [{ fieldId: 'v', value: '230' }],
			},
			{ line: 3, name: 'y' },
		]);
	});
	it('decide how numbers are written, also below zero', () => {
		const file = toFile('a.csv', 'Name;Volt\nx;-2.5');
		const mapping = suggest(file.header, FIELDS, custom);
		expect(numberFormat(file, mapping, custom).format).toBe('point');
		const open = toFile('a.csv', 'Name\tVolt\nx\t-1.234');
		expect(numberFormat(open, mapping, custom)).toEqual({
			format: '',
			example: '1.234',
		});
		expect(hasNumbers(mapping, custom)).toBe(true);
		expect(hasNumbers(['custom:b'], custom)).toBe(false);
	});
});

it('writes problems as a file that can be corrected and read again', () => {
	const csv = problemCsv(
		['Name', 'Menge'],
		[
			{ cells: ['=x', '-3'], problem: 'Menge ist negativ: -3' },
			{ cells: ['only; name'], problem: 'Ort fehlt' },
		],
		'de'
	);
	expect(csv).toBe(
		'\uFEFFName;Menge;Problem\r\n\'=x;\'-3;Menge ist negativ: -3\r\n"only; name";;Ort fehlt\r\n'
	);
	const again = toFile('a.csv', csv.slice(1));
	expect(again.header).toEqual(['Name', 'Menge']);
	expect(again.lines[0]!.cells.slice(0, 2)).toEqual(['=x', '-3']);
});
