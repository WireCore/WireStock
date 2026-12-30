import type { FastifyInstance } from 'fastify';
import { GraphQLError, visit } from 'graphql';
import mercurius from 'mercurius';
import { ErrorCodes } from '../utils/ErrorCodes.js';
import { createContext } from './context.js';
import { gqlError } from './errors.js';
import { resolvers } from './resolvers.js';
import { schema } from './schema/index.js';

export function registerGraphql(app: FastifyInstance): void {
	const production = process.env.NODE_ENV === 'production';
	app.register(mercurius, {
		schema,
		resolvers,
		context: createContext,
		graphiql: !production,
		queryDepth: 10,
		subscription: true,
		// `importPreview` takes a whole file (at most 10 MB) in one request.
		additionalRouteOptions: { bodyLimit: 16 * 1024 * 1024 },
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
			return mercurius.defaultErrorFormatter(
				{ ...result, errors: masked },
				context
			);
		},
	}).after(() => {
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
