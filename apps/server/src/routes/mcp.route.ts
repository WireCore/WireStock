import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { auth } from '../lib/auth.js';
import { env } from '../lib/env.js';
import { assertRateLimit } from '../lib/rateLimits.js';
import { handleMcp } from '../mcp/server.js';
import {
	CHAT_SCOPE,
	CHAT_WRITE_SCOPE,
	type ChatCaller,
	chatClientsOf,
	checkChatToken,
	clientName,
	revokeChatClient,
	setChatWriting,
} from '../services/ChatClientService.js';
import { publicUrl } from '../services/InviteService.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';
import { relay } from './auth.route.js';
import { requireSession, requireUser } from './files.route.js';

/// The column's length.
const MAX_CLIENT_ID = 255;

/// What better-auth's metadata names although it is closed here, or ignored
/// (DPoP: tokens are plain bearer tokens).
const NOT_OFFERED =
	/^(introspection|dpop|backchannel)|_signing_alg_|^revocation_endpoint_auth/;

/// Asks better-auth with nothing of the request but what is named here: no
/// bearer (an app session allows nobody anything), no DPoP, no client secret.
function ask(
	request: FastifyRequest,
	path: string,
	init: { method?: string; body?: string; headers?: Record<string, string> }
) {
	const headers = new Headers(init.headers);
	const { cookie, origin } = request.headers;
	if (cookie) headers.set('cookie', cookie);
	if (origin) headers.set('origin', origin);
	headers.set('x-forwarded-for', request.ip);
	return auth.handler(new Request(publicUrl(path), { ...init, headers }));
}

/// The web app's page for a connection, with an error code or a request.
const page = (query: Record<string, string>) =>
	publicUrl(`/connect-chat?${new URLSearchParams(query)}`);

/// A person at the web app, with the second factor the instance demands.
async function requireWebSession(request: FastifyRequest) {
	delete request.headers.authorization;
	const found = await requireSession(request);
	if (found.session.clientKind === 'mobile') {
		throw new HttpError(401, ErrorCodes.AUTH);
	}
	return found;
}

/// The authorization request as better-auth gets it: always with the question
/// to the person, and for this instance when the client names none.
function askingQuery(query: string) {
	const params = new URLSearchParams(query);
	params.set('prompt', 'consent');
	params.delete('max_age');
	if (!params.has('resource')) params.set('resource', publicUrl('/mcp'));
	// A client that knows it from before can still connect, to read. Without a
	// scope better-auth would fill in all it knows.
	if (!env.MCP_WRITE) {
		params.set(
			'scope',
			withoutWriting(
				params.get('scope') ?? `${CHAT_SCOPE} offline_access`
			)
		);
	}
	return params;
}

const withoutWriting = (scope: string) =>
	scope
		.split(' ')
		.filter((s) => s !== CHAT_WRITE_SCOPE)
		.join(' ');

const challenge = (error?: string) =>
	`Bearer resource_metadata="${publicUrl('/.well-known/oauth-protected-resource/mcp')}", scope="${CHAT_SCOPE}${
		env.MCP_WRITE ? ` ${CHAT_WRITE_SCOPE}` : ''
	}"${error ? `, error="${error}"` : ''}`;

/// Programs send no Origin or their own; a page must come from HTTPS or this
/// instance. No answer carries CORS headers, so no page reads one either.
function originAllowed(origin: string | undefined) {
	if (origin === undefined) return true;
	const url = URL.parse(origin);
	return (
		url?.protocol === 'https:' ||
		url?.origin === new URL(env.PUBLIC_URL).origin
	);
}

const refreshing = new Map<string, Promise<unknown>>();

/// Refreshes of one token one after the other: the first changes it, the others
/// get its answer again. Together they would end in an error of the database or
/// in `invalid_grant`, and the client would think it lost its access.
/// shortcut: within this process; a lock in the database once WireStock runs as
/// several instances.
async function inTurn<T>(token: string, work: () => Promise<T>): Promise<T> {
	const before = refreshing.get(token);
	const turn = (async () => {
		await before?.catch(() => {});
		return work();
	})();
	refreshing.set(token, turn);
	try {
		return await turn;
	} finally {
		if (refreshing.get(token) === turn) refreshing.delete(token);
	}
}

