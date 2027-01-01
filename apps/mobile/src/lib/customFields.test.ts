import { describe, expect, it, vi } from 'vitest';
import {
	appliesTo,
	customText,
	fieldHint,
	fieldOptions,
	numberError,
	readCustom,
	shownFields,
	textEdit,
} from './customFields';
import { t, type Locale } from '../i18n';
import type { CustomField } from './copy';

vi.mock('react-native', () => ({ AppState: {} }));

const field = (
	id: string,
	type: CustomField['type'],
	more: Partial<CustomField> = {}
): CustomField => ({
	id,
	name: id,
	type,
	choices: [],
	categories: [],
	required: false,
	position: 1,
	...more,
});
const colour = field('colour', 'choice', {
	choices: [
		{ id: 'c1', name: 'Rot', removed: false },
		{ id: 'c2', name: 'Blau', removed: true },
		{ id: 'c3', name: 'Grün', removed: true },
	],
});

it('a field follows the category, whatever the case', () => {
	const kabel = field('f', 'text', { categories: ['Kabel'] });
	expect(appliesTo(kabel, ' kabel ')).toBe(true);
	expect(appliesTo(kabel, 'Dosen')).toBe(false);
	expect(appliesTo(kabel, '')).toBe(false);
	expect(appliesTo(field('f', 'text'), '')).toBe(true);
});

it('shows values in words, a removed choice and an unknown one too', () => {
	expect(customText(field('f', 'number'), '1234.5', 'de')).toBe('1.234,5');
	expect(customText(field('f', 'date'), '2031-05-01', 'de')).toBe(
		'01.05.2031'
	);
	expect(customText(field('f', 'boolean'), 'false', 'de')).toBe('Nein');
	expect(customText(colour, 'c2', 'de')).toBe('Blau (entfernt)');
	expect(customText(colour, 'x', 'de')).toBe('x');
});

it('the product page shows what applies, and what is missing', () => {
	const fields = [
		field('a', 'text'),
		field('b', 'text', { categories: ['Dosen'] }),
		field('c', 'text', { required: true }),
		field('d', 'text'),
	];
	expect(
		shownFields(fields, {
			category: 'Kabel',
			customFields: [
				{ fieldId: 'a', value: '1' },
				{ fieldId: 'b', value: '2' },
				// Of a deleted field.
				{ fieldId: 'x', value: '3' },
			],
		}).map((s) => [s.field.id, s.value])
	).toEqual([
		['a', '1'],
		['c', null],
	]);
});

it('a removed choice stays where it is, and nobody else gets it', () => {
	expect(fieldOptions(colour, null).map((o) => o.value)).toEqual(['', 'c1']);
	expect(fieldOptions(colour, 'c2')).toEqual([
		{ value: '', label: 'Keine Angabe' },
		{ value: 'c1', label: 'Rot' },
		{ value: 'c2', label: 'Blau (entfernt)' },
	]);
	expect(
		fieldOptions(field('f', 'boolean'), null).map((o) => o.label)
	).toEqual(['Keine Angabe', 'Ja', 'Nein']);
});

