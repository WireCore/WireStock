import { graphql } from '@wirestock/api-types';

export const auditLogQuery = graphql(`
	query AuditLog($spaceId: ID!, $filter: AuditFilter, $cursor: String) {
		auditLog(spaceId: $spaceId, filter: $filter, cursor: $cursor) {
			cursor
			since
			people {
				id
				name
			}
			entries {
				id
				at
				personId
				person
				changed
				what
			}
		}
	}
`);
