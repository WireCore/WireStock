import type { Location, LocationType } from '../../generated/prisma/client.js';
import { imageUrl } from '../../services/FileService.js';
import { ownerOfSpace } from '../../services/ProductService.js';
import * as LocationService from '../../services/LocationService.js';
import * as StockService from '../../services/StockService.js';
import type { Context } from '../context.js';
import { requireUser, withHttpErrors } from '../errors.js';
import { assertFileAttachable } from '../policies/file.policy.js';
import { assertLocationRole } from '../policies/location.policy.js';
import { assertSpaceRole } from '../policies/space.policy.js';

type Id = { id: string };

export const locationResolvers = {
	Location: {
		imageUrl: (l: Location) => imageUrl(l.imageFileId),
		labelCode: (l: Location) => l.code,
		parent: async (l: Location, _: unknown, ctx: Context) =>
			l.parentId
				? ((await ctx.loaders.locationsBySpace.load(l.spaceId)).find(
						(x) => x.id === l.parentId
					) ?? null)
				: null,
		children: async (l: Location, _: unknown, ctx: Context) =>
			(await ctx.loaders.locationsBySpace.load(l.spaceId)).filter(
				(x) => x.parentId === l.id
			),
		path: async (l: Location, _: unknown, ctx: Context) => {
			const all = await ctx.loaders.locationsBySpace.load(l.spaceId);
			const path: Location[] = [];
			// A cycle cannot exist (checked on write); the bound is a safety net.
			for (
				let p = all.find((x) => x.id === l.parentId);
				p && path.length < all.length;
				p = all.find((x) => x.id === p?.parentId)
			) {
				path.unshift(p);
			}
			return path;
		},
	},
	Query: {
		locations: async (
			_: unknown,
			{ spaceId }: { spaceId: string },
			ctx: Context
		) => {
			await requireUser(ctx);
			await assertSpaceRole(ctx, spaceId, 'viewer');
			return ctx.loaders.locationsBySpace.load(spaceId);
		},
	},
	Mutation: {
		createLocation: async (
			_: unknown,
			{
				input,
			}: { input: Parameters<typeof LocationService.createLocation>[1] },
			ctx: Context
		) => {
			const user = await requireUser(ctx);
			await assertSpaceRole(ctx, input.spaceId, 'manager');
			return withHttpErrors(
				LocationService.createLocation(user.id, input)
			);
		},
		updateLocation: async (
			_: unknown,
			{
				id,
				input,
			}: {
				id: string;
				input: {
					name?: string | null;
					type?: LocationType | null;
					movable?: boolean | null;
					revision: number;
				};
			},
			ctx: Context
		) => {
			const user = await requireUser(ctx);
			const location = await assertLocationRole(ctx, id, 'manager');
			return withHttpErrors(
				LocationService.updateLocation(user.id, location, input)
			);
		},
		deleteLocation: async (
			_: unknown,
			{ id, revision }: Id & { revision: number },
			ctx: Context
		) => {
			const user = await requireUser(ctx);
			const location = await assertLocationRole(ctx, id, 'manager');
			return withHttpErrors(
				LocationService.deleteLocation(user.id, location, revision)
			);
		},
		setLocationImage: async (
			_: unknown,
			{ id, fileId }: Id & { fileId?: string | null },
			ctx: Context
		) => {
			const user = await requireUser(ctx);
			const location = await assertLocationRole(ctx, id, 'manager');
			// Null removes the photo.
			if (fileId != null) {
				await assertFileAttachable(
					ctx,
					await ownerOfSpace(location.spaceId),
					fileId
				);
			}
			// shortcut: the replaced object stays in S3, delete it with a cleanup job.
			return LocationService.setImage(user.id, location, fileId ?? null);
		},
		moveLocation: async (
			_: unknown,
			{
				input,
			}: {
				input: Id & { movementId: string; toParentId?: string | null };
			},
			ctx: Context
		) => {
			await requireUser(ctx);
			const location = await assertLocationRole(ctx, input.id, 'member');
			return withHttpErrors(
				StockService.moveContainer(ctx, location, input)
			);
		},
	},
};
