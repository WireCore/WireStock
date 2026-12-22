import { AsyncLocalStorage } from 'node:async_hooks';
import { sso } from '@better-auth/sso';
import { APIError } from 'better-auth/api';
import prisma from '../database.js';
import { env } from '../lib/env.js';
import { publicUrl } from '../services/InviteService.js';
import { applyContract, NO_ACCESS, parseContract } from './contract.js';
import { signOut } from './events.js';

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

/// Reasons that refuse only this sign-in. `mfa_required`: whoever has the
/// password but not the second factor must not be able to sign the person
/// out or strip them. `unknown_audience` (WireCloud does not serve the
/// instance right now, e.g. maintenance) and `invalid_contract` do not say
/// that access ended.
const THIS_SIGN_IN_ONLY = [
	'mfa_required',
	'unknown_audience',
	'invalid_contract',
];

/// No access (`VERTRAG.md` 10.4): a person known before loses this issuer's
/// memberships, teams and private access (never data); every session of
/// theirs ends, app sessions and connect codes included. An account created
/// in this attempt goes again. Then back to the login with the reason.
async function deny(
	userId: string,
	sub: unknown,
	reason: string
): Promise<never> {
	const attempt = ssoAttempt.getStore();
	if (attempt?.userId === userId) {
		await prisma.user.delete({ where: { id: userId } });
	} else if (THIS_SIGN_IN_ONLY.includes(reason)) {
		// Its token never reached the client (no cookie yet).
		if (attempt?.sessionId) {
			await prisma.session.deleteMany({
				where: { id: attempt.sessionId },
			});
		}
	} else {
		if (typeof sub === 'string') {
			await applyContract({ id: userId, sub }, NO_ACCESS);
		}
		await signOut(prisma, [userId]);
	}
	throw new APIError('FOUND', undefined, {
		Location: loginWithError(reason),
	});
}

/// `provisionUser` of the plugin, on every sign-in: reads `wc` from the ID
/// token, which the plugin verified in this request (signature, `iss`,
/// `aud`). Without an ID token there is no contract and no access; the
/// `wc` of userinfo is never read.
async function provision(data: {
	user: { id: string };
	token?: { idToken?: string };
}): Promise<void> {
	const claims = payloadOf(data.token?.idToken);
	const contract = parseContract(claims.wc);
	if ('denied' in contract) {
		return deny(data.user.id, claims.sub, contract.denied);
	}
	if (typeof claims.sub !== 'string') {
		return deny(data.user.id, undefined, 'invalid_contract');
	}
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
