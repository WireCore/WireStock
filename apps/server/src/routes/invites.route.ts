import type { FastifyInstance } from 'fastify';
import { assertRateLimit } from '../lib/rateLimits.js';
import { lookupInvite } from '../services/InviteService.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';

export function registerInviteRoutes(app: FastifyInstance): void {
	// Public: the register page prefills the invited address. `warn` keeps
	// the token in the path out of the request log.
	app.get<{ Params: { token: string } }>(
		'/api/v1/invites/:token',
		{ logLevel: 'warn' },
		async (request) => {
			await assertRateLimit(request, 'inviteLookup');
			const invite = await lookupInvite(request.params.token);
			if (!invite) throw new HttpError(404, ErrorCodes.NOT_FOUND);
			return invite;
		}
	);
}
