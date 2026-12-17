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
			const { token } = request.params;
			// Only the two shapes reach the database: an org invitation id
			// (32) or a base64url token (43); the rest gets the same 404.
			const invite =
				token.length === 32 || token.length === 43
					? await lookupInvite(token)
					: null;
			if (!invite) throw new HttpError(404, ErrorCodes.NOT_FOUND);
			return invite;
		}
	);
}
