import { AsyncLocalStorage } from 'node:async_hooks';
import { sso } from '@better-auth/sso';
import { APIError } from 'better-auth/api';
import prisma from '../database.js';
import { env } from '../lib/env.js';
import { publicUrl } from '../services/InviteService.js';
import { applyContract, parseContract } from './contract.js';

/// The SSO callback in progress (`auth.route.ts`): the account and the session
/// better-auth created in it. Only here may an account be created in
/// `wirecloud` mode.
export const ssoAttempt = new AsyncLocalStorage<{
	userId?: string;
	sessionId?: string;
}>();

/// The web login with the reason a WireCloud sign-in failed.
export const loginWithError = (reason: string) =>
	publicUrl(
		`/login?${new URLSearchParams({ sso_error: reason }).toString()}`
	);

/// The payload of a JWT, unchecked: only for the ID token the plugin verified.
function payloadOf(token: string | undefined): Record<string, unknown> {
	try {
		return JSON.parse(
			Buffer.from(token?.split('.')[1] ?? '', 'base64url').toString(
				'utf8'
			)
		) as Record<string, unknown>;
	} catch {
		return {};
	}
}

/// No access: the session of this attempt goes, and so does an account
/// created in it; then back to the login with the reason.
async function deny(userId: string, reason: string): Promise<never> {
	const attempt = ssoAttempt.getStore() ?? {};
	await prisma.session.deleteMany({
		where: attempt.sessionId ? { id: attempt.sessionId } : { userId },
	});
	if (attempt.userId === userId) {
		await prisma.user.delete({ where: { id: userId } });
	}
	throw new APIError('FOUND', undefined, {
		Location: loginWithError(reason),
	});
}

/// `provisionUser` of the plugin, on every sign-in: reads `wc` from the ID
/// token, which the plugin verified in this request (signature, `iss`,
/// `aud`). Without an ID token there is no contract and no access.
async function provision(data: {
	user: { id: string };
	token?: { idToken?: string };
}): Promise<void> {
	const claims = payloadOf(data.token?.idToken);
	const contract = parseContract(claims.wc);
	if ('denied' in contract) return deny(data.user.id, contract.denied);
	if (typeof claims.sub !== 'string')
		return deny(data.user.id, 'invalid_contract');
	await applyContract({ id: data.user.id, sub: claims.sub }, contract);
}

/// Sign-in through WireCloud (`VERTRAG.md` 10.4), configured from the
/// environment. Endpoints come from the issuer's discovery; `trustedOrigins`
/// allows only the issuer's origin. The plugin finds the person by the
/// account (`wirecloud`, `sub`); an e-mail of another account is never
/// linked (no `trustEmailVerified`, `disableImplicitLinking` in `auth.ts`).
export function wirecloudSso() {
	const issuer = env.WIRECLOUD_ISSUER ?? '';
	return sso({
		defaultSSO: [
			{
				providerId: 'wirecloud',
				domain: new URL(issuer).hostname,
				oidcConfig: {
					issuer,
					discoveryEndpoint: `${issuer}/.well-known/openid-configuration`,
					clientId: env.WIRECLOUD_CLIENT_ID ?? '',
					clientSecret: env.WIRECLOUD_CLIENT_SECRET,
					tokenEndpointAuthentication: 'client_secret_basic',
					pkce: true,
					scopes: ['openid', 'profile', 'email'],
				},
			},
		],
		// Nobody registers another provider.
		providersLimit: 0,
		organizationProvisioning: { disabled: true },
		provisionUserOnEveryLogin: true,
		provisionUser: provision,
	});
}
