import type { ResultOf } from '@graphql-typed-document-node/core';
import { graphql } from '@wirestock/api-types';
import { i18n } from '../i18n';
import { dayText } from './lots';

/// Who has a device, with all the return dialog needs.
export const assignmentFields = graphql(`
	fragment AssignmentFields on Assignment {
		id
		spaceId
		lot {
			id
			code
			kind
		}
		product {
			id
			name
		}
		person {
			userId
			name
		}
		dueOn
		overdueDays
		note
		project {
			id
			name
			number
		}
		issuedAt
		from {
			id
		}
	}
`);
export type AssignmentRow = ResultOf<typeof assignmentFields>;

export const assignmentsQuery = graphql(`
	query Assignments($spaceId: ID!, $search: String, $take: Int) {
		assignments(spaceId: $spaceId, search: $search, take: $take) {
			assignments {
				...AssignmentFields
			}
			hasMore
		}
	}
`);

/// How many are out and overdue, for the tab.
export const assignmentCountsQuery = graphql(`
	query AssignmentCounts($spaceId: ID!) {
		assignments(spaceId: $spaceId, take: 1) {
			open
			overdue
		}
	}
`);

export const assignmentPersonsQuery = graphql(`
	query AssignmentPersons($spaceId: ID!, $search: String, $take: Int) {
		assignmentPersons(spaceId: $spaceId, search: $search, take: $take) {
			persons {
				key
				person {
					userId
					name
				}
				assignments {
					...AssignmentFields
				}
			}
			hasMore
		}
	}
`);

/// Who a device can be handed out to.
export const assigneesQuery = graphql(`
	query Assignees($spaceId: ID!) {
		assignees(spaceId: $spaceId) {
			userId
			name
		}
	}
`);

export const issueDeviceMutation = graphql(`
	mutation IssueDevice($input: IssueDeviceInput!) {
		issueDevice(input: $input) {
			...AssignmentFields
		}
	}
`);

export const returnDeviceMutation = graphql(`
	mutation ReturnDevice($input: ReturnDeviceInput!) {
		returnDevice(input: $input) {
			id
		}
	}
`);

/// "seit 3 Tagen fällig", the date, or "ohne Datum".
export function dueText({
	dueOn,
	overdueDays,
}: Pick<AssignmentRow, 'dueOn' | 'overdueDays'>): string {
	const { t } = i18n.global;
	if (overdueDays) return t('assignments.overdue', overdueDays);
	return dueOn ? dayText(dueOn) : t('assignments.noDate');
}

/// The same person however case and spaces are written, as on the server.
export const sameName = (a: string, b: string) => {
	const key = (name: string) =>
		name.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
	return key(a) === key(b);
};

/// All that a booking of a device changes on the screen.
export const BOOKED = ['stock', 'movements', 'shopping', 'counts', 'lots'];
