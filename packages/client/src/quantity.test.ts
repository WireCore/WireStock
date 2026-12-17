import { describe, expect, it } from 'vitest';
import { formatQuantity } from './quantity.js';

describe('formatQuantity', () => {
	it('formats whole numbers', () => {
		expect(formatQuantity(2, 'Stück', 'de-DE')).toBe('2 Stück');
	});
	it('uses the locale decimal separator', () => {
		expect(formatQuantity(1.5, 'kg', 'de-DE')).toBe('1,5 kg');
		expect(formatQuantity(1.5, 'kg', 'en-US')).toBe('1.5 kg');
	});
	it('rounds to at most 3 decimals', () => {
		expect(formatQuantity(0.333333, 'l', 'de-DE')).toBe('0,333 l');
	});
});
