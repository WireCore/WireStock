import {
	Client,
	type OAuthClientProvider,
	type StoredOAuthTokens,
	StreamableHTTPClientTransport,
	UnauthorizedError,
} from '@modelcontextprotocol/client';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';

// The client follows the addresses of the metadata, so they must be real.
const PORT = vi.hoisted(() => {
	process.env.PUBLIC_URL = 'http://localhost:18093';
	return 18093;
});
vi.mock('@better-auth/cimd/node', () => import('./helpers/mcp.js'));

import prisma from '../src/database.js';
import { env } from '../src/lib/env.js';
import { buildServer } from '../src/server.js';
import { CLAUDE_CODE, resetMcp } from './helpers/mcp.js';
import { signUpAndSignIn } from './helpers/session.js';

const app = buildServer();
beforeAll(() => app.listen({ host: 'localhost', port: PORT }));
afterAll(() => app.close());

let cookie: string;
beforeEach(async () => {
	await resetMcp();
	({ cookie } = await signUpAndSignIn(app, {
		email: 'jana@example.com',
		admin: true,
	}));
});

/// A chat program: the SDK does discovery, PKCE, tokens and refreshing.
class Program implements OAuthClientProvider {
	readonly redirectUrl = 'http://127.0.0.1:51234/callback';
	readonly clientMetadataUrl = CLAUDE_CODE;
	readonly clientMetadata = {
		client_name: 'Claude Code',
		redirect_uris: [this.redirectUrl],
		// Makes the SDK ask for `offline_access`, as Claude does.
		grant_types: ['authorization_code', 'refresh_token'],
	};
	asked?: URL;
	#information?: Awaited<
		ReturnType<OAuthClientProvider['clientInformation']>
	>;
	#tokens?: StoredOAuthTokens;
	#verifier = '';
	state = () => 'state-7';
	clientInformation = () => this.#information;
	saveClientInformation = (information: never) => {
		this.#information = information;
	};
	tokens = () => this.#tokens;
	saveTokens = (tokens: StoredOAuthTokens) => {
		this.#tokens = tokens;
	};
	codeVerifier = () => this.#verifier;
	saveCodeVerifier = (verifier: string) => {
		this.#verifier = verifier;
	};
	redirectToAuthorization = (url: URL) => {
		this.asked = url;
	};
}

/// The person's browser: opens the address, allows, and is sent back.
async function browser(url: URL) {
	const asked = await fetch(url, { headers: { cookie }, redirect: 'manual' });
	const page = new URL(asked.headers.get('location') ?? '');
	expect(page.pathname).toBe('/connect-chat');
	const res = await fetch(`${env.PUBLIC_URL}/api/auth/oauth2/consent`, {
		method: 'POST',
		headers: {
			cookie,
			origin: env.PUBLIC_URL,
			'content-type': 'application/json',
		},
		body: JSON.stringify({
			accept: true,
			oauth_query: page.search.slice(1),
		}),
	});
	return new URL(((await res.json()) as { url: string }).url);
}

async function connect(program: Program, mode: 'legacy' | 'auto') {
	const transport = new StreamableHTTPClientTransport(
		new URL(`${env.PUBLIC_URL}/mcp`),
		{ authProvider: program }
	);
	const client = new Client(
		{ name: 'test', version: '1' },
		{ versionNegotiation: { mode } }
	);
	await client.connect(transport);
	return { client, transport };
}

it.each(['legacy', 'auto'] as const)(
	'the official client connects, asks, refreshes and is locked out (%s)',
	async (mode) => {
		const program = new Program();
		await expect(connect(program, mode)).rejects.toThrow(UnauthorizedError);
		expect(program.asked?.searchParams.get('scope')).toContain(
			'stock:read'
		);
		const back = await browser(program.asked!);
		expect(back.host).toBe('127.0.0.1:51234');
		expect(back.searchParams.get('state')).toBe('state-7');
		expect(back.searchParams.get('iss')).toBe(`${env.PUBLIC_URL}/api/auth`);
		await new StreamableHTTPClientTransport(
			new URL(`${env.PUBLIC_URL}/mcp`),
			{ authProvider: program }
		).finishAuth(back.searchParams);

		const { client } = await connect(program, mode);
		expect((await client.listTools()).tools).toHaveLength(7);
		const spaces = await client.callTool({
			name: 'list_spaces',
			arguments: {},
		});
		expect(spaces.structuredContent).toEqual({ spaces: [], more: false });

		const before = program.tokens()?.access_token;
		await prisma.oauthAccessToken.updateMany({
			data: { expiresAt: new Date(Date.now() - 1000) },
		});
		await client.callTool({ name: 'list_spaces', arguments: {} });
		expect(program.tokens()?.access_token).not.toBe(before);

		const { clients } = (
			await app.inject({
				url: '/api/v1/chat-clients',
				headers: { cookie },
			})
		).json<{ clients: { id: string }[] }>();
		await app.inject({
			method: 'DELETE',
			url: `/api/v1/chat-clients/${clients[0]!.id}`,
			headers: { cookie, origin: env.PUBLIC_URL },
		});
		await expect(
			client.callTool({ name: 'list_spaces', arguments: {} })
		).rejects.toMatchObject({ code: 'invalid_grant' });
		await client.close();
	}
);
