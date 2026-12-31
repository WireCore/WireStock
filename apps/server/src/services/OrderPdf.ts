import { mm } from '../lib/pdf.js';
import { type Cell, newReport } from '../lib/pdfReport.js';
import { type ExportLocale, locationPaths } from './ExportService.js';
import type { OrderView } from './OrderService.js';

const TEXTS = {
	de: {
		title: 'Bestellung',
		draft: 'Entwurf, noch nicht bestellt',
		cancelled: 'Storniert',
		number: 'Nummer',
		date: 'Bestellt am',
		from: 'Besteller',
		supplier: 'Lieferant',
		customerNumber: 'Kundennummer',
		deliveryOn: 'Liefertermin',
		location: 'Lieferort',
		note: 'Notiz',
		position: 'Pos.',
		product: 'Artikel',
		orderNumber: 'Bestellnummer',
		quantity: 'Menge',
		price: 'Preis netto',
		sum: 'Summe netto',
		total: 'Gesamt netto',
		unpriced: (n: number) =>
			n === 1 ? '1 Position ohne Preis' : `${n} Positionen ohne Preis`,
		page: (n: number, all: number) => `Seite ${n} von ${all}`,
	},
	en: {
		title: 'Purchase order',
		draft: 'Draft, not ordered yet',
		cancelled: 'Cancelled',
		number: 'Number',
		date: 'Ordered on',
		from: 'Ordered by',
		supplier: 'Supplier',
		customerNumber: 'Customer number',
		deliveryOn: 'Delivery date',
		location: 'Deliver to',
		note: 'Note',
		position: 'No.',
		product: 'Product',
		orderNumber: 'Order number',
		quantity: 'Quantity',
		price: 'Net price',
		sum: 'Net sum',
		total: 'Net total',
		unpriced: (n: number) =>
			n === 1 ? '1 item without a price' : `${n} items without a price`,
		page: (n: number, all: number) => `Page ${n} of ${all}`,
	},
};

/// Notes have up to 1,000 characters; names and order numbers 255, in narrow
/// columns.
const LINES = 30;

/// What goes to the supplier. `prices` is `canSeePrices`: without it the file has
/// no column for them.
export async function orderPdf(
	order: OrderView,
	sender: string,
	{
		locale,
		timezone,
		prices,
	}: { locale: ExportLocale; timezone: string; prices: boolean }
): Promise<Buffer> {
	// eslint-disable-next-line security/detect-object-injection -- closed union
	const t = TEXTS[locale];
	const path = await locationPaths([order.spaceId]);
	const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 });
	const euro = (value: string | null, digits: number) =>
		value === null
			? '–'
			: new Intl.NumberFormat(locale, {
					style: 'currency',
					currency: 'EUR',
					minimumFractionDigits: 2,
					maximumFractionDigits: digits,
				}).format(value as `${number}`);
	const date = (day: Date, timeZone: string) =>
		new Intl.DateTimeFormat(locale, {
			dateStyle: 'medium',
			timeZone,
		}).format(day);
	const amount = (q: { toString(): string }, unit: string) =>
		`${number.format(q.toString() as `${number}`)} ${unit}`;
	const { supplier } = order;

	const report = newReport({
		title: `${t.title} ${order.number ?? ''}`.trim(),
		lang: locale,
		page: t.page,
	});
	report.text(t.title, { size: 18, bold: true });
	if (order.status === 'draft' || order.status === 'cancelled') {
		report.gap(1);
		report.text(t[order.status], { size: 12, bold: true });
	}
	report.gap(3);
	const facts: [string, string | null][] = [
		[t.number, order.number],
		[t.date, order.orderedAt && date(order.orderedAt, timezone)],
		[t.from, sender],
		[t.supplier, supplier.name],
		[t.customerNumber, supplier.customerNumber],
		[t.deliveryOn, order.deliveryOn && date(order.deliveryOn, 'UTC')],
		[t.location, path(order.locationId)],
		[t.note, order.note],
	];
	report.facts(
		facts.flatMap(([label, text]) =>
			text ? [[label, text] as [string, string]] : []
		),
		LINES
	);

	report.gap(6);
	const row = report.table(
		[
			t.position,
			t.product,
			t.orderNumber,
			t.quantity,
			...(prices ? [t.price, t.sum] : []),
		],
		[
			{ width: mm(10) },
			{ width: mm(prices ? 52 : 82) },
			{ width: mm(prices ? 30 : 44) },
			{ width: mm(prices ? 34 : 44), end: true },
			...(prices
				? [
						{ width: mm(28), end: true },
						{ width: mm(26), end: true },
					]
				: []),
		]
	);
	for (const [i, l] of order.lines.entries())
		await row([
			[
				String(i + 1),
				l.name,
				l.orderNumber ?? '',
				l.unitQuantity
					? `${amount(l.unitQuantity, l.unitName!)} (${amount(l.quantity, l.baseUnit)})`
					: amount(l.quantity, l.baseUnit),
				...(prices
					? [
							l.price
								? `${euro(l.price.toString(), 4)} / ${l.baseUnit}`
								: '–',
							euro(l.sum, 2),
						]
					: []),
			].map((text) => ({ text, lines: LINES })),
		]);
	if (prices && order.total !== null) {
		const bold = (text: string, span: number): Cell => ({
			text,
			style: { size: 9, bold: true },
			span,
		});
		await row([
			[
				bold('', 1),
				bold(
					order.unpricedLines
						? `${t.total} (${t.unpriced(order.unpricedLines)})`
						: t.total,
					2
				),
				bold(euro(order.total, 2), 3),
			],
		]);
	}
	return report.end();
}
