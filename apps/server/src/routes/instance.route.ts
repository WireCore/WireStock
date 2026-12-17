import type { FastifyInstance } from 'fastify';
import { describe } from '../services/InstanceService.js';

export function registerInstanceRoutes(app: FastifyInstance): void {
	// Public: the sign-in page needs to know whether to offer registration.
	app.get('/api/v1/instance', () => describe());
}
