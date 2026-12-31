import prisma from '../database.js';
import type { Prisma } from '../generated/prisma/client.js';
import { mm } from '../lib/pdf.js';
import { type Cell, GREY, newReport } from '../lib/pdfReport.js';
import { differs } from './CountState.js';
import type { ShownCount, ShownLine } from './CountService.js';
import type { ExportLocale } from './ExportService.js';

const TEXTS = {
	de: {
		title: 'Inventurprotokoll',
		space: 'Bereich',
		places: 'Orte',
		started: 'Begonnen',
		counted: 'Gezählt von',
		submitted: 'Zur Prüfung gegeben',
		closed: 'Abgeschlossen',
		cancelled: 'Abgebrochen',
		result: 'Ergebnis',
		sum: (c: number, all: number, d: number) =>
			`${c} von ${all} gezählt, Differenzen: ${d}`,
		open: 'Vorläufig: Die Inventur ist noch nicht abgeschlossen, Differenzen sind noch nicht gebucht.',
		head: ['Artikel', 'Ort', 'Soll', 'Ist', 'Differenz'],
		uncounted: 'nicht gezählt',
		noDate: 'ohne MHD',
		until: 'MHD',
		opened: 'geöffnet',
		lot: { batch: 'Charge', serial: 'Seriennummer' },
		booked: 'gebucht',
		skipped: {
			NEGATIVE: 'mehr ist nicht mehr da',
			COUNTED_LATER: 'danach von Hand gezählt',
			SERIAL_ELSEWHERE: 'an einem anderen Ort im Bestand',
			SERIAL_ISSUED: 'ausgegeben, Rückgabe nicht gebucht',
		},
		notBooked: (n: number) => `nicht gebucht: ${n}`,
		withheld: (part: boolean) =>
			`${part ? 'nicht alles' : 'nicht'} gebucht: danach von Hand gezählt, der Bestand weicht weiter von der Zählung ab, hier neu zählen`,
		page: (n: number, all: number) => `Seite ${n} von ${all}`,
	},
	en: {
		title: 'Stock count report',
		space: 'Space',
		places: 'Locations',
		started: 'Started',
		counted: 'Counted by',
		submitted: 'Submitted',
		closed: 'Closed',
		cancelled: 'Cancelled',
		result: 'Result',
		sum: (c: number, all: number, d: number) =>
			`${c} of ${all} counted, differences: ${d}`,
		open: 'Preliminary: the count is not closed yet, differences are not booked yet.',
		head: ['Product', 'Location', 'Expected', 'Counted', 'Difference'],
		uncounted: 'not counted',
		noDate: 'no best-before date',
		until: 'best before',
		opened: 'opened',
		lot: { batch: 'Batch', serial: 'Serial number' },
		booked: 'booked',
		skipped: {
			NEGATIVE: 'there is no more left',
			COUNTED_LATER: 'counted by hand afterwards',
			SERIAL_ELSEWHERE: 'in stock at another location',
			SERIAL_ISSUED: 'handed out, return not booked',
		},
		notBooked: (n: number) => `not booked: ${n}`,
		withheld: (part: boolean) =>
			`${part ? 'not all of it' : 'not'} booked: counted by hand afterwards, the stock still differs from the count, count again here`,
		page: (n: number, all: number) => `Page ${n} of ${all}`,
	},
};

const COLUMNS = [
	{ width: mm(62) },
	{ width: mm(50) },
	{ width: mm(24), end: true },
	{ width: mm(24), end: true },
	{ width: mm(20), end: true },
];

