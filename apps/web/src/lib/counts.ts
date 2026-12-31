import type { ResultOf } from '@graphql-typed-document-node/core';
import { graphql } from '@wirestock/api-types';
import { formatQuantity } from '@wirestock/client';
import { i18n } from '../i18n';
import {
	bestBefore,
	dayText,
	lotLabel,
	type LotRow,
	type Tracking,
} from './lots';

export const countSessionsQuery = graphql(`
	query CountSessions($spaceId: ID!) {
		countSessions(spaceId: $spaceId) {
			id
			name
			status
			startedAt
			countedLines
			totalLines
			countedBy {
				id
				name
			}
		}
	}
`);

export const countSessionQuery = graphql(`
	query CountSession($id: ID!) {
		countSession(id: $id) {
			id
			name
			status
			revision
			locationIds
			startedAt
			submittedAt
			closedAt
			closedBy {
				id
				name
			}
			countedBy {
				id
				name
			}
			countedLines
			totalLines
			differences
			lines {
				id
				product {
					id
					name
					baseUnit
					tracking
					units {
						id
						name
						factor
					}
				}
				location {
					id
					name
				}
				expected
				counted
				difference
				correction
				skipped
				withheld
				rows {
					expiresOn
					openedOn
					lot {
						id
						code
						kind
						expiresOn
					}
					expected
					counted
					correction
				}
				entries {
					id
					quantity
					unitName
					unitQuantity
					countedAt
					user {
						id
						name
					}
				}
			}
		}
	}
`);

export const startCountMutation = graphql(`
	mutation StartCount($id: ID!, $spaceId: ID!, $locationIds: [ID!]!) {
		startCount(id: $id, spaceId: $spaceId, locationIds: $locationIds) {
			id
		}
	}
`);

export const countLineMutation = graphql(`
	mutation CountLine($input: CountLineInput!) {
		countLine(input: $input) {
			id
		}
	}
`);

export const countSteps = {
	submit: graphql(`
		mutation SubmitCount($id: ID!, $revision: Int!) {
			submitCount(id: $id, revision: $revision) {
				id
			}
		}
	`),
	reopen: graphql(`
		mutation ReopenCount($id: ID!, $revision: Int!) {
			reopenCount(id: $id, revision: $revision) {
				id
			}
		}
	`),
	close: graphql(`
		mutation CloseCount($id: ID!, $revision: Int!) {
			closeCount(id: $id, revision: $revision) {
				id
			}
		}
	`),
	cancel: graphql(`
		mutation CancelCount($id: ID!, $revision: Int!) {
			cancelCount(id: $id, revision: $revision) {
				id
			}
		}
	`),
};

export type CountSession = ResultOf<typeof countSessionQuery>['countSession'];
export type CountLine = CountSession['lines'][number];
/// Also one that is only added on the screen: nothing is booked for it yet.
export type CountRow = Omit<CountLine['rows'][number], 'correction'>;

export const statusBadge = {
	running: 'info',
	submitted: 'warn',
	closed: 'success',
	cancelled: 'outline',
} as const;

/// "heute, 13:20", another day with its date.
export function whenText(iso: string): string {
	const { t, locale } = i18n.global;
	const at = new Date(iso);
	const today = at.toDateString() === new Date().toDateString();
	const time = new Intl.DateTimeFormat(locale.value, {
		...(!today && { day: '2-digit', month: '2-digit', year: 'numeric' }),
		hour: '2-digit',
		minute: '2-digit',
	}).format(at);
	return today ? t('counts.today', { time }) : time;
}

/// "+2", "−3", "0".
export const signed = (n: number) =>
	`${n > 0 ? '+' : ''}${formatQuantity(n, '', i18n.global.locale.value).trim()}`;

/// "MHD 05.01.2027, geöffnet am 02.01.2027", with a product that is tracked
/// "Charge A, MHD 05.01.2027".
export function rowText(
	row: Pick<CountRow, 'expiresOn' | 'openedOn'> & { lot?: LotRow | null },
	product: { tracking?: Tracking } = {}
) {
	const { t } = i18n.global;
	const until = bestBefore(row);
	return [
		lotLabel({ lot: row.lot, product }),
		until
			? t('counts.until', { date: dayText(until) })
			: t('counts.noDate'),
		row.openedOn ? t('stock.opened', { date: dayText(row.openedOn) }) : '',
		// Else it could read like another pack opened on the same day.
		row.openedOn && row.lot?.expiresOn && !row.expiresOn
			? t('counts.undated')
			: '',
	]
		.filter(Boolean)
		.join(', ');
}

/// The unopened goods of a batch are one pile for the person, booked with its
/// date or before it had one.
export const isPile = (r: CountRow) => r.lot?.kind === 'batch' && !r.openedOn;

/// Tells the rows of a line apart, a pile as one.
export const keyOf = (r: CountRow) =>
	isPile(r)
		? `${r.lot!.id}|pile`
		: `${r.expiresOn}|${r.openedOn}|${r.lot?.id}`;

/// The rows that are one for the person, with their sums.
export type CountPile = CountRow & { rows: CountRow[] };
const sumOf = (amounts: string[]) =>
	String(
		Math.round(amounts.reduce((sum, n) => sum + Number(n), 0) * 1000) / 1000
	);

export function piles(rows: readonly CountRow[]): CountPile[] {
	const found = new Map<string, CountRow[]>();
	for (const r of rows)
		found.set(keyOf(r), [...(found.get(keyOf(r)) ?? []), r]);
	return [...found.values()].map((same) => {
		const counted = same.flatMap((r) => r.counted ?? []);
		return {
			...same[0]!,
			expected: sumOf(same.map((r) => r.expected)),
			counted: counted.length ? sumOf(counted) : null,
			rows: same,
		};
	});
}

/// A counted line with a difference, in any of its rows.
export const differs = (line: CountLine) =>
	line.counted != null &&
	(Number(line.difference) !== 0 ||
		line.rows.some(
			(r) => r.counted != null && Number(r.counted) !== Number(r.expected)
		));

/// Whether closing books anything for the line.
export const isBooked = (line: CountLine) =>
	line.rows.some((r) => Number(r.correction) !== 0);

/// The rows of a line as cards on phones; the element around needs `ws-touch`.
export const cards = {
	table: 'max-sm:block max-sm:min-w-0 max-sm:[&>tbody]:block',
	head: 'max-sm:sr-only',
	row: 'max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:py-2 max-sm:border-b max-sm:border-line max-sm:*:border-b-0',
	td: 'max-sm:block max-sm:py-1',
};
