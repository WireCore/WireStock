import type { FastifyReply, FastifyRequest } from 'fastify';
import { ErrorCodes } from '../utils/ErrorCodes.js';
import { env } from './env.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

const originOf = (request: FastifyRequest) =>
	request.headers.origin ?? URL.parse(request.headers.referer ?? '')?.origin;

/// CSRF guard: every state-changing request with a session cookie must come
/// from the web app (`PUBLIC_URL`), unknown routes included. Only clients
/// without the cookie (bearer) skip it; a bearer next to the cookie does not,
/// better-auth falls back to the cookie when the bearer is invalid. Routes
/// under `/api/auth/` are checked by better-auth's own origin check; matched
/// on the routed path, as the raw URL may be percent-encoded.
/// Answers itself: mercurius' error handler would turn a throw into INTERNAL.
export async function originGuard(
	request: FastifyRequest,
	reply: FastifyReply
) {
	if (
		!SAFE_METHODS.has(request.method) &&
		/session_token=/.test(request.headers.cookie ?? '') &&
		!request.routeOptions.url?.startsWith('/api/auth/') &&
		originOf(request) !== new URL(env.PUBLIC_URL).origin
	) {
		return reply
			.status(403)
			.send({ code: ErrorCodes.FORBIDDEN, reason: 'ORIGIN' });
	}
}
