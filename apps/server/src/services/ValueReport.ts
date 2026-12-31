import { mm } from '../lib/pdf.js';
import { newReport } from '../lib/pdfReport.js';
import {
	BOM,
	csvLine,
	euros,
	type ExportLocale,
	formats,
	locationPaths,
} from './ExportService.js';
import { stockValue, type ValueFilter } from './ValuationService.js';

const TEXTS = {
	de: {
		title: 'Lagerwert',
		space: 'Bereich',
		day: 'Stichtag',
		asOf: 'Stand',
		location: 'Ort',
		category: 'Kategorie',
		none: 'ohne Kategorie',
		total: 'Lagerwert netto',
		articles: 'Artikel',
		unpriced: 'Ohne Einkaufspreis',
		only: 'Nur Artikel ohne Einkaufspreis',
		article: 'Artikel',
		quantity: 'Bestand',
		unit: 'Einheit',
		average: 'Durchschnittspreis',
		value: 'Wert',
		netAverage: 'Durchschnittspreis netto in EUR',
		netValue: 'Wert netto in EUR',
		empty: 'Kein Bestand.',
		page: (n: number, all: number) => `Seite ${n} von ${all}`,
	},
	en: {
		title: 'Stock value',
		space: 'Space',
		day: 'Day',
		asOf: 'As of',
		location: 'Location',
		category: 'Category',
		none: 'no category',
		total: 'Net stock value',
		articles: 'Products',
		unpriced: 'Without purchase price',
		only: 'Only products without purchase price',
		article: 'Product',
		quantity: 'Stock',
		unit: 'Unit',
		average: 'Average price',
		value: 'Value',
		netAverage: 'Average net price in EUR',
		netValue: 'Net value in EUR',
		empty: 'No stock.',
		page: (n: number, all: number) => `Page ${n} of ${all}`,
	},
};

type Of = {
	space: { id: string; name: string; timezone: string };
	filter: ValueFilter;
	locale: ExportLocale;
};

/// One line for each article.
export async function valueCsv({ space, filter, locale }: Of) {
	// eslint-disable-next-line security/detect-object-injection -- closed union
	const t = TEXTS[locale];
	const { num } = formats(locale, space.timezone);
	const { lines } = await stockValue(space.id, filter);
	return [
		[t.article, t.category, t.quantity, t.unit, t.netAverage, t.netValue],
		...lines.map((l) => [
			l.name,
			l.category,
			num(l.quantity),
			l.baseUnit,
			num(l.average),
			num(l.value && l.value.toFixed(2)),
		]),
	].reduce((text, cells) => text + csvLine(cells, locale), BOM);
}

export async function valuePdf({ space, filter, locale }: Of) {
	// eslint-disable-next-line security/detect-object-injection -- closed union
	const t = TEXTS[locale];
	const value = await stockValue(space.id, filter);
	const path = await locationPaths([space.id]);
	const euro = euros(locale);
	const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 });
	const date = (day: Date, timeZone: string, timeStyle?: 'short') =>
		new Intl.DateTimeFormat(locale, {
			dateStyle: 'medium',
			timeStyle,
			timeZone,
		}).format(day);
	const nameOf = ({ category }: { category: string | null }) =>
		category ?? t.none;
	const report = newReport({
		title: `${t.title}: ${space.name}`,
		lang: locale,
		page: t.page,
	});
	report.text(t.title, { size: 18, bold: true });
	report.gap(3);
	const past = value.day < value.today;
	const facts: [string, string | null | undefined][] = [
		[t.space, space.name],
		past
			? [t.day, date(value.day, 'UTC')]
			: [t.asOf, date(new Date(), space.timezone, 'short')],
		[t.location, filter.locationId && path(filter.locationId)],
		[
			t.category,
			filter.category == null
				? null
				: nameOf({ category: filter.category || null }),
		],
		[t.total, euro(value.total, 2)],
		[t.articles, number.format(value.articles)],
		[t.unpriced, number.format(value.unpriced)],
	];
	report.facts(
		facts.flatMap(([label, text]) =>
			text ? [[label, text] as [string, string]] : []
		)
	);
	const cells = (...texts: string[]) => [
		texts.map((text) => ({ text, lines: 50 })),
	];
	report.gap(6);
	if (filter.unpriced) {
		report.text(t.only, { size: 9, bold: true });
		report.gap(2);
	}
	if (!value.lines.length) report.text(t.empty, { size: 9 });
	else {
		const row = report.table(
			[t.article, t.category, t.quantity, t.average, t.value],
			[
				{ width: mm(58) },
				{ width: mm(34) },
				{ width: mm(32), end: true },
				{ width: mm(30), end: true },
				{ width: mm(26), end: true },
			]
		);
		for (const l of value.lines)
			await row(
				cells(
					l.name,
					l.category ?? '',
					`${number.format(l.quantity.toNumber())} ${l.baseUnit}`,
					euro(l.average, 4),
					euro(l.value, 2)
				)
			);
	}
	if (value.byCategory.length) {
		report.gap(6);
		const row = report.table(
			[t.category, t.articles, t.value],
			[
				{ width: mm(110) },
				{ width: mm(30), end: true },
				{ width: mm(40), end: true },
			]
		);
		for (const c of value.byCategory)
			await row(
				cells(nameOf(c), number.format(c.articles), euro(c.value, 2))
			);
	}
	return report.end();
}
