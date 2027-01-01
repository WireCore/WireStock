import type { ResultOf } from '@graphql-typed-document-node/core';
import { graphql } from '@wirestock/api-types';
import { gql } from './api';
import { assigneesKey } from './context';

export const assignmentFragment = graphql(`
	fragment DeviceAssignment on Assignment {
		id
		spaceId
		lot {
			id
			code
			expiresOn
		}
		product {
			id
			name
			baseUnit
			imageUrl
			tracking
		}
		person {
			userId
			name
		}
		dueOn
		note
		project {
			id
			name
			number
		}
		issuedAt
		returnedAt
		from {
			id
			name
		}
		updatedAt
	}
`);

export const issueDeviceDocument = graphql(`
	mutation AppIssueDevice($input: IssueDeviceInput!) {
		issueDevice(input: $input) {
			...DeviceAssignment
		}
	}
`);

export const returnDeviceDocument = graphql(`
	mutation AppReturnDevice($input: ReturnDeviceInput!) {
		returnDevice(input: $input) {
			...DeviceAssignment
		}
	}
`);

/// What only the server knows of a device: whether it is in another space, and
/// who had it last.
export const deviceDocument = graphql(`
	query AppDevice($spaceId: ID!, $lotId: ID!) {
		device(spaceId: $spaceId, lotId: $lotId) {
			status
			lot {
				id
				code
				kind
				expiresOn
			}
			product {
				id
				name
				baseUnit
				imageUrl
				tracking
			}
			stockItem {
				...StockRow
				spaceId
			}
			assignment {
				...DeviceAssignment
			}
		}
		lotTrace(spaceId: $spaceId, lotId: $lotId) {
			steps {
				movement {
					type
					occurredAt
					assignment {
						person {
							name
						}
					}
				}
			}
		}
	}
`);

export const assignmentsDocument = graphql(`
	query AppAssignments($spaceId: ID!) {
		assignments(spaceId: $spaceId, take: 1000) {
			assignments {
				...DeviceAssignment
			}
		}
	}
`);

export const assigneesDocument = graphql(`
	query AppAssignees($spaceId: ID!) {
		assignees(spaceId: $spaceId) {
			userId
			name
		}
	}
`);

export type DeviceAnswer = ResultOf<typeof deviceDocument>;
/// A device that is out, as the server tells it.
export type Assignment = ResultOf<
	typeof assignmentsDocument
>['assignments']['assignments'][number];

/// The accounts with access to the space. Kept on the phone, as a device may be
/// handed out where there is no network.
export const assigneesQuery = (spaceId: string) => ({
	queryKey: assigneesKey(spaceId),
	queryFn: async () => (await gql(assigneesDocument, { spaceId })).assignees,
});
