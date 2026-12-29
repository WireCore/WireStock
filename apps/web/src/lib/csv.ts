/// A CSV text like the server's exports; keep in step with `cell`, the
/// separator and the BOM in apps/server/src/services/ExportService.ts. Numbers
/// are written in the locale's notation, everything else is text.
export function toCsv(
	rows: (string | number | null | undefined)[][],
	locale: string
): string {
	const de = locale.startsWith('de');
	const sep = de ? ';' : ',';
	const cell = (value: string | number | null | undefined) => {
		let text = value == null ? '' : String(value);
		if (typeof value === 'number')
			text = de ? text.replace('.', ',') : text;
		// Neutralises a spreadsheet formula.
		else if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
		return /["\r\n]/.test(text) || text.includes(sep)
			? `"${text.replaceAll('"', '""')}"`
			: text;
	};
	return '\uFEFF' + rows.map((r) => r.map(cell).join(sep) + '\r\n').join('');
}
