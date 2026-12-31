import type { Project } from '../generated/prisma/client.js';
import { mm } from '../lib/pdf.js';
import { newReport } from '../lib/pdfReport.js';
import {
	BOM,
	csvLine,
	ELSEWHERE,
	euros,
	type ExportLocale,
	formats,
	materialRow,
	PRICE_HEADERS,
	PROJECT_STATUS,
} from './ExportService.js';
import { devicesOut, materialOf, materialValues } from './ProjectService.js';

const TEXTS = {
	de: {
		title: 'Materialliste',
		project: 'Projekt',
		number: 'Nummer',
		customer: 'Kunde',
		status: 'Status',
		note: 'Notiz',
		asOf: 'Stand',
		material: 'Material',
		quantity: 'Menge',
		unit: 'Einheit',
		last: 'Zuletzt entnommen',
		by: 'Person',
		average: 'Ø-Preis',
		value: 'Wert',
		total: 'Materialwert netto',
		incomplete:
			'ohne Material, für das bei der Entnahme kein Preis bekannt war',
		noValue: '– (bei der Entnahme war kein Preis bekannt)',
		none: 'Kein Material auf dem Projekt.',
		devices: 'Ausgegebene Geräte',
		device: 'Gerät',
		serial: 'Seriennummer',
		since: 'Seit',
		more: 'Es sind weitere Geräte ausgegeben.',
		page: (n: number, all: number) => `Seite ${n} von ${all}`,
	},
	en: {
		title: 'Material list',
		project: 'Project',
		number: 'Number',
		customer: 'Customer',
		status: 'Status',
		note: 'Note',
		asOf: 'As of',
		material: 'Material',
		quantity: 'Quantity',
		unit: 'Unit',
		last: 'Last withdrawn',
		by: 'Person',
		average: 'Avg. price',
		value: 'Value',
		total: 'Net material value',
		incomplete:
			'without material that had no known price when it was withdrawn',
		noValue: '– (no price was known at the withdrawal)',
		none: 'No material on the project.',
		devices: 'Devices handed out',
		device: 'Device',
		serial: 'Serial number',
		since: 'Since',
		more: 'More devices are handed out.',
		page: (n: number, all: number) => `Page ${n} of ${all}`,
	},
};

/// Notes have up to 1,000 characters; a page has room for 60 lines.
const LINES = 50;

/// `values`: with average prices and values (`showsValues`).
type Options = { locale: ExportLocale; timezone: string; values: boolean };

/// One line for each product.
export async function materialCsv(
	id: string,
	spaceIds: string[],
	{ locale, timezone, values }: Options
) {
	// eslint-disable-next-line security/detect-object-injection -- closed union
	const t = TEXTS[locale];
	let text =
		BOM +
		csvLine(
			[
				t.material,
				t.quantity,
				t.unit,
				t.last,
				t.by,
				// eslint-disable-next-line security/detect-object-injection -- closed union
				...(values ? PRICE_HEADERS[locale].projects! : []),
			],
			locale
		);
	const f = formats(locale, timezone);
	const [list] = await materialOf([id], spaceIds);
	for (const m of list!.material)
		text += csvLine(materialRow(m, f, values), locale);
	return list!.elsewhere
		? // eslint-disable-next-line security/detect-object-injection -- closed union
			text + csvLine([ELSEWHERE[locale]], locale)
		: text;
}

export async function materialPdf(
	project: Project,
	spaceIds: string[],
	{ locale, timezone, values }: Options
) {
	// eslint-disable-next-line security/detect-object-injection -- closed union
	const t = TEXTS[locale];
	const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 });
	const euro = euros(locale);
	const time = new Intl.DateTimeFormat(locale, {
		dateStyle: 'medium',
		timeStyle: 'short',
		timeZone: timezone,
	});
	const report = newReport({
		title: `${t.title}: ${project.name}`,
		lang: locale,
		page: t.page,
	});
	report.text(t.title, { size: 18, bold: true });
	report.gap(3);
	const facts: [string, string | null][] = [
		[t.project, project.name],
		[t.number, project.number],
		[t.customer, project.customer],
		// eslint-disable-next-line security/detect-object-injection -- closed union
		[t.status, PROJECT_STATUS[locale][project.status]],
		[t.note, project.note],
		[t.asOf, time.format(new Date())],
	];
	if (values) {
		const [worth] = await materialValues([project.id], spaceIds);
		facts.push([
			t.total,
			worth!.value === null
				? t.noValue
				: [euro(worth!.value, 2), worth!.incomplete && t.incomplete]
						.filter(Boolean)
						.join(', '),
		]);
	}
	report.facts(
		facts.flatMap(([label, text]) =>
			text ? [[label, text] as [string, string]] : []
		),
		LINES
	);

	const cells = (...texts: string[]) => [
		texts.map((text) => ({ text, lines: LINES })),
	];
	const columns = [
		{ width: mm(74) },
		{ width: mm(34), end: true },
		{ width: mm(36) },
		{ width: mm(36) },
	];
	report.gap(6);
	const row = values
		? report.table(
				[t.material, t.quantity, t.average, t.value, t.last, t.by],
				[
					{ width: mm(52) },
					{ width: mm(28), end: true },
					{ width: mm(22), end: true },
					{ width: mm(24), end: true },
					{ width: mm(28) },
					{ width: mm(26) },
				]
			)
		: report.table([t.material, t.quantity, t.last, t.by], columns);
	const [list] = await materialOf([project.id], spaceIds);
	for (const {
		name,
		baseUnit,
		quantity,
		average,
		value,
		lastWithdrawal: last,
	} of list!.material)
		await row(
			cells(
				name,
				`${number.format(quantity.toNumber())} ${baseUnit}`,
				...(values ? [euro(average, 4), euro(value, 2)] : []),
				time.format(last.at),
				last.name
			)
		);
	if (!list!.material.length) report.text(t.none, { size: 9 });
	if (list!.elsewhere) {
		report.gap(2);
		// eslint-disable-next-line security/detect-object-injection -- closed union
		report.text(ELSEWHERE[locale], { size: 9, bold: true });
	}

	const devices = await devicesOut(project.id, spaceIds, 200);
	if (devices.assignments.length) {
		report.gap(6);
		const device = report.table(
			[t.device, t.serial, t.since, t.by],
			columns.map(({ width }) => ({ width })),
			t.devices
		);
		for (const a of devices.assignments)
			await device(
				cells(
					a.lot.product.name,
					a.lot.code,
					time.format(a.issuedAt),
					a.personName
				)
			);
	}
	if (devices.hasMore || devices.elsewhere) {
		report.gap(2);
		report.text(t.more, { size: 9, bold: true });
	}
	return report.end();
}
