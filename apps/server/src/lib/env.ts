import 'dotenv/config';
import { existsSync, readFileSync } from 'node:fs';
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

const authMode = process.env.AUTH_MODE ?? 'local';
if (authMode !== 'local' && authMode !== 'wirecloud') {
	throw new Error('AUTH_MODE must be local or wirecloud');
}
const wirecloud = authMode === 'wirecloud';
/// Required in `wirecloud` mode, absent otherwise.
const forWireCloud = (name: string) => (wirecloud ? required(name) : undefined);

/// `<name>`, or the content of the file `<name>_FILE` (Docker secrets).
function fromFile(name: string): string | undefined {
	if (!wirecloud) return undefined;
	const file = optional(`${name}_FILE`);
	// eslint-disable-next-line security/detect-non-literal-fs-filename -- path from the operator
	if (file) return readFileSync(file, 'utf8').trim();
	return forWireCloud(name);
}

/// Fastify's `trustProxy`: off by default, `true`, a hop count or a CSV of
/// proxy addresses/CIDRs. Required behind a reverse proxy, else every client
/// has the proxy's address (rate limits, sessions).
function trustProxy(value = ''): boolean | number | string {
	if (value === '' || value === 'false') return false;
	if (value === 'true') return true;
	return /^\d+$/.test(value) ? Number(value) : value;
}

const publicUrl = process.env.PUBLIC_URL || 'http://localhost:8094';
/// Chat clients sign in over HTTPS only, except on the own machine.
const { protocol, hostname } = new URL(publicUrl);
const chatPossible =
	protocol === 'https:' ||
	['localhost', '127.0.0.1', '[::1]'].includes(hostname);

export const env = {
	DATABASE_URL: required('DATABASE_URL'),
	PUBLIC_URL: publicUrl,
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
	/// Access for chat clients (`/mcp`) and the sign-in for them; `off`
	/// switches both off, as does a plain http `PUBLIC_URL`.
	MCP: process.env.MCP !== 'off' && chatPossible,
	/// `off` leaves chat clients the read access only, whatever people allowed.
	MCP_WRITE: process.env.MCP_WRITE !== 'off',
	/// `on` sends push messages to the app through Expo; off by default.
	EXPO_PUSH: process.env.EXPO_PUSH === 'on',
	/// Of the Expo account; needed once it demands one for sending.
	EXPO_ACCESS_TOKEN: optional('EXPO_ACCESS_TOKEN'),
	/// `wirecloud`: people sign in through WireCloud (OIDC), companies and teams
	/// come from its contract; `local`: own accounts.
	AUTH_MODE: authMode,
	/// The OIDC issuer, e.g. `https://wirecloud.example/api/auth`.
	WIRECLOUD_ISSUER: forWireCloud('WIRECLOUD_ISSUER')?.replace(/\/+$/, ''),
	WIRECLOUD_CLIENT_ID: forWireCloud('WIRECLOUD_CLIENT_ID'),
	WIRECLOUD_CLIENT_SECRET: fromFile('WIRECLOUD_CLIENT_SECRET'),
	/// This tool instance's audience in WireCloud's admin tokens.
	WIRECLOUD_AUDIENCE: forWireCloud('WIRECLOUD_AUDIENCE'),
	/// The `iss` of WireCloud's admin tokens and their keys.
	WIRECLOUD_TOOL_ISSUER: forWireCloud('WIRECLOUD_TOOL_ISSUER'),
	WIRECLOUD_JWKS_URL: forWireCloud('WIRECLOUD_JWKS_URL'),
	/// Where people manage companies and teams (links in the web app).
	WIRECLOUD_PUBLIC_URL: wirecloud
		? optional('WIRECLOUD_PUBLIC_URL')
		: undefined,
	/// Evaluate the plans of the contract; `0` for an own instance without plans.
	WIRECLOUD_PLAN_LIMITS:
		wirecloud && process.env.WIRECLOUD_PLAN_LIMITS !== '0',
};