describe('reading the form', () => {
	const saved = [
		{ fieldId: 'note', value: 'alt' },
		{ fieldId: 'hidden', value: 'bleibt' },
		{ fieldId: 'unknown', value: '?' },
	];
	const fields = [
		field('note', 'text', { required: true }),
		field('size', 'number'),
		field('hidden', 'text', { categories: ['Dosen'] }),
		colour,
	];
	const read = (
		form: Record<string, string | null>,
		category = 'Kabel',
		locale: Locale = 'de'
	) =>
		readCustom(
			fields,
			category,
			saved,
			new Map(Object.entries(form)),
			locale
		);

	it('only what was changed, as the server stores it', () => {
		expect(read({})).toEqual({ values: {}, invalid: [] });
		expect(
			read({ note: '  neu\u0308 ', size: '2.5', colour: 'c1' })
		).toEqual({
			values: {
				'custom:note': 'neü',
				'custom:size': '2.5',
				'custom:colour': 'c1',
			},
			invalid: [],
		});
		// Required and empty: shown, but it stops nobody.
		expect(read({ note: ' ' })).toEqual({
			values: { 'custom:note': null },
			invalid: [],
		});
		expect(read({ note: 'alt ' }).values).toEqual({});
	});

	it('what the category hides is not touched', () => {
		expect(read({ hidden: 'weg' }).values).toEqual({});
		expect(read({ hidden: 'neu' }, 'dosen').values).toEqual({
			'custom:hidden': 'neu',
		});
	});

	it('refuses a number the server would refuse, where it is shown', () => {
		for (const size of ['1e3', '1234567890123', '1.2345'])
			expect(read({ size })).toEqual({ values: {}, invalid: ['size'] });
		expect(read({ size: '-123456789012,125' }).invalid).toEqual([]);
		expect(read({ size: '12 mm' }).invalid).toEqual(['size']);
	});

	it('a number is typed with comma or point, and below zero', () => {
		const size = (text: string) =>
			read({ size: text }).values['custom:size'];
		expect(size('-18,50')).toBe('-18.5');
		expect(size('\u22124')).toBe('-4');
		expect(size('007')).toBe('7');
		expect(size('-0')).toBe('0');
		const saved = [{ fieldId: 'size', value: '2.5' }];
		expect(
			readCustom(fields, '', saved, new Map([['size', '2,50']]), 'de')
				.values
		).toEqual({});
	});

	const sizeIn = (locale: Locale, size: string) => {
		const { values, invalid } = read({ size }, '', locale);
		return invalid.length ? null : values['custom:size'];
	};

	it('a number typed as it is shown is the same number', () => {
		for (const value of [
			'0',
			'7',
			'-7',
			'2.5',
			'0.125',
			'-0.125',
			'1.234',
			'999',
			'1000',
			'-1250',
			'12500',
			'12500.5',
			'-1234567.125',
			'123456789012',
			'-123456789012.125',
		])
			for (const locale of ['de', 'en'] as const) {
				const shown = customText(
					field('size', 'number'),
					value,
					locale
				);
				expect([locale, shown, sizeIn(locale, shown)]).toEqual([
					locale,
					shown,
					value,
				]);
				// Below zero also with the minus of typography.
				expect(sizeIn(locale, shown.replace('-', '\u2212'))).toBe(
					value
				);
			}
	});

	it('what may separate thousands never becomes a decimal point', () => {
		expect(sizeIn('de', '12.500')).toBe('12500');
		expect(sizeIn('en', '12,500')).toBe('12500');
		expect(sizeIn('de', '12,500')).toBe('12.5');
		expect(sizeIn('en', '12.500')).toBe('12.5');
		// The other sign where it can only be the decimal one.
		expect(sizeIn('de', '-12.50')).toBe('-12.5');
		expect(sizeIn('en', '12,5')).toBe('12.5');
		expect(sizeIn('de', '0.125')).toBe('0.125');
		// Neither one nor the other: asked for, not guessed.
		for (const [locale, text] of [
			['de', '1234.500'],
			['de', '1,234.5'],
			['de', '012.500'],
			['en', '1234,500'],
			['en', '1.234,5'],
		] as const) {
			expect([text, sizeIn(locale, text)]).toEqual([text, null]);
			expect(numberError(text, locale)).toBe(
				t('fields.numberUnclear', {
					example: locale === 'de' ? '1.234,5' : '1,234.5',
				})
			);
		}
		for (const text of ['1.23.4', '12.5000', '1,2,3', '12 mm', '1,']) {
			expect([text, sizeIn('de', text)]).toEqual([text, null]);
			expect(numberError(text, 'de')).toBe(t('fields.numberInvalid'));
		}
	});
});

it('says that a field is required, with a value too', () => {
	const must = field('f', 'text', { required: true });
	expect(fieldHint(must, 'x')).toBe('Pflichtfeld');
	expect(fieldHint(must, ' ')).toBe('Pflichtfeld, noch ohne Wert');
	expect(fieldHint(must, null)).toBe('Pflichtfeld, noch ohne Wert');
	expect(fieldHint(field('f', 'text'), null)).toBeUndefined();
});

it('a text gets no line breaks, as on the web, and keeps those it has', () => {
	expect(textEdit('eins\r\nzwei\n\n drei', null)).toBe('eins zwei drei');
	expect(textEdit('eins\n', 'eins')).toBe('eins ');
	expect(textEdit('a\nb\nc', 'a\nb')).toBe('a\nb\nc');
});
