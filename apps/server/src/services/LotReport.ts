import prisma from '../database.js';
import type { Prisma } from '../generated/prisma/client.js';
import { mm } from '../lib/pdf.js';
import { newReport } from '../lib/pdfReport.js';
import {
	BOM,
	csvLine,
	type ExportLocale,
	formats,
	locationPaths,
	TYPES,
} from './ExportService.js';
import { personByMovement } from './AssignmentService.js';
import { kindOf } from './HistoryService.js';
import type { LotTrace } from './LotService.js';
import { projectText } from './projectName.js';

const TEXTS = {
	de: {
		title: 'Rückverfolgung',
		lot: { batch: 'Charge', serial: 'Seriennummer' },
		time: 'Zeit',
		type: 'Typ',
		product: 'Artikel',
		until: 'Mindestens haltbar bis',
		supplier: 'Lieferant',
		order: 'Bestellung',
		deliveredBy: 'Geliefert von',
		deliveryNote: 'Lieferschein',
		quantity: 'Menge',
		unit: 'Einheit',
		space: 'Bereich',
		spaces: 'Bereiche',
		from: 'Von',
		to: 'Nach',
		person: 'Person',
		project: 'Projekt',
		note: 'Notiz',
		received: 'Eingegangen',
		corrected: 'Korrekturen',
		used: 'Verbraucht',
		handedOut: 'Ausgegeben',
		inStock: 'Noch vorhanden',
		asOf: 'Stand',
		way: 'Weg',
		details: 'Ort, Person und Notiz',
		now: 'Jetziger Ort',
		place: 'Ort',
		uses: 'Wohin sie ging',
		use: 'Verwendung',
		noNote: 'ohne Angabe',
		nowhere: 'Nichts mehr auf Lager.',
		elsewhere:
			'Es gibt weitere Bereiche mit dieser Nummer, die hier nicht enthalten sind.',
		page: (n: number, all: number) => `Seite ${n} von ${all}`,
	},
	en: {
		title: 'Tracing',
		lot: { batch: 'Batch', serial: 'Serial number' },
		time: 'Time',
		type: 'Type',
		product: 'Product',
		until: 'Best before',
		supplier: 'Supplier',
		order: 'Order',
		deliveredBy: 'Delivered by',
		deliveryNote: 'Delivery note',
		quantity: 'Quantity',
		unit: 'Unit',
		space: 'Space',
		spaces: 'Spaces',
		from: 'From',
		to: 'To',
		person: 'Person',
		project: 'Project',
		note: 'Note',
		received: 'Received',
		corrected: 'Corrections',
		used: 'Used',
		handedOut: 'Handed out',
		inStock: 'Still there',
		asOf: 'As of',
		way: 'History',
		details: 'Location, person and note',
		now: 'Where it is now',
		place: 'Location',
		uses: 'Where it went',
		use: 'Use',
		noNote: 'not specified',
		nowhere: 'Nothing left in stock.',
		elsewhere:
			'There are other spaces with this number that are not included here.',
		page: (n: number, all: number) => `Page ${n} of ${all}`,
	},
};

/// Notes have up to 1,000 characters; a page has room for 60 lines.
const LINES = 50;

type Options = { locale: ExportLocale; timezone: string };

/// What both files say about a booking.
async function facts(trace: LotTrace) {
	const path = await locationPaths(trace.spaces.map((s) => s.id));
	const people = new Map(
		(
			await prisma.user.findMany({
				where: {
					id: {
						in: [
							...new Set(
								trace.steps.map((s) => s.movement.userId)
							),
						],
					},
				},
				select: { id: true, name: true },
			})
		).map((u) => [u.id, u.name])
	);
	const spaces = new Map(trace.spaces.map((s) => [s.id, s.name]));
	const holder = await personByMovement(trace.steps.map((s) => s.movement));
	return {
		/// Where from and where to; a device goes to a person and comes back.
		way: (m: LotTrace['steps'][number]['movement']) => [
			m.type === 'return' ? holder(m.id) : path(m.fromLocationId),
			m.type === 'issue' ? holder(m.id) : path(m.toLocationId),
		],
		path,
		person: (id: string) => people.get(id) ?? '',
		space: (id: string) => spaces.get(id) ?? '',
	};
}

/// One line per booking.
export async function traceCsv(
	trace: LotTrace,
	{ locale, timezone }: Options
): Promise<string> {
	// eslint-disable-next-line security/detect-object-injection -- closed union
	const t = TEXTS[locale];
	const { lot, product } = trace;
	const f = formats(locale, timezone);
	const { way, person, space } = await facts(trace);
	const ordered = trace.steps.some((s) => s.movement.receipt);
	const projects = trace.steps.some((s) => s.movement.project);
	return [
		[
			t.time,
			t.type,
			t.product,
			t.lot[lot.kind],
			t.until,
			t.quantity,
			t.unit,
			t.space,
			t.from,
			t.to,
			t.person,
			t.note,
			...(lot.supplier ? [t.supplier] : []),
			...(ordered ? [t.order, t.deliveredBy, t.deliveryNote] : []),
			...(projects ? [t.project] : []),
		],
		...trace.steps.map(({ movement: m, quantity }) => [
			f.time(m.occurredAt),
			// eslint-disable-next-line security/detect-object-injection -- closed union
			TYPES[locale][kindOf(m)],
			product.name,
			lot.code,
			f.date(lot.expiresOn),
			f.num(quantity),
			product.baseUnit,
			space(m.spaceId),
			...way(m),
			person(m.userId),
			m.note,
			...(lot.supplier ? [lot.supplier.name] : []),
			...(ordered
				? [
						m.receipt?.order.number,
						m.receipt?.order.supplierName,
						m.receipt?.deliveryNote,
					]
				: []),
			...(projects ? [m.project && projectText(m.project)] : []),
		]),
		...(trace.elsewhere ? [[t.elsewhere]] : []),
	].reduce((text, cells) => text + csvLine(cells, locale), BOM);
}

