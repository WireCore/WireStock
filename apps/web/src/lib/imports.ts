import type { ResultOf, VariablesOf } from '@graphql-typed-document-node/core';
import { graphql } from '@wirestock/api-types';
import { i18n } from '../i18n';
import type { ImportField } from './csvImport';

export const importPreviewQuery = graphql(`
	query ImportPreview(
		$spaceId: ID!
		$rows: [ImportRowInput!]!
		$createLocations: Boolean
		$locationId: ID
	) {
		importPreview(
			spaceId: $spaceId
			rows: $rows
			createLocations: $createLocations
			locationId: $locationId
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
export type ReviewRow = PreviewRow & {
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
	return seen.map((s) => {
		const mode = modes.get(s.line) ?? 'add';
		const shown = { ...s, row: rows.get(s.line)!, mode };
		if (!s.stockKey || s.stockNow == null || s.quantity == null)
			return { ...shown, now: null, after: null };
		const now = stock.get(s.stockKey) ?? milli(s.stockNow);
		const q = milli(s.quantity);
		const after = mode === 'add' ? now + q : mode === 'set' ? q : now;
		stock.set(s.stockKey, after);
		return { ...shown, now: now / 1000, after: after / 1000 };
	});
}

/// Whether the overview no longer holds: the stock a line starts from is
/// another one, or a line became an error or stopped being one.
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
			return [r.reason ?? '', first ? Number(r.stockNow) : ''].join();
		});
	};
	const now = starts(after);
	return starts(before).some((s, i) => s !== now.at(i));
}

/// "Menge ist keine Zahl: ca. 12"
export function problemText(
	{ reason, field }: { reason?: string | null; field?: string | null },
	row: ImportRow
): string {
	const text = i18n.global.t(`import.reasons.${reason}`);
	// Without a name the code tells which line it is.
	const at = reason === 'NAME_MISSING' ? 'code' : field;
	const value = at && row[at as ImportField];
	return value ? `${text}: ${value}` : text;
}

export function download(name: string, csv: string) {
	const url = URL.createObjectURL(
		new Blob([csv], { type: 'text/csv;charset=utf-8' })
	);
	const link = document.createElement('a');
	link.href = url;
	link.download = name;
	link.click();
	URL.revokeObjectURL(url);
}
