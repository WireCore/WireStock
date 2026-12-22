export function formatQuantity(
	quantity: number,
	unit: string,
	locale: string
): string {
	// Rounded first, so a tiny negative shows as "0", not "-0". No
	// `signDisplay: 'negative'`: Hermes (Android) rejects that option.
	const rounded = Math.round(quantity * 1000) / 1000;
	const text = new Intl.NumberFormat(locale, {
		maximumFractionDigits: 3,
	}).format(rounded === 0 ? 0 : rounded);
	// Typographic minus (U+2212) instead of the hyphen.
	return `${text.replace('-', '\u2212')} ${unit}`;
}

/// A typed quantity ("1,5" or "1.5", up to 3 decimals) as the dot string the
/// API wants, or null when it is not a valid non-negative amount.
export function parseQuantity(input: string): string | null {
	const text = input.trim();
	return /^\d{1,15}([.,]\d{1,3})?$/.test(text)
		? text.replace(',', '.')
		: null;
}
