import { computed } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { graphql } from '@wirestock/api-types';
import { useContextStore } from '../stores/context';
import { useSessionStore } from '../stores/session';
import { gql } from './graphql';
import { meDocument } from './me';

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

/// Whether the user owns the space: privately, or as owner/admin of its
/// organisation. Only the owner deletes it.
export function ownsSpace(
	space: { owner: { kind: string; id: string } },
	me: {
		id: string;
		organizations: { role: string; organization: { id: string } }[];
	}
) {
	if (space.owner.kind === 'user') return space.owner.id === me.id;
	return me.organizations.some(
		(m) => m.organization.id === space.owner.id && m.role !== 'member'
	);
}

/// Whether the chosen context may create a space: plain organisation members
/// cannot, and in WireCloud a personal space needs private access (`noPrivate`).
export function useCanCreateSpace() {
	const context = useContextStore();
	const session = useSessionStore();
	const { data: me, error: meError } = useQuery({
		queryKey: ['me'],
		queryFn: () => gql(meDocument),
	});
	const noPrivate = computed(
		() =>
			session.wirecloud &&
			context.current.kind === 'personal' &&
			me.value?.me.privateAccess === false
	);
	// In WireCloud, only once `me` says so: no form that vanishes again.
	const canCreate = computed(() =>
		context.current.kind === 'personal'
			? !session.wirecloud || me.value?.me.privateAccess === true
			: ['owner', 'admin'].includes(context.current.role)
	);
	return { me, meError, noPrivate, canCreate };
}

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
			lockedModules
			pausedModules
			canSeePrices
			hasSuppliers
			hasOrders
			hasProjects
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
