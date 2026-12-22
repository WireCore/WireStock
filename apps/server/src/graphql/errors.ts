import { GraphQLError } from 'graphql';
import { assertTwoFactorSetUp } from '../services/TwoFactorPolicyService.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';
import type { Context, User } from './context.js';

/// A GraphQL error with the stable code in `extensions.code`.
export function gqlError(
	code: ErrorCodes,
	message?: string,
	reason?: string,
	extra?: Record<string, unknown>
): GraphQLError {
	return new GraphQLError(message ?? code, {
		extensions: { code, ...(reason && { reason }), ...extra },
	});
}

/// A stale revision: `extensions.current` is the object as it is now.
export function conflictError(current: unknown): GraphQLError {
	return new GraphQLError(ErrorCodes.CONFLICT, {
		extensions: { code: ErrorCodes.CONFLICT, current },
	});
}

/// Service validation errors (`HttpError`) carry their code to the client.
export const withHttpErrors = <T>(work: Promise<T>) =>
	work.catch((error: unknown) => {
		if (error instanceof HttpError)
			throw gqlError(
				error.code,
				error.message,
				error.reason,
				error.extra
			);
		throw error;
	});

/// The signed-in user (A-AUTH), who has the second factor the instance
/// demands (A-2FA). Every resolver starts with it.
export async function requireUser(ctx: Pick<Context, 'user'>): Promise<User> {
	if (!ctx.user) throw gqlError(ErrorCodes.AUTH);
	try {
		await assertTwoFactorSetUp(ctx.user);
	} catch (error) {
		if (error instanceof HttpError) throw gqlError(error.code);
		throw error;
	}
	return ctx.user;
}
