import { expiryState, formatShortExpiry } from '@wirestock/client';
import { t, type Locale } from '../i18n';

export type TreeItem = { id: string; label: string; children?: TreeItem[] };

/// The flat location list as a tree, siblings by name; a location whose parent
/// is not in the list becomes a top-level one.
export function locationTree(
	locations: { id: string; name: string; parent: { id: string } | null }[]
): TreeItem[] {
	const nodes = new Map<string, TreeItem>(
		locations.map((l) => [l.id, { id: l.id, label: l.name }])
	);
	const roots: TreeItem[] = [];
	for (const l of locations) {
		const node = nodes.get(l.id)!;
		const parent = l.parent && nodes.get(l.parent.id);
		if (parent) (parent.children ??= []).push(node);
		else roots.push(node);
	}
	const sort = (list: TreeItem[]) => {
		list.sort((a, b) => a.label.localeCompare(b.label));
		list.forEach((n) => n.children && sort(n.children));
	};
	sort(roots);
	return roots;
}

/// When something was loaded: "heute, 18:42", on another day with the date.
export function loadedAt(at: number, locale: Locale): string {
	const today = new Date(at).toDateString() === new Date().toDateString();
	return today
		? `${t('net.today')}, ${new Intl.DateTimeFormat(locale, { timeStyle: 'short' }).format(at)}`
		: new Intl.DateTimeFormat(locale, {
				dateStyle: 'short',
				timeStyle: 'short',
			}).format(at);
}

/// A date without a time in full: "23.12.2026".
export const dateText = (date: string, locale: Locale): string =>
	new Intl.DateTimeFormat(locale, {
		day: '2-digit',
		month: '2-digit',
		year: 'numeric',
		timeZone: 'UTC',
	}).format(new Date(date.slice(0, 10)));

/// The best-before date of a row, as the server takes it: one booked before its
/// batch had a date has only that of the batch. `expiresOn` alone is a part of
/// the row's key, for bookings and counts.
export const expiryOf = (row: {
	expiresOn?: string | null;
	lot?: { expiresOn: string | null } | null;
}): string | null => row.expiresOn ?? row.lot?.expiresOn ?? null;

/// The short expiry badge of a row ("MHD 23.12.", opened "bis 23.12."),
/// coloured by state; null
/// without a date.
export function expiryBadge(
	expiresOn: string | null | undefined,
	today: string,
	locale: 'de' | 'en',
	expiryDays: number,
	opened = false
): { variant: 'danger' | 'warn' | 'outline'; text: string } | null {
	const state = expiryState(expiresOn ?? null, today, expiryDays);
	if (!state || !expiresOn) return null;
	const date = formatShortExpiry(expiresOn, today, locale);
	return state === 'expired'
		? { variant: 'danger', text: t('stock.expired', { date }) }
		: {
				variant: state === 'soon' ? 'warn' : 'outline',
				text: t(opened ? 'stock.until' : 'stock.bestBefore', { date }),
			};
}

export type StockSection<R> = { key: 'soon' | 'rest' | 'all'; data: R[] };

/// The stock list's sections: expired and soon-expiring rows first ("Läuft
/// bald ab", by date), then the rest; one section without the expiry module
/// (`expiryDays` null) or when nothing expires soon. Empty sections are left out.
export function stockSections<R extends Parameters<typeof expiryOf>[0]>(
	rows: R[],
	today: string,
	expiryDays: number | null
): StockSection<R>[] {
	const soon: R[] = [];
	const rest: R[] = [];
	for (const r of rows) {
		const state =
			expiryDays === null
				? null
				: expiryState(expiryOf(r), today, expiryDays);
		(state === 'expired' || state === 'soon' ? soon : rest).push(r);
	}
	soon.sort((a, b) => expiryOf(a)!.localeCompare(expiryOf(b)!));
	if (!soon.length) return rest.length ? [{ key: 'all', data: rest }] : [];
	return [
		{ key: 'soon', data: soon },
		...(rest.length ? [{ key: 'rest' as const, data: rest }] : []),
	];
}

/// Which empty state the stock list shows: never loaded while offline, a
/// search or place without matches, or a space without any stock; null while
/// loading or with rows. Offline, a search or place never loaded is
/// `offlineMiss` (the search stays reachable).
export function stockEmptyKind(
	rows: unknown[] | undefined,
	online: boolean,
	filtered: boolean
): 'offline' | 'offlineMiss' | 'noMatch' | 'empty' | null {
	if (!rows) return online ? null : filtered ? 'offlineMiss' : 'offline';
	if (rows.length) return null;
	return filtered ? 'noMatch' : 'empty';
}
