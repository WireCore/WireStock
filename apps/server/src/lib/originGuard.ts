import type { FastifyReply, FastifyRequest } from 'fastify';
import { ErrorCodes } from '../utils/ErrorCodes.js';
import { env } from './env.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

const originOf = (request: FastifyRequest) =>
	request.headers.origin ?? URL.parse(request.headers.referer ?? '')?.origin;

/// CSRF guard: a state-changing request with a session cookie to `/api/v1`
/// or `/graphql` must come from the web app (`PUBLIC_URL`). Bearer clients
/// skip it; `/api/auth` is checked by better-auth's own origin check.
/// Answers itself: mercurius' error handler would turn a throw into INTERNAL.
export async function originGuard(
	request: FastifyRequest,
	reply: FastifyReply
) {
	if (
		!SAFE_METHODS.has(request.method) &&
		/^\/(api\/v1\/|graphql)/.test(request.url) &&
		/session_token=/.test(request.headers.cookie ?? '') &&
		!/^Bearer /i.test(request.headers.authorization ?? '') &&
		originOf(request) !== new URL(env.PUBLIC_URL).origin
	) {
		return reply
			.status(403)
			.send({ code: ErrorCodes.FORBIDDEN, reason: 'ORIGIN' });
	}
}
