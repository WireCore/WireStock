import {
	preferencesOf,
	registerToken,
	setPreferences,
	unregisterToken,
} from '../../services/PushService.js';
import type { Context } from '../context.js';
import { requireUser, withHttpErrors } from '../errors.js';

export const pushResolvers = {
	Query: {
		myPushPreferences: async (_: unknown, __: unknown, ctx: Context) =>
			preferencesOf((await requireUser(ctx)).id),
	},
	Mutation: {
		updatePushPreferences: async (
			_: unknown,
			{ input }: { input: Parameters<typeof setPreferences>[1] },
			ctx: Context
		) => setPreferences((await requireUser(ctx)).id, input),
		registerPushToken: async (
			_: unknown,
			{ token }: { token: string },
			ctx: Context
		) => {
			await requireUser(ctx);
			return withHttpErrors(registerToken(ctx.session!.id, token));
		},
		unregisterPushToken: async (_: unknown, __: unknown, ctx: Context) => {
			await requireUser(ctx);
			return unregisterToken(ctx.session!.id);
		},
	},
};
