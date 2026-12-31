import type { ResultOf } from '@graphql-typed-document-node/core';
import { graphql } from '@wirestock/api-types';

export const projectFields = graphql(`
	fragment ProjectFields on Project {
		id
		name
		number
		customer
		note
		status
		revision
		lastWithdrawalAt
	}
`);
export type ProjectRow = ResultOf<typeof projectFields>;
export type ListedProject = ResultOf<
	typeof projectsQuery
>['projects']['projects'][number];
/// What a booking says of its project.
export type ProjectName = Pick<ProjectRow, 'id' | 'name' | 'number'>;

export const projectsQuery = graphql(`
	query Projects(
		$spaceId: ID!
		$search: String
		$status: [ProjectStatus!]
		$take: Int
		$skip: Int
	) {
		projects(
			spaceId: $spaceId
			search: $search
			status: $status
			take: $take
			skip: $skip
		) {
			projects {
				...ProjectFields
				materialValue {
					value
					incomplete
				}
			}
			hasMore
			lastUsed {
				id
				name
				number
			}
		}
	}
`);

export const projectQuery = graphql(`
	query Project($spaceId: ID!, $id: ID!) {
		project(spaceId: $spaceId, id: $id) {
			...ProjectFields
			materialValue {
				value
				incomplete
			}
		}
	}
`);

export const projectMaterialQuery = graphql(`
	query ProjectMaterial($spaceId: ID!, $id: ID!, $take: Int, $skip: Int) {
		projectMaterial(spaceId: $spaceId, id: $id, take: $take, skip: $skip) {
			material {
				product {
					id
					name
					baseUnit
					tracking
				}
				gone
				quantity
				averagePrice
				value
				valueIncomplete
				lastWithdrawal {
					at
					user {
						id
						name
					}
				}
			}
			hasMore
			elsewhere
		}
	}
`);
export type MaterialRow = ResultOf<
	typeof projectMaterialQuery
>['projectMaterial']['material'][number];

export const projectPartsQuery = graphql(`
	query ProjectParts($spaceId: ID!, $id: ID!, $productId: ID!) {
		projectParts(spaceId: $spaceId, id: $id, productId: $productId) {
			space {
				id
				name
			}
			lot {
				id
				code
				kind
				expiresOn
			}
			expiresOn
			openedOn
			quantity
		}
	}
`);

export const projectDevicesQuery = graphql(`
	query ProjectDevices($spaceId: ID!, $id: ID!, $take: Int) {
		projectDevices(spaceId: $spaceId, id: $id, take: $take) {
			assignments {
				...AssignmentFields
			}
			hasMore
			elsewhere
		}
	}
`);

export const createProjectMutation = graphql(`
	mutation CreateProject($spaceId: ID!, $input: CreateProjectInput!) {
		createProject(spaceId: $spaceId, input: $input) {
			...ProjectFields
		}
	}
`);

export const updateProjectMutation = graphql(`
	mutation UpdateProject(
		$spaceId: ID!
		$id: ID!
		$input: UpdateProjectInput!
	) {
		updateProject(spaceId: $spaceId, id: $id, input: $input) {
			...ProjectFields
		}
	}
`);

export const setProjectClosedMutation = graphql(`
	mutation SetProjectClosed(
		$spaceId: ID!
		$id: ID!
		$closed: Boolean!
		$revision: Int!
	) {
		setProjectClosed(
			spaceId: $spaceId
			id: $id
			closed: $closed
			revision: $revision
		) {
			...ProjectFields
		}
	}
`);

export const deleteProjectMutation = graphql(`
	mutation DeleteProject($spaceId: ID!, $id: ID!, $revision: Int!) {
		deleteProject(spaceId: $spaceId, id: $id, revision: $revision)
	}
`);

/// "Neubau Lindenhof, P-118".
export const projectText = ({ name, number }: Omit<ProjectName, 'id'>) =>
	[name, number].filter(Boolean).join(', ');

export const projectRoute = (spaceId: string, projectId: string) => ({
	name: 'space-project',
	params: { id: spaceId, projectId },
});

export const projectBadge = {
	planned: 'outline',
	running: 'success',
	closed: 'info',
} as const;
