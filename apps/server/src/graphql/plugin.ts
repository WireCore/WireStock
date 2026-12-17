import type { FastifyInstance } from 'fastify';
import mercurius from 'mercurius';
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
	});
}