export async function tracePdf(
	trace: LotTrace,
	{ locale, timezone }: Options
): Promise<Buffer> {
	// eslint-disable-next-line security/detect-object-injection -- closed union
	const t = TEXTS[locale];
	const { lot, product } = trace;
	const { path, way, person, space } = await facts(trace);
	const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 });
	const amount = (q: Prisma.Decimal, sign = false) =>
		`${sign && q.gt(0) ? '+' : ''}${number.format(q.toNumber()).replace('-', '\u2212')} ${product.baseUnit}`;
	const time = new Intl.DateTimeFormat(locale, {
		dateStyle: 'medium',
		timeStyle: 'short',
		timeZone: timezone,
	});
	const name = `${t.lot[lot.kind]} ${lot.code}`;
	const several = trace.spaces.length > 1;
	const placeOf = (spaceId: string, ...places: string[]) => {
		const text = places.filter(Boolean).join(' → ');
		return several ? `${space(spaceId)}: ${text}` : text;
	};

	const report = newReport({
		title: `${t.title}: ${product.name}, ${name}`,
		lang: locale,
		page: t.page,
	});
	report.text(t.title, { size: 18, bold: true });
	report.gap(3);
	report.facts(
		[
			[t.product, product.name],
			[t.lot[lot.kind], lot.code],
			...(lot.expiresOn
				? [
						[
							t.until,
							new Intl.DateTimeFormat(locale, {
								dateStyle: 'medium',
								timeZone: 'UTC',
							}).format(lot.expiresOn),
						] as [string, string],
					]
				: []),
			...(lot.supplier
				? [[t.supplier, lot.supplier.name] as [string, string]]
				: []),
			[
				several ? t.spaces : t.space,
				trace.spaces.map((s) => s.name).join(', '),
			],
			[t.received, amount(trace.received)],
			...(trace.corrected.isZero()
				? []
				: [
						[t.corrected, amount(trace.corrected, true)] as [
							string,
							string,
						],
					]),
			[t.used, amount(trace.used)],
			[t.inStock, amount(trace.inStock)],
			...(trace.handedOut.isZero()
				? []
				: [[t.handedOut, amount(trace.handedOut)] as [string, string]]),
			[t.asOf, time.format(new Date())],
		],
		LINES
	);
	if (trace.elsewhere) {
		report.gap(2);
		report.text(t.elsewhere, { size: 9, bold: true });
	}

	report.gap(6);
	const step = report.table(
		[t.time, t.type, t.quantity, t.details],
		[
			{ width: mm(38) },
			{ width: mm(34) },
			{ width: mm(28), end: true },
			{ width: mm(80) },
		],
		t.way
	);
	for (const { movement: m, quantity } of trace.steps)
		await step([
			[
				time.format(m.occurredAt),
				// eslint-disable-next-line security/detect-object-injection -- closed union
				TYPES[locale][kindOf(m)],
				// Also a pack emptied from below zero: a correction.
				amount(
					quantity,
					['adjust', 'consume', 'empty'].includes(m.type)
				),
				[
					placeOf(m.spaceId, ...way(m)),
					person(m.userId),
					...(m.receipt
						? [
								m.receipt.order.supplierName,
								`${t.order} ${m.receipt.order.number}`,
								m.receipt.deliveryNote &&
									`${t.deliveryNote} ${m.receipt.deliveryNote}`,
							]
						: []),
					m.project && `${t.project} ${projectText(m.project)}`,
					m.note,
				]
					.filter(Boolean)
					.join(', '),
			].map((text) => ({ text, lines: LINES })),
		]);

	const two = [{ width: mm(140) }, { width: mm(40), end: true }];
	report.gap(6);
	const place = report.table([t.place, t.quantity], two, t.now);
	for (const { location, quantity } of trace.places)
		await place([
			[
				{
					text: placeOf(location.spaceId, path(location.id)),
					lines: LINES,
				},
				{ text: amount(quantity) },
			],
		]);
	if (!trace.places.length) report.text(t.nowhere, { size: 9 });
	if (trace.uses.length) {
		report.gap(6);
		const use = report.table([t.use, t.quantity], two, t.uses);
		for (const { project, note, quantity } of trace.uses)
			await use([
				[
					{
						text: project
							? `${t.project} ${projectText(project)}`
							: (note ?? t.noNote),
						lines: LINES,
					},
					{ text: amount(quantity) },
				],
			]);
	}
	return report.end();
}
