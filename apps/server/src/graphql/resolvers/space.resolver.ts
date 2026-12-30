import type { SpaceMode, SpaceRole } from '../../generated/prisma/client.js';
import { assertRateLimit } from '../../lib/rateLimits.js';
import * as SpaceService from '../../services/SpaceService.js';
import { ErrorCodes } from '../../utils/ErrorCodes.js';
import { gaveUp } from '../../utils/gaveUp.js';
import type { Context } from '../context.js';
import { gqlError, requireUser, withHttpErrors } from '../errors.js';
import {
	assertOrgAdmin,
	assertSpaceOwner,
	assertSpaceRole,
	spaceRole,
} from '../policies/space.policy.js';
import {
	assertMayCreatePersonal,
	assertNotSuspended,
	readOnlyReason,
} from '../../wirecloud/writable.js';

/// Errors of the service with their code; CONFLICT when somebody else changed
/// the same rows meanwhile. (Only here: what phones queue has to stay INTERNAL
/// then, so that they send it again.)
const run = <T>(work: Promise<T>) =>
	withHttpErrors(
		work.catch((error: unknown) => {
			throw gaveUp(error) ? gqlError(ErrorCodes.CONFLICT) : error;
		})
	);

/// Managing a grant or invitation is for managers of its space; NOT_FOUND
/// when it does not exist, the policy decides the rest.
async function assertManagerOf(
	ctx: Context,
	model: 'spaceGrant' | 'spaceInvite',
	id: string
) {
	const found = await (model === 'spaceGrant'
		? ctx.prisma.spaceGrant.findUnique({
				where: { id },
				select: { spaceId: true },
			})
		: ctx.prisma.spaceInvite.findUnique({
				where: { id },
				select: { spaceId: true },
			}));
	if (!found) throw gqlError(ErrorCodes.NOT_FOUND);
	await assertSpaceRole(ctx, found.spaceId, 'manager');
	return found.spaceId;
}

type Id = { id: string };

export const spaceResolvers = {
	Space: {
		readOnlyReason: (space: { id: string }, _: unknown, ctx: Context) =>
			readOnlyReason(ctx.prisma, space.id),
	},
	Query: {
		spaces: async (
			_: unknown,
			args: { organizationId?: string | null },
			ctx: Context
		) => {
			const user = await requireUser(ctx);
			// Visibility is part of the query: only spaces the caller has a role in.
			return SpaceService.listSpaces(
				user.id,
				args.organizationId ?? undefined
			);
		},
		space: async (_: unknown, { id }: Id, ctx: Context) => {
			const user = await requireUser(ctx);
			if (!(await spaceRole(ctx, id))) return null;
			return SpaceService.getSpace(user.id, id);
		},
		spaceGrants: async (
			_: unknown,
			{ spaceId }: { spaceId: string },
			ctx: Context
		) => {
			await requireUser(ctx);
			await assertSpaceRole(ctx, spaceId, 'viewer');
			return SpaceService.listGrants(spaceId);
		},
		spaceInvites: async (
			_: unknown,
			{ spaceId }: { spaceId: string },
			ctx: Context
		) => {
			await requireUser(ctx);
			await assertSpaceRole(ctx, spaceId, 'manager', true);
			// The token is stored hashed: a listed invitation has no link.
			const invites = await SpaceService.listInvites(spaceId);
			return invites.map((invite) => ({ ...invite, link: null }));
		},
	},
	Mutation: {
		createSpace: async (
			_: unknown,
			{
				input,
			}: {
				input: {
					name: string;
					mode: SpaceMode;
					organizationId?: string | null;
				};
			},
			ctx: Context
		) => {
			const user = await requireUser(ctx);
			if (input.organizationId) {
				await assertOrgAdmin(ctx, input.organizationId);
				await assertNotSuspended(
					ctx.prisma,
					`o:${input.organizationId}`
				);
			} else {
				await assertMayCreatePersonal(ctx.prisma, user.id);
			}
			return run(SpaceService.createSpace(user.id, input, true));
		},
		updateSpace: async (
			_: unknown,
			{
				id,
				input,
			}: Id & { input: Parameters<typeof SpaceService.updateSpace>[2] },
			ctx: Context
		) => {
			const user = await requireUser(ctx);
			await assertSpaceRole(ctx, id, 'manager');
			return run(SpaceService.updateSpace(user.id, id, input));
		},
		deleteSpace: async (_: unknown, { id }: Id, ctx: Context) => {
			await requireUser(ctx);
			await assertSpaceOwner(ctx, id);
			return run(SpaceService.deleteSpace(id));
		},
		shareSpace: async (
			_: unknown,
			{
				spaceId,
				input,
			}: {
				spaceId: string;
				input: Parameters<typeof SpaceService.shareSpace>[2];
			},
			ctx: Context
		) => {
			const user = await requireUser(ctx);
			await assertSpaceRole(ctx, spaceId, 'manager');
			await run(assertRateLimit(ctx.request, 'invite', user.id));
			return run(SpaceService.shareSpace(user.id, spaceId, input, true));
		},
		updateSpaceGrant: async (
			_: unknown,
			{ id, role }: Id & { role: SpaceRole },
			ctx: Context
		) => {
			const user = await requireUser(ctx);
			const spaceId = await assertManagerOf(ctx, 'spaceGrant', id);
			return run(SpaceService.updateGrant(user.id, spaceId, id, role));
		},
		revokeSpaceGrant: async (_: unknown, { id }: Id, ctx: Context) => {
			const user = await requireUser(ctx);
			const spaceId = await assertManagerOf(ctx, 'spaceGrant', id);
			return run(SpaceService.revokeGrant(user.id, spaceId, id));
		},
		revokeSpaceInvite: async (_: unknown, { id }: Id, ctx: Context) => {
			const user = await requireUser(ctx);
			await assertManagerOf(ctx, 'spaceInvite', id);
			return run(SpaceService.revokeInvite(user.id, id));
		},
	},
};
