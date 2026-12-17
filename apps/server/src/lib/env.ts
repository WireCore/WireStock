import 'dotenv/config';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

function required(name: string): string {
	// eslint-disable-next-line security/detect-object-injection -- constant name
	const value = process.env[name];
	if (!value) throw new Error(`${name} is missing`);
	return value;
}

function optional(name: string): string | undefined {
	// eslint-disable-next-line security/detect-object-injection -- constant name
	return process.env[name] || undefined;
}

const secret = required('BETTER_AUTH_SECRET');
if (secret.length < 32) {
	throw new Error('BETTER_AUTH_SECRET must be at least 32 characters');
}

const webDist = optional('WEB_DIST');
// eslint-disable-next-line security/detect-non-literal-fs-filename -- path from the operator
if (webDist && !existsSync(join(webDist, 'index.html'))) {
	throw new Error(
		`WEB_DIST is set, but ${webDist}/index.html does not exist`
	);
}

const registration = process.env.REGISTRATION ?? 'invite';
if (registration !== 'invite' && registration !== 'open') {
	throw new Error('REGISTRATION must be invite or open');
}

/// Fastify's `trustProxy`: off by default, `true`, a hop count or a CSV of
/// proxy addresses/CIDRs. Required behind a reverse proxy, else every client
/// has the proxy's address (rate limits, sessions).
function trustProxy(value = ''): boolean | number | string {
	if (value === '' || value === 'false') return false;
	if (value === 'true') return true;
	return /^\d+$/.test(value) ? Number(value) : value;
}

export const env = {
	DATABASE_URL: required('DATABASE_URL'),
	PUBLIC_URL: process.env.PUBLIC_URL || 'http://localhost:8094',
	BETTER_AUTH_SECRET: secret,
	REGISTRATION: registration,
	SMTP_HOST: optional('SMTP_HOST'),
	SMTP_PORT: optional('SMTP_PORT'),
	SMTP_FROM: optional('SMTP_FROM'),
	SMTP_USER: optional('SMTP_USER'),
	SMTP_PASSWORD: optional('SMTP_PASSWORD'),
	S3_ENDPOINT: optional('S3_ENDPOINT'),
	S3_BUCKET: optional('S3_BUCKET'),
	S3_ACCESS_KEY: optional('S3_ACCESS_KEY'),
	S3_SECRET_KEY: optional('S3_SECRET_KEY'),
	S3_REGION: optional('S3_REGION'),
	/// Base URL of the product database; without it only the own catalog is searched.
	WCPD_URL: optional('WCPD_URL')?.replace(/\/+$/, ''),
	S3_FORCE_PATH_STYLE: process.env.S3_FORCE_PATH_STYLE !== 'false',
	TRUST_PROXY: trustProxy(process.env.TRUST_PROXY),
	/// `off` only for tests that are not about rate limits.
	RATE_LIMITS: process.env.RATE_LIMITS !== 'off',
	/// `1` lets the connect page send codes to `exp://…/--/connect` (Expo Go).
	ALLOW_EXPO_REDIRECT: process.env.ALLOW_EXPO_REDIRECT === '1',
	/// Built web app (`apps/web/dist`) the server serves itself; set in the image.
	WEB_DIST: webDist,
	/// `off` switches the hourly best-before digest off.
	REMINDERS: process.env.REMINDERS !== 'off',
};
