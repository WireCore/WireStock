import type { FastifyInstance } from 'fastify';
import { GraphQLError } from 'graphql';
import mercurius, { defaultErrorFormatter } from 'mercurius';
import { ErrorCodes } from '../utils/ErrorCodes.js';
import { createContext } from './context.js';
import { resolvers } from './resolvers.js';
import { schema } from './schema/index.js';

export function registerGraphql(app: FastifyInstance): void {
	app.register(mercurius, {
		schema,
		resolvers,
		context: createContext,
		graphiql: process.env.NODE_ENV !== 'production',
		queryDepth: 10,
		subscription: true,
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
				return new GraphQLError('Internal error', {
					nodes: e.nodes,
					path: e.path,
					extensions: { code: ErrorCodes.INTERNAL },
				});
			});
			return defaultErrorFormatter(
				{ ...result, errors: masked },
				context
			);
		},
	});
}
