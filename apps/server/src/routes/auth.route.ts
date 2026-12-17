import type { FastifyInstance } from 'fastify';
import { auth } from '../lib/auth.js';
import { env } from '../lib/env.js';
import { inRegistration } from '../services/InstanceService.js';

/// better-auth answers everything under /api/auth itself; this passes the
/// request through and wraps the sign-up in the registration transaction.
export function registerAuthRoutes(app: FastifyInstance): void {
	app.route({
		method: ['GET', 'POST'],
		url: '/api/auth/*',
		async handler(request, reply) {
			const url = new URL(request.url, env.PUBLIC_URL);
			const headers = new Headers();
			for (const [key, value] of Object.entries(request.headers)) {
				if (value) headers.append(key, value.toString());
			}
			// better-auth's rate limit keys on this header: the address Fastify
			// determined, never one the client sent.
			headers.set('x-forwarded-for', request.ip);
			const req = new Request(url, {
				method: request.method,
				headers,
				body: request.body ? JSON.stringify(request.body) : undefined,
			});
			const response =
				request.method === 'POST' &&
				url.pathname === '/api/auth/sign-up/email'
					? await inRegistration(
							(request.body as { inviteToken?: unknown } | null)
								?.inviteToken,
							() => auth.handler(req)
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
