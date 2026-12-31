import { fromNodeHeaders } from 'better-auth/node';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { type DocumentNode, GraphQLError, Kind, visit } from 'graphql';
import mercurius from 'mercurius';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { sessionOf } from '../lib/auth.js';
import { ErrorCodes } from '../utils/ErrorCodes.js';
import { createContext } from './context.js';
import { gqlError } from './errors.js';
import { resolvers } from './resolvers.js';
import { schema } from './schema/index.js';

/// Of a query text; parsing costs memory long before anything is checked.
export const MAX_QUERY_TOKENS = 1000;
const MAX_BODY = 4 * 1024 * 1024;
const MAX_ANONYMOUS_BODY = 1024 * 1024;

/// Before the body is read: a large one, or one that does not say its size, is
/// for signed-in callers only. (Node reads no more than the announced size.)
/// Answers itself: mercurius' error handler would turn a throw into INTERNAL.
async function largeBodyGuard(request: FastifyRequest, reply: FastifyReply) {
	const { 'content-length': length, 'transfer-encoding': encoding } =
		request.headers;
	const bytes = encoding ? 0 : Number(length ?? 0);
	if (!encoding && bytes <= MAX_ANONYMOUS_BODY) return;
	if (
		bytes <= MAX_BODY &&
		(await sessionOf(fromNodeHeaders(request.headers)))
	)
		return;
	// Whatever still arrives is not worth reading.
	return reply
		.status(413)
		.header('connection', 'close')
		.send({ code: ErrorCodes.VALIDATION, reason: 'SIZE' });
}

/// Root fields that read a whole space or work through thousands of lines, up
/// to half a second each. Our apps ask for one per request; under aliases a
/// small request could ask for 60 and stop the server for seconds.
const LARGE_FIELDS = new Set([
	'cancelCount',
	'changes',
	'closeCount',
	'countSession',
	'countSessions',
	'importPreview',
	'lowStock',
	'orders',
	'reopenCount',
	'shoppingList',
	'stock',
	'stockTotals',
	'submitCount',
]);
const MAX_LARGE_FIELDS = 4;

function assertFewLargeFields({ definitions }: DocumentNode) {
	const fragments = new Map(
		definitions.flatMap((d) =>
			d.kind === Kind.FRAGMENT_DEFINITION
				? [[d.name.value, d.selectionSet] as const]
				: []
		)
	);
	for (const d of definitions) {
		if (d.kind !== Kind.OPERATION_DEFINITION) continue;
		let found = 0;
		// Each fragment once: used again it is the same field, and fragments of
		// fragments could double without end.
		const sets = new Set([d.selectionSet]);
		for (const set of sets) {
			for (const node of set.selections) {
				if (node.kind === Kind.FIELD)
					found += Number(LARGE_FIELDS.has(node.name.value));
				else if (node.kind === Kind.INLINE_FRAGMENT)
					sets.add(node.selectionSet);
				else sets.add(fragments.get(node.name.value)!);
			}
		}
		if (found > MAX_LARGE_FIELDS) {
			throw gqlError(
				ErrorCodes.VALIDATION,
				`At most ${MAX_LARGE_FIELDS} of these in one request: ${[...LARGE_FIELDS].join(', ')}`,
				'TOO_MANY'
			);
		}
	}
}

const MIN_GZIP = 64 * 1024;
const gzipped = promisify(gzip);

/// Large answers to the app: the first load of a space takes megabytes. Not for
/// callers with a cookie, whose browser a foreign page could make ask again
/// and again to guess a secret from the size (BREACH).
async function compress(
	{ headers }: FastifyRequest,
	reply: FastifyReply,
	payload: unknown
) {
	if (
		typeof payload !== 'string' ||
		payload.length < MIN_GZIP ||
		headers.cookie ||
		!headers.authorization ||
		!/\bgzip\b/.test(String(headers['accept-encoding']))
	)
		return payload;
	reply.header('content-encoding', 'gzip').removeHeader('content-length');
	return gzipped(payload);
}

export function registerGraphql(app: FastifyInstance): void {
	const production = process.env.NODE_ENV === 'production';
	app.register(mercurius, {
		schema,
		resolvers,
		context: createContext,
		graphiql: !production,
		queryDepth: 10,
		// The largest query of our apps has about 80 tokens.
		graphql: { parseOptions: { maxTokens: MAX_QUERY_TOKENS } },
		// `importPreview` takes up to 5,000 lines in one request.
		additionalRouteOptions: {
			bodyLimit: MAX_BODY,
			onRequest: largeBodyGuard,
			onSend: compress,
		},
		// Unexpected errors (DB, bugs) are logged, never shown to the client.
		errorFormatter: (result, context) => {
			const known = new Set<unknown>(Object.values(ErrorCodes));
			// Our own codes and mercurius' (validation, depth) are not internal.
			const isInternal = (e: GraphQLError) =>
				e.originalError &&
				!known.has(e.extensions.code) &&
				!/^MER_ERR_/.test(
					(e.originalError as { code?: string }).code ?? ''
				);
			const masked = (result.errors ?? []).map((e) => {
				if (!isInternal(e)) return e;
				context.app.log.error(e.originalError);
				// Prisma: a row that is there no longer, e.g. somebody else
				// deleted it after the policy had found it.
				const gone =
					(e.originalError as { code?: string }).code === 'P2025';
				const code = gone ? ErrorCodes.NOT_FOUND : ErrorCodes.INTERNAL;
				return new GraphQLError(gone ? code : 'Internal error', {
					nodes: e.nodes,
					path: e.path,
					extensions: { code },
				});
			});
			return mercurius.defaultErrorFormatter(
				{ ...result, errors: masked },
				context
			);
		},
	}).after(() => {
		app.graphql.addHook('preExecution', (_schema, document) =>
			assertFewLargeFields(document)
		);
		if (!production) return;
		// Anonymous clients get no schema. Checked before execution, as
		// mercurius skips validation for queries it has cached.
		// (`visit`, not `validate`: mercurius' schema is from graphql's CJS build.)
		app.graphql.addHook('preExecution', (_schema, document, context) => {
			if (context.user) return;
			visit(document, {
				Field(node) {
					if (
						node.name.value === '__schema' ||
						node.name.value === '__type'
					)
						throw gqlError(ErrorCodes.AUTH);
				},
			});
		});
	});
}
