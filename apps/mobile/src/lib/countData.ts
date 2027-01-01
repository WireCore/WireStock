import type { ResultOf } from '@graphql-typed-document-node/core';
import { graphql } from '@wirestock/api-types';
import { gqlWithin } from './api';
import { countsKey } from './context';
import { readableCopy, writeCounts } from './copy';
import { queryClient } from './queryClient';

const TIMEOUT_MS = 60_000;

export const countLineFragment = graphql(`
	fragment CountedLine on CountLine {
		id
		product {
			id
			name
			baseUnit
		}
		location {
			id
			name
		}
		expected
		counted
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
`);

export const countsDocument = graphql(`
	query AppCounts($spaceId: ID!) {
		countSessions(spaceId: $spaceId, openOnly: true) {
			id
			name
			status
			revision
			locationIds
			lines(countedOnly: true) {
				...CountedLine
			}
		}
	}
`);

export const countLineDocument = graphql(`
	mutation AppCountLine($input: CountLineInput!) {
		countLine(input: $input) {
			...CountedLine
		}
	}
`);

export const submitCountDocument = graphql(`
	mutation AppSubmitCount($id: ID!, $revision: Int!) {
		submitCount(id: $id, revision: $revision) {
			id
			status
			revision
		}
	}
`);

/// An open stock count. Its lines are the counted ones: what is still open
/// follows from the stock the app shows (`shownCount`).
export type CountSession = Omit<Session, 'lines'> & { lines: CountLine[] };
type Session = ResultOf<typeof countsDocument>['countSessions'][number];
type Line = Session['lines'][number];
type LineRow = Line['rows'][number];
export type CountLine = Omit<Line, 'rows'> & {
	/// A count that an app before 0.4 stored tells of no batches.
	rows: (Omit<LineRow, 'lot'> & Partial<Pick<LineRow, 'lot'>>)[];
};

let stored = 0;

/// The open counts of a space. Asks again when an answer about a count came in
/// meanwhile, which the older one would undo.
export async function fetchCounts(spaceId: string): Promise<CountSession[]> {
	for (;;) {
		const before = stored;
		const { countSessions } = await gqlWithin(TIMEOUT_MS, countsDocument, {
			spaceId,
		});
		if (before === stored) return countSessions;
	}
}

/// Changes a count where the screens read it.
function change(
	spaceId: string,
	id: string,
	next: (count: CountSession) => CountSession
) {
	stored++;
	const changed = (counts: CountSession[]) =>
		counts.map((c) => (c.id === id ? next(c) : c));
	const copy = readableCopy(spaceId);
	if (copy?.counts) writeCounts(spaceId, changed(copy.counts));
	queryClient.setQueryData<CountSession[]>(
		countsKey(spaceId),
		(counts) => counts && changed(counts)
	);
}

/// Puts the line of an answer into its count.
export const storeLine = (spaceId: string, countId: string, line: CountLine) =>
	change(spaceId, countId, (count) => ({
		...count,
		lines: [...count.lines.filter((l) => l.id !== line.id), line],
	}));

export const storeStatus = (
	spaceId: string,
	{ id, ...status }: Pick<CountSession, 'id' | 'status' | 'revision'>
) => change(spaceId, id, (count) => ({ ...count, ...status }));
