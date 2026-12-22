import { describe, expect, it } from 'vitest';
import { formatQuantity, parseQuantity } from './quantity';

describe('formatQuantity', () => {
	it('formats whole numbers', () => {
		expect(formatQuantity(2, 'Stück', 'de-DE')).toBe('2 Stück');
	});
	it('uses the locale decimal separator', () => {
		expect(formatQuantity(1.5, 'kg', 'de-DE')).toBe('1,5 kg');
		expect(formatQuantity(1.5, 'kg', 'en-US')).toBe('1.5 kg');
	});
	it('uses the typographic minus for negatives', () => {
		expect(formatQuantity(-2, 'Stück', 'de-DE')).toBe('\u22122 Stück');
		expect(formatQuantity(-1.5, 'kg', 'en-US')).toBe('\u22121.5 kg');
	});
	it('shows no minus for zero after rounding', () => {
		expect(formatQuantity(-0.0001, 'kg', 'en-US')).toBe('0 kg');
		expect(formatQuantity(-0, 'kg', 'de-DE')).toBe('0 kg');
	});
	it('rounds to at most 3 decimals', () => {
		expect(formatQuantity(0.333333, 'l', 'de-DE')).toBe('0,333 l');
	});
});

it('parseQuantity accepts comma and dot and normalises to a dot', () => {
	expect(parseQuantity('1,5')).toBe('1.5');
	expect(parseQuantity(' 2.25 ')).toBe('2.25');
	expect(parseQuantity('3')).toBe('3');
	expect(parseQuantity('0')).toBe('0');
});

it('parseQuantity rejects anything else', () => {
	for (const bad of ['', 'a', '-1', '1.2345', '1,', '.5', '1e3', '1,2,3'])
		expect(parseQuantity(bad)).toBeNull();
});