/// The caller with a valid token and the right to read; else null, answered.
async function admitted(
	request: FastifyRequest,
	reply: FastifyReply
): Promise<ChatCaller | null> {
	const token = /^Bearer ([\w.~+/-]+=*)$/i.exec(
		request.headers.authorization ?? ''
	)?.[1];
	const caller = token ? await checkChatToken(token) : null;
	if (!caller) {
		// Only these count: a stranger at a shared address must not lock out the
		// known clients there.
		await assertRateLimit(request, 'chatUnknown');
		reply
			.status(401)
			.header(
				'www-authenticate',
				challenge(request.headers.authorization && 'invalid_token')
			)
			.send({ code: ErrorCodes.AUTH });
		return null;
	}
	if (!caller.scopes.includes(CHAT_SCOPE)) {
		reply
			.status(403)
			.header('www-authenticate', challenge('insufficient_scope'))
			.send({ code: ErrorCodes.FORBIDDEN });
		return null;
	}
	return caller;
}

/// Chat clients: discovery, sign-in, the MCP endpoint, and the settings page.
export function registerMcpRoutes(app: FastifyInstance): void {
	for (const path of [
		'/.well-known/oauth-protected-resource',
		'/.well-known/oauth-protected-resource/mcp',
		'/.well-known/oauth-authorization-server/api/auth',
	]) {
		app.get(path, async (request, reply) => {
			await assertRateLimit(request, 'chatUnknown');
			const response = await ask(request, path, {});
			const document = (await response.json()) as object;
			return reply.header('cache-control', 'public, max-age=300').send(
				Object.fromEntries(
					Object.entries(document)
						.filter(([key]) => !NOT_OFFERED.test(key))
						.map(([key, value]) => [
							key,
							key === 'scopes_supported' && !env.MCP_WRITE
								? (value as string[]).filter(
										(s) => s !== CHAT_WRITE_SCOPE
									)
								: (value as unknown),
						])
				)
			);
		});
	}

	// A signed-out person goes to the web app first, which knows every way to
	// sign in and comes back here. Until then nothing is fetched or stored.
	app.get('/api/auth/oauth2/authorize', async (request, reply) => {
		const query = request.url.split('?')[1] ?? '';
		let userId: string;
		try {
			userId = (await requireWebSession(request)).user.id;
		} catch (error) {
			if (!(error instanceof HttpError)) throw error;
			return reply.redirect(
				page({ request: Buffer.from(query).toString('base64url') })
			);
		}
		try {
			await assertRateLimit(request, 'chatAsk', userId);
		} catch {
			return reply.redirect(page({ error: 'temporarily_unavailable' }));
		}
		const params = askingQuery(query);
		if ((params.get('client_id')?.length ?? 0) > MAX_CLIENT_ID) {
			return reply.redirect(page({ error: 'invalid_client' }));
		}
		const response = await ask(
			request,
			`/api/auth/oauth2/authorize?${params}`,
			{}
		);
		const location = response.headers.get('location');
		if (location && response.status === 302) {
			const to = new URL(location, env.PUBLIC_URL);
			if (to.href.startsWith(publicUrl('/connect-chat?'))) {
				return reply.redirect(to.href);
			}
			// An error, on better-auth's page or at the client's address. Anyone
			// can publish a client, so nobody is sent there before they answered
			// the question (RFC 9700, 4.11.2).
			return reply.redirect(
				page({
					error: to.searchParams.get('error') ?? 'invalid_request',
				})
			);
		}
		const body = (await response.json().catch(() => null)) as {
			error?: string;
		} | null;
		return reply.redirect(
			page({ error: body?.error ?? 'invalid_request' })
		);
	});

	app.post<{
		Body: {
			accept?: unknown;
			oauth_query?: unknown;
			write?: unknown;
		} | null;
	}>('/api/auth/oauth2/consent', async (request, reply) => {
		await requireWebSession(request);
		const { accept, oauth_query, write } = request.body ?? {};
		// Writing is a choice of its own: nothing but a clear yes counts.
		const asked =
			typeof oauth_query === 'string'
				? new URLSearchParams(oauth_query).get('scope')
				: null;
		const narrowed = accept === true && !(write === true && env.MCP_WRITE);
		return relay(
			reply,
			await ask(request, '/api/auth/oauth2/consent', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					accept: accept === true,
					oauth_query,
					...(narrowed && {
						scope: withoutWriting(asked ?? CHAT_SCOPE),
					}),
				}),
			})
		);
	});

	app.register((forms) => {
		forms.addContentTypeParser(
			'application/x-www-form-urlencoded',
			{ parseAs: 'string', bodyLimit: 16_384 },
			(_request, body, done) => done(null, body)
		);
		for (const path of [
			'/api/auth/oauth2/token',
			'/api/auth/oauth2/revoke',
		]) {
			forms.post(path, async (request, reply) => {
				if (typeof request.body !== 'string') {
					throw new HttpError(415, ErrorCodes.VALIDATION);
				}
				// Only a client a person was asked about: better-auth would
				// fetch and store any other, for anyone.
				const ids = new URLSearchParams(request.body).getAll(
					'client_id'
				);
				if (ids.length !== 1 || (await clientName(ids[0]!)) === null) {
					await assertRateLimit(request, 'chatUnknown');
					return reply.status(401).send({ error: 'invalid_client' });
				}
				delete request.headers.cookie;
				const { body } = request;
				const answer = () =>
					ask(request, path, {
						method: 'POST',
						headers: {
							'content-type': 'application/x-www-form-urlencoded',
						},
						body,
					});
				const token = new URLSearchParams(body).get('refresh_token');
				return relay(
					reply,
					await (token ? inTurn(token, answer) : answer())
				);
			});
		}
	});

	app.route({
		method: ['GET', 'POST', 'DELETE'],
		url: '/mcp',
		bodyLimit: 65_536,
		// Before the body is read.
		async onRequest(request, reply) {
			if (!originAllowed(request.headers.origin)) {
				return reply
					.status(403)
					.send({ code: ErrorCodes.FORBIDDEN, reason: 'ORIGIN' });
			}
			const caller = await admitted(request, reply);
			if (!caller) return reply;
			await assertRateLimit(
				request,
				'chat',
				`${caller.user.id} ${caller.clientId}`
			);
		},
		async handler(request, reply) {
			reply.header('cache-control', 'no-store');
			// Several calls in one request would count as one.
			if (Array.isArray(request.body)) {
				throw new HttpError(400, ErrorCodes.VALIDATION, 'BATCH');
			}
			// Again: a client can hold the body back until the right, the permission
			// or the token has ended.
			const caller = await admitted(request, reply);
			if (!caller) return reply;
			return relay(reply, await handleMcp(request, caller));
		},
	});

	/// The name of a client for the question; it is what the client says.
	app.get<{ Querystring: { client_id?: string } }>(
		'/api/v1/chat-clients/name',
		async (request) => {
			await requireUser(request);
			const name = await clientName(request.query.client_id ?? '');
			if (name === null) throw new HttpError(404, ErrorCodes.NOT_FOUND);
			return { name };
		}
	);

	/// Giving a right is like allowing the client: only in the web app.
	app.patch<{ Params: { id: string }; Body: { write?: unknown } | null }>(
		'/api/v1/chat-clients/:id',
		async (request, reply) => {
			const { user } = await requireWebSession(request);
			const write = request.body?.write;
			if (typeof write !== 'boolean' || (write && !env.MCP_WRITE)) {
				throw new HttpError(400, ErrorCodes.VALIDATION);
			}
			if (!(await setChatWriting(user.id, request.params.id, write))) {
				throw new HttpError(404, ErrorCodes.NOT_FOUND);
			}
			return reply.status(204).send();
		}
	);

	app.get('/api/v1/chat-clients', async (request) =>
		chatClientsOf((await requireUser(request)).id)
	);

	app.delete<{ Params: { id: string } }>(
		'/api/v1/chat-clients/:id',
		async (request, reply) => {
			const user = await requireUser(request);
			if (!(await revokeChatClient(user.id, request.params.id))) {
				throw new HttpError(404, ErrorCodes.NOT_FOUND);
			}
			return reply.status(204).send();
		}
	);
}
