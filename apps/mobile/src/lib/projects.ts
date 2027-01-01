import type { ResultOf } from '@graphql-typed-document-node/core';
import {
	keepPreviousData,
	useInfiniteQuery,
	useQuery,
} from '@tanstack/react-query';
import { graphql } from '@wirestock/api-types';
import { useMemo } from 'react';
import { gql } from './api';
import { getAccount } from './auth';
import type { Booking, ProjectName } from './booking';
import { projectKey } from './context';
import { copyProjects, useCopy, type CopyProject } from './copy';
import { syncSpace } from './copySync';
import { storage } from './storage';

/// The most the server gives at once.
const PAGE = 200;

export const projectsDocument = graphql(`
	query AppProjects($spaceId: ID!, $search: String) {
		projects(
			spaceId: $spaceId
			search: $search
			status: [planned, running]
			take: 200
		) {
			projects {
				...CopyProject
			}
		}
	}
`);

export const projectDocument = graphql(`
	query AppProject($spaceId: ID!, $id: ID!) {
		project(spaceId: $spaceId, id: $id) {
			...CopyProject
		}
	}
`);

export const materialDocument = graphql(`
	query AppProjectMaterial(
		$spaceId: ID!
		$id: ID!
		$take: Int!
		$skip: Int!
	) {
		projectMaterial(spaceId: $spaceId, id: $id, take: $take, skip: $skip) {
			material {
				product {
					id
					name
					baseUnit
					imageUrl
					tracking
				}
				gone
				quantity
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

export const partsDocument = graphql(`
	query AppProjectParts($spaceId: ID!, $id: ID!, $productId: ID!) {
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

export type Material = ResultOf<
	typeof materialDocument
>['projectMaterial']['material'][number];
export type ProjectPart = ResultOf<
	typeof partsDocument
>['projectParts'][number];

/// "Neubau Lindenhof, P-118".
export const projectText = ({ name, number }: Omit<ProjectName, 'id'>) =>
	[name, number].filter(Boolean).join(', ');

export const PROJECT_BADGE = {
	planned: 'outline',
	running: 'success',
	closed: 'info',
} as const;

/// The planned and running projects, the newest first, from the copy when there
/// is one; undefined until they are known.
export function useProjects(spaceId: string, search = '', enabled = true) {
	const copy = useCopy(spaceId);
	const version = copy?.version;
	const local = useMemo(
		() =>
			version === undefined
				? undefined
				: // A closed one is only kept for the devices that are out.
					copyProjects(spaceId, search).filter(
						(p) => p.status !== 'closed'
					),
		[version, spaceId, search]
	);
	const query = useQuery({
		queryKey: projectKey(spaceId, 'list', search.trim()),
		queryFn: async () =>
			(
				await gql(projectsDocument, {
					spaceId,
					search: search.trim() || null,
				})
			).projects.projects,
		enabled: enabled && !local,
		placeholderData: keepPreviousData,
	});
	return {
		data: local ?? query.data,
		isError: !local && query.isError,
		isRefetching: copy ? copy.syncing : query.isRefetching,
		refetch: () => void (copy ? syncSpace(spaceId) : query.refetch()),
	};
}

/// A project: from the copy, a closed one from the server.
export function useProject(spaceId: string, id: string) {
	const version = useCopy(spaceId)?.version;
	const local = useMemo(
		() =>
			version === undefined
				? undefined
				: copyProjects(spaceId).find((p) => p.id === id),
		[version, spaceId, id]
	);
	const query = useQuery({
		queryKey: projectKey(spaceId, id),
		queryFn: async (): Promise<CopyProject> =>
			(await gql(projectDocument, { spaceId, id })).project,
		enabled: !local,
	});
	return { data: local ?? query.data, error: local ? null : query.error };
}

/// The material on a project. Not kept on the device: it needs the network.
export function useMaterial(spaceId: string, id: string) {
	return useInfiniteQuery({
		queryKey: projectKey(spaceId, id, 'material'),
		queryFn: async ({ pageParam }) =>
			(
				await gql(materialDocument, {
					spaceId,
					id,
					take: PAGE,
					skip: pageParam,
				})
			).projectMaterial,
		initialPageParam: 0,
		getNextPageParam: (last, pages) =>
			last.hasMore ? pages.length * PAGE : undefined,
	});
}

/// What of a product can come back from a project.
export const useParts = (spaceId: string, id: string, productId: string) =>
	useQuery({
		queryKey: projectKey(spaceId, id, 'parts', productId),
		queryFn: async () =>
			(await gql(partsDocument, { spaceId, id, productId })).projectParts,
	});

/// What a return says of the part it is of: the server takes only the exact one.
export const returnOf = ({
	space,
	lot,
	expiresOn,
	openedOn,
}: ProjectPart): Pick<
	Booking,
	'lotId' | 'lot' | 'expiresOn' | 'openedOn' | 'takenFromSpaceId'
> => ({
	...(lot && {
		lotId: lot.id,
		lot: { kind: lot.kind, code: lot.code, expiresOn: lot.expiresOn },
	}),
	expiresOn,
	openedOn,
	takenFromSpaceId: space.id,
});

const lastKey = (spaceId: string) =>
	`wirestock.project.${getAccount()}.${spaceId}`;

/// Keeps the project of a withdrawal, to offer it for the next one.
export const rememberProject = (spaceId: string, { id }: ProjectName) =>
	storage.setItemSync(lastKey(spaceId), id);

/// The project somebody took material for last on this phone, while it is open.
export const lastProject = <P extends ProjectName>(
	spaceId: string,
	open: P[]
): P | undefined => {
	const id = storage.getItemSync(lastKey(spaceId));
	return open.find((p) => p.id === id);
};
