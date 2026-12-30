import bidiJs, { type Bidi } from 'bidi-js';
import * as fontkit from 'fontkit';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';

/// Page setup, fonts and text of the PDFs the server makes. pdfkit's own text
/// functions know one font at a time and no right-to-left text.

export type Pdf = InstanceType<typeof PDFDocument>;
export type TextStyle = {
	size: number;
	bold?: boolean;
	/// Of the whole text (`directionOf`), when it may take several lines;
	/// otherwise each line goes by its own first letter.
	direction?: 'ltr' | 'rtl';
};

/// Millimetres in PDF points.
export const mm = (value: number) => (value * 72) / 25.4;

const open = (name: string) =>
	fontkit.openSync(
		fileURLToPath(new URL(`../fonts/${name}.ttf`, import.meta.url))
	) as fontkit.Font;
const FILES = {
	bold: 'NotoSans-Bold',
	regular: 'NotoSans-Regular',
};
/// For what the two above lack, in one weight; the last two have Korean, and
/// Chinese and Japanese.
const FALLBACKS = [
	...[
		'Arabic',
		'Armenian',
		'Bengali',
		'Devanagari',
		'Ethiopic',
		'Georgian',
		'Gujarati',
		'Gurmukhi',
		'Hebrew',
		'Kannada',
		'Khmer',
		'Lao',
		'Malayalam',
		'Myanmar',
		'Oriya',
		'Sinhala',
		'Tamil',
		'Telugu',
		'Thai',
	].map((script) => `NotoSans${script}-Regular`),
	'NanumGothic-Regular',
	'DroidSansFallbackFull',
];
const opened = new Map<string, fontkit.Font>();
function font(name: string): fontkit.Font {
	const known = opened.get(name) ?? open(name);
	opened.set(name, known);
	return known;
}

/// pdfkit takes an open fontkit font too, its types do not say so.
const use = (doc: Pdf, name: string, size: number) =>
	doc.font(font(name) as unknown as Uint8Array).fontSize(size);

/// An empty document; pages come with `addPage`.
export function newPdf(options: {
	/// Width and height in points.
	size: [number, number];
	title: string;
	lang: string;
	/// Keeps the pages, to write on them at the end (`switchToPage`).
	bufferPages?: boolean;
}): Pdf {
	return new PDFDocument({
		size: options.size,
		margin: 0,
		autoFirstPage: false,
		bufferPages: options.bufferPages ?? false,
		lang: options.lang,
		info: { Title: options.title, Creator: 'WireStock' },
		font: font(FILES.regular) as unknown as string,
	});
}

// CommonJS with ESM types: the import is the factory itself.
const bidi = (bidiJs as unknown as () => Bidi)();
const graphemes = new Intl.Segmenter();
const IGNORABLE = /\p{Default_Ignorable_Code_Point}/u;
const NEUTRAL = /^[\s\p{P}]+$/u;

/// The direction of a text by its first letter that has one.
export const directionOf = (text: string): 'ltr' | 'rtl' =>
	bidi.getEmbeddingLevels(text.replace(/[\s\p{Cc}]+/gu, ' ')).paragraphs[0]
		?.level
		? 'rtl'
		: 'ltr';

type Run = { text: string; font: string; level: number };

const has = (name: string, char: string) =>
	font(name).hasGlyphForCodePoint(char.codePointAt(0)!);

/// The font for one character with its marks; without any that has it the main
/// one, which draws an empty box.
function fontFor(grapheme: string, main: string, previous?: string): string {
	const chars = [...grapheme].filter((c) => !IGNORABLE.test(c));
	const all = (name: string) => chars.every((c) => has(name, c));
	// Spaces and punctuation stay in the run they are in.
	if (previous && NEUTRAL.test(grapheme) && all(previous)) return previous;
	const names = [main, ...FALLBACKS];
	return (
		names.find(all) ??
		names.find((name) => chars[0] && has(name, chars[0])) ??
		main
	);
}

