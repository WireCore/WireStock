import { formatQuantity } from './quantity';

/// A further unit of a product: one of it is `factor` base units.
export type Unit = { id: string; name: string; factor: string };

// Thousandths as whole numbers, so halves are exact.
const milli = (n: number | string) => Math.round(Number(n) * 1000);

/// `quantity` of a unit in base units, rounded half up to 3 decimals like the
/// server does.
export const toBaseQuantity = (
	quantity: number | string,
	factor: number | string
): number => Math.round((milli(quantity) * milli(factor)) / 1000) / 1000;

/// A base amount in a unit, or null when 3 decimals do not hit it exactly.
export function inUnit(
	base: number | string,
	factor: number | string
): number | null {
	const quantity = Math.round((Number(base) / Number(factor)) * 1000) / 1000;
	return toBaseQuantity(quantity, factor) === milli(base) / 1000
		? quantity
		: null;
}

/// "2 Karton", "10 Packungen": unit names are free text, so only the German
/// ending -ung, whose plural is always -ungen, is inflected.
export const formatUnits = (
	quantity: number,
	name: string,
	locale: string
): string =>
	formatQuantity(
		quantity,
		Math.abs(quantity) !== 1 && /ung$/.test(name) ? `${name}en` : name,
		locale
	);

/// What one of the unit holds: "10 Packungen, 120 Stück" when it divides
/// evenly by a smaller unit (the largest one), else only the base units.
export function unitContent(
	unit: Unit,
	units: readonly Unit[],
	baseUnit: string,
	locale: string
): string {
	const factor = milli(unit.factor);
	const base = formatQuantity(Number(unit.factor), baseUnit, locale);
	const inner = units
		.filter((u) => {
			const f = milli(u.factor);
			return f > 1000 && f < factor && factor % f === 0;
		})
		.sort((a, b) => milli(b.factor) - milli(a.factor))[0];
	return inner
		? `${formatUnits(factor / milli(inner.factor), inner.name, locale)}, ${base}`
		: base;
}
