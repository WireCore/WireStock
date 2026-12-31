import type { Prisma } from '../../generated/prisma/client.js';
import * as ProjectService from '../../services/ProjectService.js';
import type { Context } from '../context.js';
import { requireUser, withHttpErrors } from '../errors.js';
import { assertProductRole } from '../policies/product.policy.js';
import { assertProject, assertProjects } from '../policies/project.policy.js';

type InSpace = { spaceId: string };
type One = InSpace & { id: string };
type Page = { take: number; skip: number };

export const projectResolvers = {
	Project: {
		lastWithdrawalAt: (
			project: Prisma.ProjectGetPayload<object>,
			_: unknown,
			ctx: Context
		) => ctx.loaders.lastWithdrawal.load(project),
	},
	ProjectWithdrawal: {
		user: ({ userId, name }: { userId: string; name: string }) => ({
			id: userId,
			name,
		}),
	},
	ProjectPart: {
		lot: ({ lotId }: { lotId: string | null }, _: unknown, ctx: Context) =>
			lotId ? ctx.loaders.lots.load(lotId) : null,
	},
	Space: {
		hasProjects: ({ id }: { id: string }) => ProjectService.isUsedIn(id),
	},
	Query: {
		projects: async (
			_: unknown,
			{
				spaceId,
				...args
			}: InSpace & Parameters<typeof ProjectService.listProjects>[2],
			ctx: Context
		) => {
			const { id: userId } = await requireUser(ctx);
			const ownerKey = await assertProjects(ctx, spaceId, 'viewer');
			return withHttpErrors(
				ProjectService.listProjects(ownerKey, { userId, spaceId }, args)
			);
		},
		project: async (_: unknown, { spaceId, id }: One, ctx: Context) => {
			await requireUser(ctx);
			return (await assertProject(ctx, spaceId, id, 'viewer')).project;
		},
		projectMaterial: async (
			_: unknown,
			{ spaceId, id, ...page }: One & Page,
			ctx: Context
		) => {
			await requireUser(ctx);
			const { spaceIds } = await assertProject(
				ctx,
				spaceId,
				id,
				'viewer'
			);
			return withHttpErrors(
				(async () => ({
					...(await ProjectService.material(id, spaceIds, page)),
					elsewhere: await ProjectService.moreElsewhere(id, spaceIds),
				}))()
			);
		},
		projectParts: async (
			_: unknown,
			{ spaceId, id, ...args }: One & { productId: string },
			ctx: Context
		) => {
			await requireUser(ctx);
			const { spaceIds } = await assertProject(
				ctx,
				spaceId,
				id,
				'viewer'
			);
			const product = await assertProductRole(
				ctx,
				spaceId,
				args.productId,
				'viewer'
			);
			const parts = await ProjectService.partsOut(
				ctx.prisma,
				id,
				product.id,
				spaceIds
			);
			const spaces = await ctx.prisma.space.findMany({
				where: { id: { in: parts.map((p) => p.spaceId) } },
				select: { id: true, name: true },
			});
			return parts.map((p) => ({
				...p,
				space: spaces.find((s) => s.id === p.spaceId),
			}));
		},
		projectDevices: async (
			_: unknown,
			{ spaceId, id, take }: One & { take: number },
			ctx: Context
		) => {
			await requireUser(ctx);
			const { spaceIds } = await assertProject(
				ctx,
				spaceId,
				id,
				'viewer'
			);
			return withHttpErrors(
				ProjectService.devicesOut(id, spaceIds, take)
			);
		},
	},
	Mutation: {
		createProject: async (
			_: unknown,
			{
				spaceId,
				input,
			}: InSpace & {
				input: Parameters<typeof ProjectService.createProject>[2];
			},
			ctx: Context
		) => {
			const { id: userId } = await requireUser(ctx);
			const ownerKey = await assertProjects(ctx, spaceId, 'member');
			return withHttpErrors(
				ProjectService.createProject(
					{ userId, spaceId },
					ownerKey,
					input
				)
			);
		},
		updateProject: async (
			_: unknown,
			{
				spaceId,
				id,
				input,
			}: One & {
				input: Parameters<typeof ProjectService.updateProject>[3];
			},
			ctx: Context
		) => {
			const { id: userId } = await requireUser(ctx);
			const { ownerKey } = await assertProject(
				ctx,
				spaceId,
				id,
				'member'
			);
			return withHttpErrors(
				ProjectService.updateProject(
					{ userId, spaceId },
					ownerKey,
					id,
					input
				)
			);
		},
		setProjectClosed: async (
			_: unknown,
			{
				spaceId,
				id,
				...args
			}: One & Parameters<typeof ProjectService.setClosed>[3],
			ctx: Context
		) => {
			const { id: userId } = await requireUser(ctx);
			const { ownerKey } = await assertProject(
				ctx,
				spaceId,
				id,
				'member'
			);
			return withHttpErrors(
				ProjectService.setClosed(
					{ userId, spaceId },
					ownerKey,
					id,
					args
				)
			);
		},
		deleteProject: async (
			_: unknown,
			{ spaceId, id, revision }: One & { revision: number },
			ctx: Context
		) => {
			const { id: userId } = await requireUser(ctx);
			const { ownerKey } = await assertProject(
				ctx,
				spaceId,
				id,
				'manager'
			);
			return withHttpErrors(
				ProjectService.deleteProject(
					{ userId, spaceId },
					ownerKey,
					id,
					revision
				)
			);
		},
	},
};
