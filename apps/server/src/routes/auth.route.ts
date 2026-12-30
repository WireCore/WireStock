import type { FastifyInstance, FastifyReply } from 'fastify';
import { auth, sessionOf } from '../lib/auth.js';
import { env } from '../lib/env.js';
import { assertRateLimit } from '../lib/rateLimits.js';
import { inOrgChange, ORG_CHANGE } from '../services/AccessAudit.js';
import { inRegistration } from '../services/InstanceService.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';
import { loginWithError, ssoAttempt } from '../wirecloud/provider.js';

const PER_ADDRESS =
	/^\/api\/auth\/(sign-in|sign-up|request-password-reset|reset-password)\b/;

/// Own accounts, passwords, second factors and invitations: in `wirecloud`
/// mode WireCloud does all of it.
const LOCAL_ONLY =
	/^\/api\/auth\/(sign-in\/email|sign-up\/|request-password-reset|reset-password|two-factor\/|passkey\/|organization\/invite-member)/;
/// The authorization server for chat clients: `mcp.route.ts` lets through what
/// it needs and serves the metadata; the rest stays closed.
const CHAT_CLIENTS = /^\/api\/auth\/((admin\/)?oauth2|\.well-known)\//;
const SSO_CALLBACK = /^\/api\/auth\/sso\/callback\b/;

/// The decoded path of `url`, or null when it differs from the routed one
/// (dot segments, `%2e%2e`, backslashes) or hides a slash (`%2F`, `%5C`).
function canonicalPath(url: URL, routed: string): string | null {
	if (/%2f|%5c/i.test(url.pathname)) return null;
	try {
		const path = decodeURIComponent(url.pathname);
		return path === `/api/auth/${routed}` ? path : null;
	} catch {
		return null;
	}
}

/// The plugin's error redirects of the SSO callback go to the web login as
/// `sso_error`; an existing account with the same e-mail is `email_conflict`.
function ssoErrorRedirect(
	response: Response,
	log: (code: string) => void
): void {
	const location = response.headers.get('location');
	const error =
		location &&
		URL.parse(location, env.PUBLIC_URL)?.searchParams.get('error');
	if (!error) return;
	// better-auth: the e-mail exists and implicit linking is off.
	const conflict = error === 'account not linked';
	if (conflict) log(ErrorCodes.WIRECLOUD_EMAIL_CONFLICT);
	response.headers.set(
		'location',
		loginWithError(conflict ? 'email_conflict' : error)
	);
}

/// Sends an answer of better-auth.
export async function relay(reply: FastifyReply, response: Response) {
	reply.status(response.status);
	response.headers.forEach((value, key) => {
		// Several cookies would be joined into one header here.
		if (key !== 'set-cookie') reply.header(key, value);
	});
	const cookies = response.headers.getSetCookie();
	if (cookies.length > 0) reply.header('set-cookie', cookies);
	return reply.send(response.body ? await response.text() : null);
}

/// better-auth answers everything under /api/auth itself; this passes the
/// request through and wraps the sign-up in the registration transaction.
export function registerAuthRoutes(app: FastifyInstance): void {
	app.route<{ Params: { '*': string } }>({
		method: ['GET', 'POST'],
		url: '/api/auth/*',
		async handler(request, reply) {
			const url = new URL(request.url, env.PUBLIC_URL);
			// better-auth sees `url.pathname`, where `..` and `./` are resolved:
			// only a canonical path passes, so every check below sees what
			// better-auth sees (decoded: `sign%2Din` must not skip them).
			const path = canonicalPath(url, request.params['*']);
			if (!path || CHAT_CLIENTS.test(path)) {
				throw new HttpError(404, ErrorCodes.NOT_FOUND);
			}
			const headers = new Headers();
			for (const [key, value] of Object.entries(request.headers)) {
				if (value) headers.append(key, value.toString());
			}
			// better-auth's rate limit and sessions key on this header: the
			// address Fastify resolved (`TRUST_PROXY`), never one the client sent.
			headers.set('x-forwarded-for', request.ip);
			if (env.AUTH_MODE === 'wirecloud' && LOCAL_ONLY.test(path)) {
				throw new HttpError(403, ErrorCodes.FORBIDDEN, 'WIRECLOUD');
			}
			if (request.method === 'POST' && PER_ADDRESS.test(path)) {
				await assertRateLimit(request, 'auth');
			}
			if (path === '/api/auth/organization/invite-member') {
				const session = await sessionOf(headers);
				await assertRateLimit(request, 'invite', session?.user.id);
			}
			const req = new Request(url, {
				method: request.method,
				headers,
				body: request.body ? JSON.stringify(request.body) : undefined,
			});
			let response: Response;
			if (
				request.method === 'POST' &&
				path === '/api/auth/sign-up/email'
			) {
				response = await inRegistration(request.body, () =>
					auth.handler(req)
				);
			} else if (SSO_CALLBACK.test(path)) {
				response = await ssoAttempt.run({}, () => auth.handler(req));
				ssoErrorRedirect(response, (code) =>
					request.log.warn({ code }, 'wirecloud sign-in refused')
				);
			} else {
				const session =
					request.method === 'POST' &&
					ORG_CHANGE.test(path) &&
					(await sessionOf(headers));
				response = session
					? await inOrgChange(request.body, session, () =>
							auth.handler(req)
						)
					: await auth.handler(req);
			}
			return relay(reply, response);
		},
	});
}
