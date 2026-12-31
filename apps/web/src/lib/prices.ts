import { i18n } from '../i18n';

/// A typed price ("2,40" or "2.40", up to 4 decimals) as the string the API
/// wants, or null when it is none.
export function parsePrice(input: string): string | null {
	const text = input.trim();
	return /^\d{1,14}$|^\d{1,14}[.,]\d{1,4}$/.test(text)
		? text.replace(',', '.')
		: null;
}

/// "2,40 € / Stück", more than two decimals only where there are any.
export const priceText = (price: string, unit: string) =>
	`${new Intl.NumberFormat(i18n.global.locale.value, {
		style: 'currency',
		currency: 'EUR',
		maximumFractionDigits: 4,
	}).format(Number(price))} / ${unit}`;

/// For the field: "2,40" as it would be typed, without grouping.
export const typedPrice = (price?: string | null) =>
	price == null
		? ''
		: new Intl.NumberFormat(i18n.global.locale.value, {
				useGrouping: false,
				minimumFractionDigits: 2,
				maximumFractionDigits: 4,
			}).format(Number(price));
