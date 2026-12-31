import type { ResultOf, VariablesOf } from '@graphql-typed-document-node/core';
import { graphql } from '@wirestock/api-types';
import { i18n } from '../i18n';
import { CsvError, customKey, type ImportField } from './csvImport';

export const importPreviewQuery = graphql(`
	query ImportPreview(
		$spaceId: ID!
		$rows: [ImportRowInput!]!
		$createLocations: Boolean
		$locationId: ID
		$numberFormat: ImportNumberFormat
	) {
		importPreview(
			spaceId: $spaceId
			rows: $rows
			createLocations: $createLocations
			locationId: $locationId
			numberFormat: $numberFormat
		) {
			productsLeft
			rows {
				line
				action
				reason
				field
				productName
				baseUnit
				locationPath
				newLocation
				expiresOn
				openedOn
				quantity
				stockNow
				stockKey
				otherStock
				kept
				unchanged
			}
		}
	}
`);

export const importRowsMutation = graphql(`
	mutation ImportRows($input: ImportRowsInput!) {
		importRows(input: $input) {
			line
			outcome
			reason
			field
			booked
		}
	}
`);

type Input = VariablesOf<typeof importRowsMutation>['input']['rows'];
/// A line as the server takes it.
export type ImportRow = Extract<Input, unknown[]>[number];
export type PreviewRow = ResultOf<
	typeof importPreviewQuery
>['importPreview']['rows'][number];
export type ImportResult = ResultOf<
	typeof importRowsMutation
>['importRows'][number];
export type Mode = 'add' | 'set' | 'skip';

/// Lines per page of the overview and of the result.
export const PAGE = 50;

/// Each batch holds the locks of the space for well under a second, so people
/// can book in between (a booking gives up after 5 s).
export const BATCH = 50;

/// A line of the overview: the preview, the texts of the file and the choice.
/// A second `set` for one stock row is an error too, but can still be chosen
/// differently (`open`).
export type ReviewRow = PreviewRow & {
	open: boolean;
	row: ImportRow;
	mode: Mode;
	now: number | null;
	after: number | null;
};

// Thousandths as whole numbers: sums of decimals stay exact.
const milli = (n: string) => Math.round(Number(n) * 1000);

/// Follows the choices: lines of the same product and place count in order.
export function review(
	seen: readonly PreviewRow[],
	rows: ReadonlyMap<number, ImportRow>,
	modes: ReadonlyMap<number, Mode>
): ReviewRow[] {
	const stock = new Map<string, number>();
	const counted = new Set<string>();
	return seen.map((s) => {
		const mode = modes.get(s.line) ?? 'add';
		const shown = {
			...s,
			row: rows.get(s.line)!,
			mode,
			open: s.action !== 'error',
		};
		if (!s.stockKey || s.stockNow == null || s.quantity == null)
			return { ...shown, now: null, after: null };
		const now = stock.get(s.stockKey) ?? milli(s.stockNow);
		if (mode === 'set' && counted.has(s.stockKey))
			return {
				...shown,
				action: 'error',
				reason: 'SET_TWICE',
				now: null,
				after: null,
			};
		if (mode === 'set') counted.add(s.stockKey);
		const q = milli(s.quantity);
		const after = mode === 'add' ? now + q : mode === 'set' ? q : now;
		stock.set(s.stockKey, after);
		return { ...shown, now: now / 1000, after: after / 1000 };
	});
}

/// Whether the overview no longer holds: the stock a line starts from is
/// another one, a line became an error or stopped being one, or it now means
/// another product, place or amount.
export function changed(
	before: readonly PreviewRow[],
	after: readonly PreviewRow[]
): boolean {
	// Only the first line of a row has the real stock, the others count on.
	const starts = (rows: readonly PreviewRow[]) => {
		const known = new Set<string>();
		return rows.map((r) => {
			const first = !!r.stockKey && !known.has(r.stockKey);
			if (r.stockKey) known.add(r.stockKey);
			return [
				r.reason,
				first && Number(r.stockNow),
				r.quantity && Number(r.quantity),
				r.productName?.toLowerCase(),
				r.locationPath?.toLowerCase(),
			].join('|');
		});
	};
	const now = starts(after);
	return starts(before).some((s, i) => s !== now.at(i));
}

/// "Menge ist keine Zahl: ca. 12"
export function problemText(
	{ reason, field }: { reason?: string | null; field?: string | null },
	row: ImportRow,
	/// The names of custom fields by `custom:<id>`.
	names: ReadonlyMap<string, string>
): string {
	const text = i18n.global.t(`import.reasons.${reason}`);
	// Without a name the code tells which line it is.
	const at = reason === 'NAME_MISSING' ? 'code' : field;
	if (at?.startsWith('custom:')) {
		const cell = row.customFields?.find(
			(c) => customKey(String(c.fieldId)) === at
		);
		// "Schutzart: Diesen Auswahlwert gibt es nicht: IP99"
		return [names.get(at), text, cell?.value].filter(Boolean).join(': ');
	}
	const value = at && row[at as ImportField];
	return value ? `${text}: ${value}` : text;
}

/// Saves a file; text is CSV.
export function download(name: string, content: string | Blob) {
	const url = URL.createObjectURL(
		typeof content === 'string'
			? new Blob([content], { type: 'text/csv;charset=utf-8' })
			: content
	);
	const link = document.createElement('a');
	link.href = url;
	link.download = name;
	link.click();
	URL.revokeObjectURL(url);
}

/// What the server takes in one request (4 MiB), with room for the query.
const MAX_REQUEST = 4_000_000;

/// The lines for a preview: a count is asked for as an addition, `review`
/// follows the choices. Notes are only checked for their length.
export function previewRows(
	rows: readonly ImportRow[],
	modes: ReadonlyMap<number, Mode>
): ImportRow[] {
	const sent = rows.map(({ note, ...row }) => ({
		...row,
		...(note && note.length > 1000 && { note: note.slice(0, 1001) }),
		mode: modes.get(row.line) === 'skip' ? ('skip' as const) : null,
	}));
	if (new Blob([JSON.stringify(sent)]).size > MAX_REQUEST)
		throw new CsvError('TEXT');
	return sent;
}

/// Waits before a batch is sent again.
const RETRIES = [500, 2000, 5000];

/// Repeats what the server or the network gave up on (a deadlock, a lock that
/// did not come free, a restart). Safe for `importRows`: it answers a repeated
/// line from memory.
export async function persistently<T>(
	work: () => Promise<T>,
	stopped: () => boolean
): Promise<T> {
	for (const wait of RETRIES) {
		try {
			return await work();
		} catch (e) {
			const { code = 'INTERNAL' } = e as { code?: string };
			if (code !== 'INTERNAL' || stopped()) throw e;
			await new Promise((resolve) => setTimeout(resolve, wait));
		}
	}
	return work();
}
