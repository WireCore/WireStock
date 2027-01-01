import type { ResultOf, VariablesOf } from '@graphql-typed-document-node/core';
import { graphql } from '@wirestock/api-types';
import { i18n } from '../i18n';
import { CsvError, customKey, serialsOf, type ImportField } from './csvImport';

export const importPreviewQuery = graphql(`
	query ImportPreview(
		$spaceId: ID!
		$rows: [ImportRowInput!]!
		$createLocations: Boolean
		$locationId: ID
		$numberFormat: ImportNumberFormat
		$trackNew: Boolean
	) {
		importPreview(
			spaceId: $spaceId
			rows: $rows
			createLocations: $createLocations
			locationId: $locationId
			numberFormat: $numberFormat
			trackNew: $trackNew
		) {
			productsLeft
			pricesIgnored
			leftover {
				stockKey
				serials
				total
			}
			needs {
				key
				reason
				field
				named
				leftover
			}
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
				batch
				tracking
				devicesHere
				addReason
				addField
				setReason
				setField
				price
				startsPrice
				averagePrice
				needs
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
export type Preview = ResultOf<typeof importPreviewQuery>['importPreview'];
export type PreviewRow = Preview['rows'][number];
export type Leftover = Preview['leftover'][number];
export type Need = Preview['needs'][number];
export type ImportResult = ResultOf<
	typeof importRowsMutation
>['importRows'][number];
export type Mode = 'add' | 'set' | 'skip';

/// Lines per page of the overview and of the result.
export const PAGE = 50;

/// The order in which the lines are checked and booked: a count without a batch or
/// number, or without the date of an opened pack, means what lies there besides, so
/// the lines that name it go first.
export function inOrder(rows: readonly ImportRow[]): ImportRow[] {
	const vague = (r: ImportRow) =>
		!r.batch && !r.serials ? 2 : r.expiresOn ? 0 : 1;
	return [...rows].sort((a, b) => vague(a) - vague(b));
}

/// Each batch holds the locks of the space for about a second, so people
/// can book in between (a booking gives up after 5 s).
export const BATCH = 50;
/// For the same reason: serial numbers per batch, about two seconds. A line may
/// have 200, and book out as many.
const DEVICES = 200;
export function nextBatch(
	rows: readonly ImportRow[],
	from: number
): ImportRow[] {
	const next = rows.slice(from, from + BATCH);
	let devices = 0;
	const end = next.findIndex((r, i) => {
		devices += serialsOf(r.serials).length + (r.removes?.length ?? 0);
		return i > 0 && devices > DEVICES;
	});
	return end < 0 ? next : next.slice(0, end);
}

/// A line of the overview: the preview, the texts of the file and the choice.
/// What only one way to book refuses is an error too, but can still be chosen
/// differently (`open`).
export type ReviewRow = PreviewRow & {
	/// The other devices of the place, at the first line that sets those there.
	leftover?: Leftover & {
		/// Names the decision, also while the choices change.
		group: number;
		out: boolean;
	};
	open: boolean;
	/// All lines that set the same stock, with SET_TWICE.
	twins?: number[];
	row: ImportRow;
	mode: Mode;
	now: number | null;
	after: number | null;
};

// Thousandths as whole numbers: sums of decimals stay exact.
const milli = (n: string) => Math.round(Number(n) * 1000);

/// Follows the choices, with the lines `inOrder`: those of the same product and
/// place count one after the other.
export function review(
	seen: readonly PreviewRow[],
	rows: ReadonlyMap<number, ImportRow>,
	modes: ReadonlyMap<number, Mode>,
	leftover: readonly Leftover[] = [],
	/// The groups of devices that stay although the file does not have them.
	stays: ReadonlySet<number> = new Set(),
	needs: readonly Need[] = [],
	/// Lines left out of the last check, as they were refused before it. They
	/// stay refused: without them they may look right again.
	refused: ReadonlyMap<number, ReviewRow> = new Map()
): ReviewRow[] {
	const stock = new Map<string, number>();
	const counted = new Set<string>();
	const modeOf = (line: number) => modes.get(line) ?? 'add';
	/// The lines that set a batch or goods without a number, by what they set.
	const sets = new Map<string, number[]>();
	for (const s of seen)
		if (
			s.stockKey &&
			s.action !== 'error' &&
			!s.setReason &&
			s.devicesHere == null &&
			!refused.has(s.line) &&
			modeOf(s.line) === 'set'
		)
			sets.set(s.stockKey, [...(sets.get(s.stockKey) ?? []), s.line]);
	const needOf = new Map(needs.map((n) => [n.key, n]));
	/// Lines that will be imported, and the places whose other devices go.
	const taken = new Set<number>();
	const cleared = new Set<string>();
	const missing = (s: PreviewRow) => {
		const need = needOf.get(s.needs ?? '');
		return need &&
			!(
				need.named.every((by) => by.some((l) => taken.has(l))) &&
				(!need.leftover || cleared.has(need.leftover))
			)
			? need
			: null;
	};
	const others = new Map(leftover.map((l) => [l.stockKey, l]));
	const groups = new Map<string, number>();
	for (const { stockKey, line } of seen)
		if (stockKey && !groups.has(stockKey)) groups.set(stockKey, line);
	return seen.map((s) => {
		const mode = modeOf(s.line);
		const shown = {
			...s,
			row: rows.get(s.line)!,
			mode,
			open: s.action !== 'error',
		};
		const twins =
			(shown.open && mode === 'set' && sets.get(s.stockKey ?? '')) || [];
		const need = mode === 'set' ? missing(s) : null;
		const before = shown.open && refused.get(s.line);
		const problem = before
			? {
					reason: before.reason,
					field: before.field,
					twins: before.twins,
				}
			: mode === 'add'
				? { reason: s.addReason, field: s.addField }
				: mode !== 'set'
					? null
					: s.setReason
						? { reason: s.setReason, field: s.setField }
						: twins.length > 1
							? {
									reason: 'SET_TWICE',
									field: 'quantity',
									twins: [...twins].sort((a, b) => a - b),
								}
							: need && {
									reason: need.reason,
									field: need.field,
								};
		if (problem?.reason)
			return {
				...shown,
				...problem,
				action: 'error',
				now: null,
				after: null,
			};
		if (shown.open && mode !== 'skip') taken.add(s.line);
		if (!s.stockKey || s.stockNow == null || s.quantity == null)
			return { ...shown, now: null, after: null };
		const now = stock.get(s.stockKey) ?? milli(s.stockNow);
		const devices = s.devicesHere != null;
		const first = mode === 'set' && !counted.has(s.stockKey);
		if (mode === 'set') counted.add(s.stockKey);
		const q = milli(s.quantity);
		const more = first ? others.get(s.stockKey) : undefined;
		const group = groups.get(s.stockKey)!;
		const beside = more && { ...more, group, out: !stays.has(group) };
		if (beside?.out && beside.serials.length === beside.total)
			cleared.add(s.stockKey);
		const after =
			mode === 'add'
				? now + q
				: mode === 'skip'
					? now
					: devices
						? now +
							q -
							1000 *
								(s.devicesHere! +
									(beside?.out ? beside.serials.length : 0))
						: q;
		stock.set(s.stockKey, after);
		return {
			...shown,
			now: now / 1000,
			after: after / 1000,
			...(beside && { leftover: beside }),
		};
	});
}

/// Whether the overview no longer holds: the stock a line starts from is
/// another one, a line became an error or stopped being one, or it now means
/// another product, place or amount.
export function changed(before: Preview, after: Preview): boolean {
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
				r.addReason,
				r.setReason,
				r.devicesHere,
				r.tracking,
				r.startsPrice,
			].join('|');
		});
	};
	const now = starts(after.rows);
	const beside = ({ leftover, needs, pricesIgnored }: Preview) =>
		JSON.stringify([
			needs.map((n) => [n.reason, n.named, !!n.leftover]),
			leftover.map((l) => [l.serials, l.total]),
			pricesIgnored,
		]);
	return (
		beside(before) !== beside(after) ||
		starts(before.rows).some((s, i) => s !== now.at(i))
	);
}

/// "Menge ist keine Zahl: ca. 12"
export function problemText(
	{
		reason,
		field,
		twins,
	}: {
		reason?: string | null;
		field?: string | null;
		twins?: readonly number[];
	},
	row: ImportRow,
	/// The names of custom fields by `custom:<id>`.
	names: ReadonlyMap<string, string>
): string {
	const { t } = i18n.global;
	// "Zeilen 2, 5 und 7: …"
	if (twins?.length)
		return t('import.twins', {
			lines: new Intl.ListFormat(i18n.global.locale.value).format([
				...twins.slice(0, 10).map(String),
				...(twins.length > 10
					? [t('import.moreLines', { n: twins.length - 10 })]
					: []),
			]),
		});
	const text = t(`import.reasons.${reason}`);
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
	if (!value) return text;
	// A cell may have 200 serial numbers.
	return `${text}: ${value.length > 100 ? `${value.slice(0, 100)}…` : value}`;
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

/// The lines the overview refuses, by line: they are not sent, so the others must
/// not count on them. A device in two lines stays an error.
export const refusedOf = (shown: readonly ReviewRow[]) =>
	new Map(
		shown
			.filter(
				(r) =>
					r.open &&
					r.action === 'error' &&
					r.reason !== 'SERIAL_TWICE'
			)
			.map((r) => [r.line, r])
	);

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