/// The text in pieces of one font and direction, from left to right.
function runsOf(
	text: string,
	{ bold, direction }: Omit<TextStyle, 'size'>
): Run[] {
	const { levels } = bidi.getEmbeddingLevels(text, direction);
	const runs: Run[] = [];
	for (const { segment, index } of graphemes.segment(text)) {
		const last = runs.at(-1);
		const name = fontFor(
			segment,
			bold ? FILES.bold : FILES.regular,
			last?.font
		);
		const level = levels.at(index) ?? 0;
		const mirrored =
			level % 2 ? bidi.getMirroredCharacter(segment) : undefined;
		const shown = [...(mirrored ?? segment)]
			.filter((c) => !IGNORABLE.test(c) || has(name, c))
			.join('');
		if (last?.font === name && last.level === level) last.text += shown;
		else runs.push({ text: shown, font: name, level });
	}
	// fontkit turns the letters of a right-to-left run around, but not one
	// that is only spaces and brackets.
	for (const run of runs)
		if (run.level % 2 && NEUTRAL.test(run.text))
			run.text = [...run.text].reverse().join('');
	// Unicode bidi rule L2: from the highest level down, turn each stretch of
	// at least that level around.
	for (let l = Math.max(0, ...runs.map((r) => r.level)); l > 0; l--) {
		for (let start = 0; start < runs.length; start++) {
			let end = start;
			while ((runs.at(end)?.level ?? 0) >= l) end++;
			if (end > start + 1)
				runs.splice(
					start,
					end - start,
					...runs.slice(start, end).reverse()
				);
			start = end;
		}
	}
	return runs;
}

/// With `features` pdfkit lays the run out at once: word by word (which it
/// caches) would put right-to-left words in the wrong order.
const optionsOf = (run: Run) => (run.level % 2 ? { features: [] } : {});

const runWidth = (doc: Pdf, run: Run, size: number) =>
	use(doc, run.font, size).widthOfString(run.text, optionsOf(run));

export const textWidth = (doc: Pdf, text: string, style: TextStyle) =>
	runsOf(text, style).reduce(
		(sum, run) => sum + runWidth(doc, run, style.size),
		0
	);

/// Draws one line of text (as `wrapText` gives it) from `x` on `baseline`.
export function drawText(
	doc: Pdf,
	text: string,
	x: number,
	baseline: number,
	style: TextStyle
): void {
	for (const run of runsOf(text, style)) {
		const width = runWidth(doc, run, style.size);
		doc.text(run.text, x, baseline, {
			...optionsOf(run),
			baseline: 'alphabetic',
			lineBreak: false,
		});
		x += width;
	}
}

/// The text in at most `maxLines` lines no wider than `width`, broken between
/// words, inside one only when it is wider than a line; what is left over
/// becomes an ellipsis.
export function wrapText(
	doc: Pdf,
	text: string,
	width: number,
	maxLines: number,
	style: TextStyle
): string[] {
	const fits = (s: string) => textWidth(doc, s, style) <= width;
	/// As many of the pieces as fit, with `end` behind them.
	const start = (pieces: string[], end = '') => {
		let [some, tooMany] = [0, pieces.length + 1];
		while (tooMany - some > 1) {
			const half = Math.floor((some + tooMany) / 2);
			if (fits(pieces.slice(0, half).join('').trimEnd() + end))
				some = half;
			else tooMany = half;
		}
		return pieces.slice(0, some).join('');
	};
	const letters = (s: string) =>
		Array.from(graphemes.segment(s), (g) => g.segment);
	let rest = text
		.replace(/\p{Cc}+/gu, ' ')
		.replace(/\s+/g, ' ')
		.trim();
	const lines: string[] = [];
	while (rest) {
		if (fits(rest)) return [...lines, rest];
		if (lines.length === maxLines - 1)
			return [...lines, `${start(letters(rest), '…').trimEnd()}…`];
		const line =
			start(rest.match(/[^\s/-]+[\s/-]*|[\s/-]+/g) ?? []) ||
			start(letters(rest)) ||
			// Narrower than one letter: never with a real label.
			letters(rest)[0]!;
		lines.push(line.trimEnd());
		rest = rest.slice(line.length).trimStart();
	}
	return lines;
}
