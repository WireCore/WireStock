import { createHash } from 'node:crypto';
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

/// The app's PKCE pair: the verifier and its S256 challenge.
export const VERIFIER = 'v'.repeat(43);
export const CHALLENGE = createHash('sha256')
	.update(VERIFIER)
	.digest('base64url');

/// The connect page's request for an app code, signed in with `cookie`.
export function requestCode(
	app: FastifyInstance,
	cookie: string,
	payload: Record<string, unknown> = {}
) {
	return app.inject({
		method: 'POST',
		url: '/api/v1/mobile/codes',
		headers: { cookie, origin: env.PUBLIC_URL },
		payload: {
			challenge: CHALLENGE,
			state: 's1',
			redirect: 'wirestock://connect',
			...payload,
		},
	});
}

/// The code in the `redirectTo` of a `requestCode` answer.
export function codeOf(res: { json: () => unknown }): string {
	const { redirectTo } = res.json() as { redirectTo: string };
	return tokenOf(redirectTo, 'code');
}

/// The app's exchange of `code`, without cookie and origin.
export function exchangeCode(
	app: FastifyInstance,
	code: string,
	verifier = VERIFIER,
	label = 'Test phone'
) {
	return app.inject({
		method: 'POST',
		url: '/api/v1/mobile/token',
		payload: { code, verifier, label },
	});
}

/// The `Authorization` header of a new app session of the signed-in `cookie`.
export async function connectApp(app: FastifyInstance, cookie: string) {
	const res = await exchangeCode(app, codeOf(await requestCode(app, cookie)));
	if (res.statusCode !== 200) {
		throw new Error(`connect failed: ${res.statusCode} ${res.body}`);
	}
	return { authorization: `Bearer ${res.json<{ token: string }>().token}` };
}
