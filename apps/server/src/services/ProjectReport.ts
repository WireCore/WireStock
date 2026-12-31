import type { Project } from '../generated/prisma/client.js';
import { mm } from '../lib/pdf.js';
import { newReport } from '../lib/pdfReport.js';
import {
	BOM,
	csvLine,
	ELSEWHERE,
	type ExportLocale,
	formats,
	materialRows,
	PROJECT_STATUS,
} from './ExportService.js';
import { devicesOut, materialPages, moreElsewhere } from './ProjectService.js';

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

type Options = { locale: ExportLocale; timezone: string };

/// One line for each product.
export async function materialCsv(
	id: string,
	spaceIds: string[],
	{ locale, timezone }: Options
) {
	// eslint-disable-next-line security/detect-object-injection -- closed union
	const t = TEXTS[locale];
	let text =
		BOM + csvLine([t.material, t.quantity, t.unit, t.last, t.by], locale);
	for await (const row of materialRows(
		id,
		spaceIds,
		formats(locale, timezone)
	))
		text += csvLine(row, locale);
	return (await moreElsewhere(id, spaceIds))
		? // eslint-disable-next-line security/detect-object-injection -- closed union
			text + csvLine([ELSEWHERE[locale]], locale)
		: text;
}

export async function materialPdf(
	project: Project,
	spaceIds: string[],
	{ locale, timezone }: Options
) {
	// eslint-disable-next-line security/detect-object-injection -- closed union
	const t = TEXTS[locale];
	const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 });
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
	const row = report.table([t.material, t.quantity, t.last, t.by], columns);
	let empty = true;
	for await (const page of materialPages(project.id, spaceIds)) {
		for (const { product, quantity, lastWithdrawal: last } of page) {
			empty = false;
			await row(
				cells(
					product.name,
					`${number.format(quantity.toNumber())} ${product.baseUnit}`,
					time.format(last.at),
					last.name
				)
			);
		}
	}
	const elsewhere = await moreElsewhere(project.id, spaceIds);
	if (empty) report.text(t.none, { size: 9 });
	if (elsewhere) {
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
