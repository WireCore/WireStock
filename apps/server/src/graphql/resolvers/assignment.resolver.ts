import * as AssignmentService from '../../services/AssignmentService.js';
import type { AssignmentRow } from '../../services/AssignmentService.js';
import { peopleOf } from '../../services/SpaceService.js';
import type { Context } from '../context.js';
import { requireUser, withHttpErrors } from '../errors.js';
import { assertLotReadable } from '../policies/lot.policy.js';
import { assertSpaceRole } from '../policies/space.policy.js';

type ListArgs = { spaceId: string; search?: string | null; take: number };

export const assignmentResolvers = {
	Assignment: {
		product: (a: AssignmentRow) => a.lot.product,
		person: async (a: AssignmentRow, _: unknown, ctx: Context) => ({
			userId: a.userId,
			name:
				a.userId &&
				a.returnedAt &&
				!(await ctx.loaders.userNames.load(a.userId)).name
					? ''
					: a.personName,
		}),
		overdueDays: (a: AssignmentRow) => AssignmentService.overdueDays(a),
		from: ({ issued: { fromLocation } }: AssignmentRow) =>
			fromLocation?.deletedAt ? null : fromLocation,
	},
	AssignmentPerson: {
		person: ({ assignments: [a] }: { assignments: AssignmentRow[] }) => ({
			userId: a!.userId,
			name: a!.personName,
		}),
	},
	Query: {
		assignments: async (_: unknown, args: ListArgs, ctx: Context) => {
			await requireUser(ctx);
			await assertSpaceRole(ctx, args.spaceId, 'viewer');
			return withHttpErrors(
				AssignmentService.listAssignments(args.spaceId, args)
			);
		},
		assignmentPersons: async (_: unknown, args: ListArgs, ctx: Context) => {
			await requireUser(ctx);
			await assertSpaceRole(ctx, args.spaceId, 'viewer');
			return withHttpErrors(
				AssignmentService.listPersons(args.spaceId, args)
			);
		},
		assignees: async (
			_: unknown,
			{ spaceId }: { spaceId: string },
			ctx: Context
		) => {
			await requireUser(ctx);
			await assertSpaceRole(ctx, spaceId, 'member', true);
			return (await peopleOf(ctx.prisma, spaceId)).map(
				({ id: userId, name }) => ({ userId, name })
			);
		},
	},
	Mutation: {
		issueDevice: async (
			_: unknown,
			{
				input,
			}: { input: Parameters<typeof AssignmentService.issueDevice>[1] },
			ctx: Context
		) => {
			const { id } = await requireUser(ctx);
			await assertSpaceRole(ctx, input.spaceId, 'member');
			await assertLotReadable(ctx, input.spaceId, input.lotId);
			return withHttpErrors(AssignmentService.issueDevice(id, input));
		},
		returnDevice: async (
			_: unknown,
			{
				input,
			}: { input: Parameters<typeof AssignmentService.returnDevice>[1] },
			ctx: Context
		) => {
			const { id } = await requireUser(ctx);
			await assertSpaceRole(ctx, input.spaceId, 'member');
			return withHttpErrors(AssignmentService.returnDevice(id, input));
		},
	},
};
