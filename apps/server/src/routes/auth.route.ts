import type { FastifyInstance } from 'fastify';
import { auth, sessionOf } from '../lib/auth.js';
import { env } from '../lib/env.js';
import { assertRateLimit } from '../lib/rateLimits.js';
import { inRegistration } from '../services/InstanceService.js';

const PER_ADDRESS =
	/^\/api\/auth\/(sign-in|sign-up|request-password-reset|reset-password)\b/;

/// better-auth answers everything under /api/auth itself; this passes the
/// request through and wraps the sign-up in the registration transaction.
export function registerAuthRoutes(app: FastifyInstance): void {
	app.route<{ Params: { '*': string } }>({
		method: ['GET', 'POST'],
		url: '/api/auth/*',
		async handler(request, reply) {
			const url = new URL(request.url, env.PUBLIC_URL);
			// The routed path, decoded: `sign%2Din` must not skip the checks.
			const path = `/api/auth/${request.params['*']}`;
			const headers = new Headers();
			for (const [key, value] of Object.entries(request.headers)) {
				if (value) headers.append(key, value.toString());
			}
			// better-auth's rate limit and sessions key on this header: the
			// address Fastify resolved (`TRUST_PROXY`), never one the client sent.
			headers.set('x-forwarded-for', request.ip);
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
			const response =
				request.method === 'POST' && path === '/api/auth/sign-up/email'
					? await inRegistration(request.body, () =>
							auth.handler(req)
						)
					: await auth.handler(req);

			reply.status(response.status);
			response.headers.forEach((value, key) => {
				// Several cookies would be joined into one header here.
				if (key !== 'set-cookie') reply.header(key, value);
			});
			const cookies = response.headers.getSetCookie();
			if (cookies.length > 0) reply.header('set-cookie', cookies);
			return reply.send(response.body ? await response.text() : null);
		},
	});
}
