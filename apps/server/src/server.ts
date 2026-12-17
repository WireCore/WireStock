import Fastify, { type FastifyInstance } from 'fastify';
import { registerGraphql } from './graphql/plugin.js';
import { registerAdminRoutes } from './routes/admin.route.js';
import { registerAuthRoutes } from './routes/auth.route.js';
import { registerFileRoutes } from './routes/files.route.js';
import { registerInstanceRoutes } from './routes/instance.route.js';
import { registerSpikeConnect } from './spike/connectMobile.js';
import { ErrorCodes, HttpError } from './utils/ErrorCodes.js';

export function buildServer(
	options: { logger?: boolean; spikeConnect?: boolean } = {}
): FastifyInstance {
	const app = Fastify({ logger: options.logger ?? false });
	// REST errors are `{ code }`; details stay in the log.
	app.setErrorHandler((error, request, reply) => {
		if (error instanceof HttpError) {
			return reply.status(error.status).send({
				code: error.code,
				...(error.reason && { reason: error.reason }),
			});
		}
		const status = (error as { statusCode?: number }).statusCode ?? 500;
		if (status < 500) {
			return reply.status(status).send({
				code: ErrorCodes.VALIDATION,
				...(status === 413 && { reason: 'SIZE' }),
			});
		}
		request.log.error(error);
		return reply.status(500).send({ code: ErrorCodes.INTERNAL });
	});
	app.get('/health', () => ({ status: 'ok' }));
	registerAuthRoutes(app);
	registerInstanceRoutes(app);
	registerAdminRoutes(app);
	registerFileRoutes(app);
	registerGraphql(app);
	if (options.spikeConnect ?? process.env.SPIKE_CONNECT === '1') {
		registerSpikeConnect(app);
	}
	return app;
}
