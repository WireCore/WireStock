import { createRemoteJWKSet, jwtVerify } from 'jose';
import { env } from '../lib/env.js';

const MAX_TOKEN_LENGTH = 4096;
const MAX_LIFETIME_SECONDS = 300;
const CLOCK_SKEW_SECONDS = 60;

let keys: ReturnType<typeof createRemoteJWKSet> | undefined;

/// WireCloud's keys, kept in memory; an unknown `kid` reloads them at most
/// every 30 seconds.
const keySet = () =>
	(keys ??= createRemoteJWKSet(new URL(env.WIRECLOUD_JWKS_URL ?? ''), {
		cooldownDuration: 30_000,
		cacheMaxAge: 3_600_000,
		timeoutDuration: 5_000,
	}));

/// Checks WireCloud's admin token (`VERTRAG.md` 7): `typ: wc-admin`, the tool
/// issuer, this instance as audience, at most 5 minutes valid and `scope`. A
/// user token never passes. Returns whether it is valid.
export async function verifyAdminToken(
	authorization: string | undefined,
	scope: string
): Promise<boolean> {
	const token = /^Bearer (\S+)$/.exec(authorization ?? '')?.[1];
	if (!token || token.length > MAX_TOKEN_LENGTH) return false;
	try {
		const { payload } = await jwtVerify(token, keySet(), {
			issuer: env.WIRECLOUD_TOOL_ISSUER,
			audience: env.WIRECLOUD_AUDIENCE,
			algorithms: ['EdDSA'],
			typ: 'wc-admin',
			clockTolerance: CLOCK_SKEW_SECONDS,
			requiredClaims: ['iat', 'exp'],
		});
		const { iat = 0, exp = 0 } = payload;
		const scopes =
			typeof payload.scope === 'string' ? payload.scope.split(' ') : [];
		return (
			exp - iat <= MAX_LIFETIME_SECONDS &&
			iat <= Date.now() / 1000 + CLOCK_SKEW_SECONDS &&
			scopes.includes(scope)
		);
	} catch {
		return false;
	}
}
