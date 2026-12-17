export function formatQuantity(
	quantity: number,
	unit: string,
	locale: string
): string {
	return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(quantity)} ${unit}`;
}