export async function protocolPdf(
	session: ShownCount,
	locale: ExportLocale
): Promise<Buffer> {
	// eslint-disable-next-line security/detect-object-injection -- closed union
	const t = TEXTS[locale];
	const people = new Map(
		(
			await prisma.user.findMany({
				where: {
					id: {
						in: [
							session.startedById,
							session.submittedById ?? '',
							session.closedById ?? '',
							...session.countedByIds,
						],
					},
				},
				select: { id: true, name: true },
			})
		).map((u) => [u.id, u.name])
	);
	const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 });
	const amount = (q: Prisma.Decimal, sign = false) =>
		(sign && q.gt(0) ? '+' : '') +
		number.format(q.toNumber()).replace('-', '\u2212');
	const time = new Intl.DateTimeFormat(locale, {
		dateStyle: 'medium',
		timeStyle: 'short',
		timeZone: session.space.timezone,
	});
	const date = new Intl.DateTimeFormat(locale, {
		dateStyle: 'medium',
		timeZone: 'UTC',
	});
	const when = (at: Date, by: string | null) =>
		[time.format(at), people.get(by ?? '')].filter(Boolean).join(', ');
	const lines = await session.lines();
	const lotIds = lines.flatMap((l) =>
		l.rows.flatMap((r) => (r.counted && r.lotId) || [])
	);
	const lots = new Map(
		(
			await prisma.lot.findMany({
				where: { id: { in: [...new Set(lotIds)] } },
			})
		).map((l) => [l.id, { ...l, name: `${t.lot[l.kind]} ${l.code}` }])
	);

	const report = newReport({
		title: `${t.title}: ${session.name}`,
		lang: locale,
		page: t.page,
	});
	report.text(t.title, { size: 18, bold: true });
	report.gap(3);
	const facts: [string, string][] = [
		[t.space, session.space.name],
		[t.places, session.name],
		[t.started, when(session.startedAt, session.startedById)],
	];
	if (session.countedByIds.length)
		facts.push([
			t.counted,
			session.countedByIds.map((id) => people.get(id) ?? '').join(', '),
		]);
	if (session.submittedAt)
		facts.push([
			t.submitted,
			when(session.submittedAt, session.submittedById),
		]);
	if (session.closedAt)
		facts.push([
			session.status === 'closed' ? t.closed : t.cancelled,
			when(session.closedAt, session.closedById),
		]);
	const notBooked = lines.filter((l) => l.withheld).length;
	facts.push([
		t.result,
		[
			t.sum(
				session.countedLines,
				session.totalLines,
				lines.filter((l) => differs(l) || l.withheld).length
			),
			...(notBooked ? [t.notBooked(notBooked)] : []),
		].join(', '),
	]);
	report.facts(facts);
	if (session.status === 'running' || session.status === 'submitted') {
		report.gap(2);
		report.text(t.open, { size: 9, bold: true });
	}
	report.gap(5);
	const add = report.table(t.head, COLUMNS);

	const rowName = (r: ShownLine['rows'][number]) => {
		const lot = lots.get(r.lotId ?? '');
		const until = r.expiresOn ?? lot?.expiresOn;
		return [
			...(lot ? [lot.name] : []),
			until ? `${t.until} ${date.format(new Date(until))}` : t.noDate,
			...(r.openedOn
				? [`${t.opened} ${date.format(new Date(r.openedOn))}`]
				: []),
		].join(', ');
	};
	/// The counted rows; those of a batch that read the same (booked with and
	/// without its date) are one pile on the shelf.
	const merged = (rows: ShownLine['rows']) => {
		const piles = new Map<string, ShownLine['rows'][number]>();
		for (const r of rows.filter((r) => r.counted)) {
			const key = `${r.lotId}|${rowName(r)}`;
			const same = piles.get(key);
			piles.set(key, {
				...r,
				expected: r.expected.plus(same?.expected ?? 0),
				counted: r.counted!.plus(same?.counted ?? 0),
			});
		}
		return [...piles.values()];
	};
	for (const line of lines) {
		const { baseUnit } = line.product;
		const cells: Cell[][] = [
			[
				{ text: line.product.name },
				{ text: line.path },
				{
					text: line.expected
						? `${amount(line.expected)} ${baseUnit}`
						: '',
				},
				line.counted
					? { text: `${amount(line.counted)} ${baseUnit}` }
					: { text: t.uncounted, color: GREY },
				{
					text: line.difference ? amount(line.difference, true) : '',
					style: { size: 9, bold: differs(line) },
				},
			],
		];
		const small = { style: { size: 8 }, color: GREY };
		// Row by row where somebody counted so.
		for (const r of merged(line.rows))
			cells.push(
				[
					`   ${rowName(r)}`,
					'',
					amount(r.expected),
					amount(r.counted!),
					amount(r.counted!.minus(r.expected), true),
				].map((text) => ({ text, ...small }))
			);
		const why = [
			...(line.withheld
				? [t.withheld(line.rows.some((r) => !r.correction.isZero()))]
				: []),
			...(line.skipped &&
			!(line.withheld && line.skipped === 'COUNTED_LATER')
				? [t.skipped[line.skipped]]
				: []),
		];
		for (const text of why)
			cells.push(
				[
					`   ${text}`,
					'',
					'',
					t.booked,
					amount(line.correction!, true),
				].map((text) => ({ text, ...small }))
			);
		await add(cells);
	}
	return report.end();
}
