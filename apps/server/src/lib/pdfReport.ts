import { buffer } from 'node:stream/consumers';
import {
	directionOf,
	drawText,
	mm,
	newPdf,
	textWidth,
	type TextStyle,
	wrapText,
} from './pdf.js';

/// Reports of facts and tables on A4 pages.

const PAGE: [number, number] = [mm(210), mm(297)];
const MARGIN = mm(15);
const BOTTOM = PAGE[1] - mm(20);
const LEADING = 1.35;
const BODY: TextStyle = { size: 9 };
const FULL = [{ width: PAGE[0] - 2 * MARGIN }];
export const GREY = '#555555';

/// `lines`: how many it may take before it is cut, at most a page.
export type Cell = {
	text: string;
	style?: TextStyle;
	color?: string;
	lines?: number;
	/// How many columns it takes.
	span?: number;
};
/// `end`: numbers, on the right.
export type Column = { width: number; end?: boolean };

export function newReport(options: {
	title: string;
	lang: string;
	page: (n: number, all: number) => string;
}) {
	const doc = newPdf({
		size: PAGE,
		title: options.title,
		lang: options.lang,
		bufferPages: true,
	});
	let y = MARGIN;
	const page = () => {
		doc.addPage();
		y = MARGIN;
	};
	page();

	/// Cells side by side, each wrapped in its column.
	const row = (cells: Cell[], columns: Column[]) => {
		let next = 0;
		const blocks = cells.map((cell) => {
			const taken = columns.slice(next, (next += cell.span ?? 1));
			const width = taken.reduce((sum, c) => sum + c.width, 0);
			const after = columns[next];
			const style = {
				...(cell.style ?? BODY),
				direction: directionOf(cell.text),
			};
			return {
				...cell,
				width,
				end: taken.at(-1)!.end,
				// Numbers never touch the text of the next column.
				right: after && !after.end ? width - mm(3) : width,
				style,
				lines: wrapText(
					doc,
					cell.text,
					width - mm(3),
					cell.lines ?? 4,
					style
				),
			};
		});
		const height = Math.max(
			...blocks.map((b) => b.lines.length * b.style.size * LEADING)
		);
		return {
			fits: y + height + mm(3) <= BOTTOM,
			draw: () => {
				let x = MARGIN;
				for (const b of blocks) {
					const { width, end, right } = b;
					doc.fillColor(b.color ?? 'black');
					for (const [n, text] of b.lines.entries())
						drawText(
							doc,
							text,
							end ? x + right - textWidth(doc, text, b.style) : x,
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

	return {
		gap: (height: number) => {
			y += mm(height);
		},
		/// One text over the whole width.
		text: (text: string, style: TextStyle) =>
			row([{ text, style }], FULL).draw(),
		facts: (facts: [string, string][], lines?: number) => {
			for (const [label, text] of facts) {
				row(
					[
						{ text: label, color: GREY },
						{ text, lines },
					],
					[{ width: mm(40) }, { width: mm(140) }]
				).draw();
				y += mm(0.8);
			}
		},
		/// Starts a table; the result adds an entry of one or more rows. The head
		/// comes again on every page.
		table: (names: string[], columns: Column[], title?: string) => {
			const heading = () =>
				row(
					names.map((text) => ({
						text,
						style: { size: 9, bold: true },
					})),
					columns
				);
			const head = () => {
				heading().draw();
				rule(GREY);
			};
			// Never a title or a head alone at the end of a page.
			if (y + mm(30) > BOTTOM) page();
			if (title) {
				row(
					[{ text: title, style: { size: 12, bold: true } }],
					FULL
				).draw();
				y += mm(1.5);
			}
			head();
			return async (entry: Cell[][]) => {
				for (const [i, cells] of entry.entries()) {
					let next = row(cells, columns);
					if (!next.fits) {
						// Other requests get their turn between the pages.
						await new Promise(setImmediate);
						page();
						head();
						next = row(cells, columns);
					}
					next.draw();
					if (i === entry.length - 1) rule('#dddddd');
				}
			};
		},
		/// Numbers the pages.
		end: () => {
			const { count } = doc.bufferedPageRange();
			for (let i = 0; i < count; i++) {
				doc.switchToPage(i);
				doc.fillColor(GREY);
				const text = options.page(i + 1, count);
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
		},
	};
}
