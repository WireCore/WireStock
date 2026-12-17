import type { FastifyInstance } from 'fastify';
import { env } from '../../src/lib/env.js';

export const PASSWORD = 'correct horse battery staple';

export function signUp(
	app: FastifyInstance,
	email: string,
	extra: Record<string, unknown> = {}
) {
	return app.inject({
		method: 'POST',
		url: '/api/auth/sign-up/email',
		headers: { origin: env.PUBLIC_URL },
		payload: { email, password: PASSWORD, name: email, ...extra },
	});
}

export function signIn(
	app: FastifyInstance,
	email: string,
	password = PASSWORD
) {
	return app.inject({
		method: 'POST',
		url: '/api/auth/sign-in/email',
		headers: { origin: env.PUBLIC_URL },
		payload: { email, password },
	});
}

/// The `Authorization` header of a fresh session of `email`.
export async function bearerOf(app: FastifyInstance, email: string) {
	const res = await signIn(app, email);
	const token = res.headers['set-auth-token'];
	if (res.statusCode !== 200 || typeof token !== 'string') {
		throw new Error(`sign-in failed: ${res.statusCode} ${res.body}`);
	}
	return { authorization: `Bearer ${token}` };
}

/// The token in an invitation or reset link.
export function tokenOf(link: string, param: string): string {
	const token = new URL(link).searchParams.get(param);
	if (!token) throw new Error(`no ${param} in ${link}`);
	return token;
}
