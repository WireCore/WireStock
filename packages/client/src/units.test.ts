import { expect, it } from 'vitest';
import { formatUnits, inUnit, toBaseQuantity, unitContent } from './units';

const pack = { id: 'p', name: 'Packung', factor: '12' };
const box = { id: 'k', name: 'Karton', factor: '120' };

it('converts to base units, rounded half up to 3 decimals', () => {
	expect(toBaseQuantity(2, '120')).toBe(240);
	expect(toBaseQuantity('1.5', '0.333')).toBe(0.5); // 0.4995
	expect(toBaseQuantity('0.001', '0.5')).toBe(0.001); // 0.0005
	expect(toBaseQuantity('0.001', '0.499')).toBe(0);
	expect(toBaseQuantity('1.005', '100')).toBe(100.5);
});

it('gives a base amount in a unit only when it fits exactly', () => {
	expect(inUnit('240', '120')).toBe(2);
	expect(inUnit(30, 12)).toBe(2.5);
	expect(inUnit(10, 12)).toBeNull();
});

it('inflects only names ending in -ung', () => {
	expect(formatUnits(1, 'Packung', 'de')).toBe('1 Packung');
	expect(formatUnits(2, 'Packung', 'de')).toBe('2 Packungen');
	expect(formatUnits(2, 'Karton', 'de')).toBe('2 Karton');
	expect(formatUnits(-1, 'Packung', 'de')).toBe('\u22121 Packung');
});

it('names the content in the largest unit that divides it evenly', () => {
	const units = [pack, box, { id: 'x', name: 'Beutel', factor: '7' }];
	expect(unitContent(box, units, 'Stück', 'de')).toBe(
		'10 Packungen, 120 Stück'
	);
	expect(unitContent(pack, units, 'Stück', 'de')).toBe('12 Stück');
	expect(unitContent(units[2]!, units, 'Stück', 'de')).toBe('7 Stück');
	expect(
		unitContent({ id: 'g', name: 'Glas', factor: '0.25' }, units, 'l', 'de')
	).toBe('0,25 l');
	expect(unitContent({ ...box, factor: '100' }, [pack], 'Stück', 'de')).toBe(
		'100 Stück'
	);
});
