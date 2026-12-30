import { buffer } from 'node:stream/consumers';
import prisma from '../database.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
	directionOf,
	drawText,
	mm,
	newPdf,
	textWidth,
	type TextStyle,
	wrapText,
} from '../lib/pdf.js';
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
		},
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
		},
		page: (n: number, all: number) => `Page ${n} of ${all}`,
	},
};

const PAGE: [number, number] = [mm(210), mm(297)];
const MARGIN = mm(15);
const BOTTOM = PAGE[1] - mm(20);
const LEADING = 1.35;
const BODY: TextStyle = { size: 9 };
/// Widths of the columns; the last three are numbers, on the right.
const COLUMNS = [62, 50, 24, 24, 20].map(mm);

type Cell = { text: string; style?: TextStyle; color?: string };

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

	const doc = newPdf({
		size: PAGE,
		title: `${t.title}: ${session.name}`,
		lang: locale,
		bufferPages: true,
	});
	let y = MARGIN;
	const page = () => {
		doc.addPage();
		y = MARGIN;
	};

	/// Cells side by side, each wrapped in its column.
	const row = (cells: Cell[], widths: number[]) => {
		const blocks = cells.map((cell, i) => {
			const style = {
				...(cell.style ?? BODY),
				direction: directionOf(cell.text),
			};
			return {
				...cell,
				style,
				lines: wrapText(
					doc,
					cell.text,
					widths.at(i)! - mm(3),
					4,
					style
				),
			};
		});
		const height = Math.max(
			...blocks.map((b) => b.lines.length * b.style.size * LEADING)
		);
		const fits = y + height + mm(3) <= BOTTOM;
		return {
			fits,
			height,
			draw: () => {
				let x = MARGIN;
				for (const [i, b] of blocks.entries()) {
					const width = widths.at(i)!;
					doc.fillColor(b.color ?? 'black');
					for (const [n, text] of b.lines.entries())
						drawText(
							doc,
							text,
							i < 2
								? x
								: x + width - textWidth(doc, text, b.style),
							y + b.style.size + n * b.style.size * LEADING,
							b.style
						);
					x += width;
				}
				y += height;
			},
		};
	};
	const rule = (color: string) => {
		y += mm(1.2);
		doc.moveTo(MARGIN, y)
			.lineTo(PAGE[0] - MARGIN, y)
			.lineWidth(0.5)
			.stroke(color);
		y += mm(1.2);
	};
	const head = () => {
		row(
			t.head.map((text) => ({ text, style: { size: 9, bold: true } })),
			COLUMNS
		).draw();
		rule('#555555');
	};

	page();
	const full = [PAGE[0] - 2 * MARGIN];
	row([{ text: t.title, style: { size: 18, bold: true } }], full).draw();
	y += mm(3);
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
	facts.push([
		t.result,
		t.sum(session.countedLines, session.totalLines, session.differences),
	]);
	for (const [label, text] of facts) {
		row(
			[{ text: label, color: '#555555' }, { text }],
			[mm(40), mm(140)]
		).draw();
		y += mm(0.8);
	}
	if (session.status === 'running' || session.status === 'submitted') {
		y += mm(2);
		row([{ text: t.open, style: { size: 9, bold: true } }], full).draw();
	}
	y += mm(5);
	head();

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
					: { text: t.uncounted, color: '#555555' },
				{
					text: line.difference ? amount(line.difference, true) : '',
					style: { size: 9, bold: differs(line) },
				},
			],
		];
		const small = { style: { size: 8 }, color: '#555555' };
		// Row by row where somebody counted so.
		for (const r of line.rows.filter((r) => r.counted))
			cells.push(
				[
					`   ${rowName(r)}`,
					'',
					amount(r.expected),
					amount(r.counted!),
					amount(r.counted!.minus(r.expected), true),
				].map((text) => ({ text, ...small }))
			);
		if (line.skipped)
			cells.push(
				[
					`   ${t.skipped[line.skipped]}`,
					'',
					'',
					t.booked,
					amount(line.correction!, true),
				].map((text) => ({ text, ...small }))
			);
		for (const [i, c] of cells.entries()) {
			let next = row(c, COLUMNS);
			if (!next.fits) {
				// Other requests get their turn between the pages.
				await new Promise(setImmediate);
				page();
				head();
				next = row(c, COLUMNS);
			}
			next.draw();
			if (i === cells.length - 1) rule('#dddddd');
		}
	}

	const { count } = doc.bufferedPageRange();
	for (let i = 0; i < count; i++) {
		doc.switchToPage(i);
		doc.fillColor('#555555');
		const text = t.page(i + 1, count);
		drawText(
			doc,
			text,
			PAGE[0] - MARGIN - textWidth(doc, text, { size: 8 }),
			PAGE[1] - mm(10),
			{ size: 8 }
		);
	}
	doc.end();
	return buffer(doc);
}
