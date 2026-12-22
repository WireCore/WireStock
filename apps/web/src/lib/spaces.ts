import { computed } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { graphql } from '@wirestock/api-types';
import { useContextStore } from '../stores/context';
import { gql } from './graphql';

export const spacesQuery = graphql(`
	query Spaces($organizationId: ID) {
		spaces(organizationId: $organizationId) {
			id
			name
			mode
			modules
			timezone
			owner {
				kind
				id
				name
			}
			myRole
			readOnlyReason
		}
	}
`);

/// The role for write controls: a read-only space (suspended organisation,
/// no private access) counts as viewer; the server refuses writes there.
export const effectiveRole = (space: {
	myRole: string;
	readOnlyReason?: string | null;
}) => (space.readOnlyReason ? 'viewer' : space.myRole);

/// The spaces of the chosen context (personal or one organisation).
export function useContextSpaces() {
	const context = useContextStore();
	const organizationId = computed(() =>
		context.current.kind === 'organization' ? context.current.id : undefined
	);
	const query = useQuery({
		queryKey: computed(() => ['spaces', organizationId.value ?? null]),
		queryFn: () =>
			gql(spacesQuery, { organizationId: organizationId.value }),
	});
	return { organizationId, ...query };
}

export const spaceQuery = graphql(`
	query Space($id: ID!) {
		space(id: $id) {
			id
			name
			mode
			modules
			timezone
			owner {
				kind
				id
				name
			}
			myRole
			readOnlyReason
		}
	}
`);

export const createSpaceMutation = graphql(`
	mutation CreateSpace($input: CreateSpaceInput!) {
		createSpace(input: $input) {
			id
		}
	}
`);

export const updateSpaceMutation = graphql(`
	mutation UpdateSpace($id: ID!, $input: UpdateSpaceInput!) {
		updateSpace(id: $id, input: $input) {
			id
		}
	}
`);

export const deleteSpaceMutation = graphql(`
	mutation DeleteSpace($id: ID!) {
		deleteSpace(id: $id)
	}
`);

export const spaceGrantsQuery = graphql(`
	query SpaceGrants($spaceId: ID!) {
		spaceGrants(spaceId: $spaceId) {
			id
			role
			user {
				id
				name
				email
			}
			team {
				id
				name
			}
		}
	}
`);

export const spaceInvitesQuery = graphql(`
	query SpaceInvites($spaceId: ID!) {
		spaceInvites(spaceId: $spaceId) {
			id
			email
			role
			expiresAt
			link
		}
	}
`);

export const shareSpaceMutation = graphql(`
	mutation ShareSpace($spaceId: ID!, $input: ShareSpaceInput!) {
		shareSpace(spaceId: $spaceId, input: $input) {
			grant {
				id
			}
			invite {
				id
				link
			}
		}
	}
`);

export const updateSpaceGrantMutation = graphql(`
	mutation UpdateSpaceGrant($id: ID!, $role: SpaceRole!) {
		updateSpaceGrant(id: $id, role: $role) {
			id
		}
	}
`);

export const revokeSpaceGrantMutation = graphql(`
	mutation RevokeSpaceGrant($id: ID!) {
		revokeSpaceGrant(id: $id)
	}
`);

export const revokeSpaceInviteMutation = graphql(`
	mutation RevokeSpaceInvite($id: ID!) {
		revokeSpaceInvite(id: $id)
	}
`);
