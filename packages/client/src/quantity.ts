export function formatQuantity(
	quantity: number,
	unit: string,
	locale: string
): string {
	const text = new Intl.NumberFormat(locale, {
		maximumFractionDigits: 3,
		signDisplay: 'negative', // no "-0" for tiny negatives
	}).format(quantity);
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
