import Fastify, { type FastifyInstance } from 'fastify';
import { registerSpikeConnect } from './spike/connectMobile.js';

export function buildServer(
	options: { logger?: boolean; spikeConnect?: boolean } = {}
): FastifyInstance {
	const app = Fastify({ logger: options.logger ?? false });
	app.get('/health', () => ({ status: 'ok' }));
	if (options.spikeConnect ?? process.env.SPIKE_CONNECT === '1') {
		registerSpikeConnect(app);
	}
	return app;
}
