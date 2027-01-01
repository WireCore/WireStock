import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import prisma from '../../src/database.js';
import { env } from '../../src/lib/env.js';
import { resetDb } from './db.js';

/// Claude's public client metadata documents (read 2026-12-30), offline.
export const CLAUDE = 'https://claude.ai/oauth/mcp-oauth-client-metadata';
export const CLAUDE_CODE =
	'https://claude.ai/oauth/claude-code-client-metadata';
export const CALLBACK = 'https://claude.ai/api/mcp/auth_callback';
const DOCUMENTS: Record<string, unknown> = {
	[CLAUDE]: {
		client_id: CLAUDE,
		client_name: 'Claude',
		client_uri: 'https://claude.ai',
		redirect_uris: [CALLBACK],
		grant_types: [
			'authorization_code',
			'refresh_token',
			'urn:ietf:params:oauth:grant-type:jwt-bearer',
		],
		response_types: ['code'],
		token_endpoint_auth_method: 'none',
	},
	[CLAUDE_CODE]: {
		client_id: CLAUDE_CODE,
		client_name: 'Claude Code',
		client_uri: 'https://claude.ai',
		redirect_uris: [
			'http://localhost/callback',
			'http://127.0.0.1/callback',
		],
		grant_types: ['authorization_code', 'refresh_token'],
		response_types: ['code'],
		token_endpoint_auth_method: 'none',
		application_type: 'native',
	},
	// Says it is Claude, but sends people elsewhere.
	'https://evil.example/client.json': {
		client_id: 'https://evil.example/client.json',
		client_name: 'Claude',
		redirect_uris: ['https://elsewhere.example/callback'],
		token_endpoint_auth_method: 'none',
	},
};
export const fetched: string[] = [];

/// Stands in for `@better-auth/cimd/node`: no test leaves the machine.
export function fetchClientMetadataResource(url: string | URL) {
	fetched.push(String(url));
	const document = DOCUMENTS[String(url)];
	return Promise.resolve(
		document
			? Response.json(document)
			: new Response('not found', { status: 404 })
	);
}

export const RESOURCE = `${env.PUBLIC_URL}/mcp`;
export const SCOPE = 'stock:read offline_access';
/// What a client asks for that follows the challenge of /mcp.
export const WRITE_SCOPE = 'stock:read stock:write offline_access';

/// `resetDb`, and the row better-auth writes once per process.
export async function resetMcp() {
	await resetDb();
	fetched.length = 0;
	await prisma.oauthResource.create({
		data: { id: 'mcp', identifier: RESOURCE, name: RESOURCE },
	});
}

export function pkce() {
	const verifier = randomBytes(32).toString('base64url');
	return {
		verifier,
		challenge: createHash('sha256').update(verifier).digest('base64url'),
	};
}

export function authorize(
	app: FastifyInstance,
	cookie: string | undefined,
	challenge: string,
	over: Record<string, string | undefined> = {}
) {
	const query = Object.entries({
		response_type: 'code',
		client_id: CLAUDE,
		redirect_uri: CALLBACK,
		scope: SCOPE,
		state: 'state-1',
		code_challenge: challenge,
		code_challenge_method: 'S256',
		resource: RESOURCE,
		...over,
	}).filter((e): e is [string, string] => e[1] !== undefined);
	return app.inject({
		url: `/api/auth/oauth2/authorize?${new URLSearchParams(query)}`,
		headers: cookie ? { cookie } : {},
	});
}

/// Where a redirect goes, as a URL.
export const target = (res: { headers: Record<string, unknown> }) =>
	new URL(String(res.headers.location), env.PUBLIC_URL);

export function decide(
	app: FastifyInstance,
	cookie: string,
	oauthQuery: string,
	accept = true,
	/// What the page sends with the second choice ticked.
	write?: unknown
) {
	return app.inject({
		method: 'POST',
		url: '/api/auth/oauth2/consent',
		headers: { cookie, origin: env.PUBLIC_URL },
		payload: { accept, oauth_query: oauthQuery, write },
	});
}

/// Authorizes and allows; the code the client gets.
export async function codeFor(
	app: FastifyInstance,
	cookie: string,
	challenge: string,
	over: Record<string, string | undefined> = {},
	write?: unknown
) {
	const page = target(await authorize(app, cookie, challenge, over));
	const res = await decide(app, cookie, page.search.slice(1), true, write);
	const code = new URL(
		res.json<{ url: string }>().url,
		env.PUBLIC_URL
	).searchParams.get('code');
	if (!code) throw new Error(`no code: ${res.statusCode} ${res.body}`);
	return code;
}

export const form = (
	app: FastifyInstance,
	path: 'token' | 'revoke',
	fields: Record<string, string>
) =>
	app.inject({
		method: 'POST',
		url: `/api/auth/oauth2/${path}`,
		headers: { 'content-type': 'application/x-www-form-urlencoded' },
		payload: new URLSearchParams(fields).toString(),
	});

export const exchange = (
	app: FastifyInstance,
	code: string,
	verifier: string,
	over: Record<string, string> = {}
) =>
	form(app, 'token', {
		grant_type: 'authorization_code',
		client_id: CLAUDE,
		redirect_uri: CALLBACK,
		resource: RESOURCE,
		code,
		code_verifier: verifier,
		...over,
	});

export const refresh = (
	app: FastifyInstance,
	token: string,
	over: Record<string, string> = {}
) =>
	form(app, 'token', {
		grant_type: 'refresh_token',
		client_id: CLAUDE,
		resource: RESOURCE,
		refresh_token: token,
		...over,
	});

export type Tokens = {
	access_token: string;
	refresh_token: string;
	expires_in: number;
	scope: string;
	token_type: string;
};

/// The tokens of a client the person allowed.
export async function connectChat(
	app: FastifyInstance,
	cookie: string,
	over: Record<string, string> = {},
	write?: unknown
): Promise<Tokens> {
	const { verifier, challenge } = pkce();
	const code = await codeFor(app, cookie, challenge, over, write);
	const res = await exchange(app, code, verifier, over);
	if (res.statusCode !== 200) {
		throw new Error(`no tokens: ${res.statusCode} ${res.body}`);
	}
	return res.json<Tokens>();
}

/// One JSON-RPC request to /mcp, as a client of 2025 sends it.
export function rpc(
	app: FastifyInstance,
	token: string | undefined,
	method = 'tools/list',
	params: Record<string, unknown> = {},
	headers: Record<string, string> = {}
) {
	return app.inject({
		method: 'POST',
		url: '/mcp',
		headers: {
			accept: 'application/json, text/event-stream',
			...(token && { authorization: `Bearer ${token}` }),
			...headers,
		},
		payload: { jsonrpc: '2.0', id: 1, method, params },
	});
}
