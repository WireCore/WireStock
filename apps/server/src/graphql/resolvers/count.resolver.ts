import type { CountEntry } from '../../generated/prisma/client.js';
import { fileLocale } from '../../routes/export.route.js';
import * as CountService from '../../services/CountService.js';
import type { Context } from '../context.js';
import { requireUser, withHttpErrors } from '../errors.js';
import { assertCountRole } from '../policies/count.policy.js';
import { assertCountedProductRole } from '../policies/product.policy.js';
import { assertSpaceRole } from '../policies/space.policy.js';

type InSpace = { spaceId: string };
type Session = CountService.ShownCount;
type Step = { id: string; revision: number };

const person = (id: string | null, ctx: Context) =>
	id && ctx.loaders.userNames.load(id);

export const countResolvers = {
	CountSession: {
		startedBy: (s: Session, _: unknown, ctx: Context) =>
			person(s.startedById, ctx),
		submittedBy: (s: Session, _: unknown, ctx: Context) =>
			person(s.submittedById, ctx),
		closedBy: (s: Session, _: unknown, ctx: Context) =>
			person(s.closedById, ctx),
		countedBy: (s: Session, _: unknown, ctx: Context) =>
			ctx.loaders.userNames.loadMany(s.countedByIds),
	},
	CountRow: {
		lot: (r: { lotId?: string | null }, _: unknown, ctx: Context) =>
			r.lotId ? ctx.loaders.lots.load(r.lotId) : null,
	},
	CountEntry: {
		user: (e: CountEntry, _: unknown, ctx: Context) =>
			person(e.userId, ctx),
	},
	Query: {
		countSessions: async (
			_: unknown,
			{ spaceId, openOnly }: InSpace & { openOnly?: boolean | null },
			ctx: Context
		) => {
			const user = await requireUser(ctx);
			await assertSpaceRole(ctx, spaceId, 'viewer');
			return CountService.listCounts(
				spaceId,
				openOnly ?? false,
				fileLocale(user)
			);
		},
		countSession: async (
			_: unknown,
			{ id }: { id: string },
			ctx: Context
		) => {
			const user = await requireUser(ctx);
			await assertCountRole(ctx, id, 'viewer');
			return CountService.getCount(id, fileLocale(user));
		},
	},
	Mutation: {
		startCount: async (
			_: unknown,
			args: InSpace & { id: string; locationIds: string[] },
			ctx: Context
		) => {
			const user = await requireUser(ctx);
			await assertSpaceRole(ctx, args.spaceId, 'manager');
			return withHttpErrors(
				CountService.startCount(user.id, args, fileLocale(user))
			);
		},
		countLine: async (
			_: unknown,
			{ input }: { input: CountService.CountInput },
			ctx: Context
		) => {
			const user = await requireUser(ctx);
			const { spaceId } = await assertCountRole(
				ctx,
				input.countId,
				'member'
			);
			await assertCountedProductRole(ctx, spaceId, input.productId);
			return withHttpErrors(
				CountService.countLine(user.id, spaceId, input)
			);
		},
		submitCount: async (
			_: unknown,
			{ id, revision }: Step,
			ctx: Context
		) => {
			const user = await requireUser(ctx);
			const session = await assertCountRole(ctx, id, 'member');
			return withHttpErrors(
				CountService.submitCount(
					user.id,
					session,
					revision,
					fileLocale(user)
				)
			);
		},
		reopenCount: async (
			_: unknown,
			{ id, revision }: Step,
			ctx: Context
		) => {
			const user = await requireUser(ctx);
			const session = await assertCountRole(ctx, id, 'manager');
			return withHttpErrors(
				CountService.reopenCount(
					user.id,
					session,
					revision,
					fileLocale(user)
				)
			);
		},
		closeCount: async (
			_: unknown,
			{ id, revision }: Step,
			ctx: Context
		) => {
			const user = await requireUser(ctx);
			const session = await assertCountRole(ctx, id, 'manager');
			return withHttpErrors(
				CountService.closeCount(
					user.id,
					session,
					revision,
					fileLocale(user)
				)
			);
		},
		cancelCount: async (
			_: unknown,
			{ id, revision }: Step,
			ctx: Context
		) => {
			const user = await requireUser(ctx);
			const session = await assertCountRole(ctx, id, 'manager');
			return withHttpErrors(
				CountService.cancelCount(
					user.id,
					session,
					revision,
					fileLocale(user)
				)
			);
		},
	},
};
