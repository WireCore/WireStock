import { expect, it } from 'vitest';
import { toCsv } from './csv';

it('writes semicolons and decimal commas in German, with a BOM and CRLF', () => {
	expect(
		toCsv(
			[
				['A', 'B'],
				['Milch; frisch', 1.5],
			],
			'de'
		)
	).toBe('\uFEFFA;B\r\n"Milch; frisch";1,5\r\n');
});

it('writes commas and decimal points in English', () => {
	expect(toCsv([['a, b', 1.5, null]], 'en')).toBe('\uFEFF"a, b",1.5,\r\n');
});

it('guards formula characters in texts, not in numbers', () => {
	expect(
		toCsv([['=1+1', '+1', '-1', '@x', '\tx', 'say "hi"', -3]], 'de')
	).toBe('\uFEFF\'=1+1;\'+1;\'-1;\'@x;\'\tx;"say ""hi""";-3\r\n');
});
