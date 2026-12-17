import type { FastifyInstance } from 'fastify';
import { assertRateLimit } from '../lib/rateLimits.js';
import {
	createMobileCode,
	exchangeMobileCode,
} from '../services/MobileSessionService.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';
import { requireSession } from './files.route.js';

/// 32 bytes, base64url without padding: the code and the PKCE challenge.
const base64url32 = { type: 'string', pattern: '^[A-Za-z0-9_-]{43}$' };

/// Connecting the app: the web app's `/connect-mobile` asks for a one-time
/// code bound to the app's PKCE challenge and sends the browser back into the
/// app; the app exchanges the code with its verifier for its own session.
export function registerMobileRoutes(app: FastifyInstance): void {
	app.post<{ Body: { challenge: string; state: string; redirect: string } }>(
		'/api/v1/mobile/codes',
		{
			schema: {
				body: {
					type: 'object',
					required: ['challenge', 'state', 'redirect'],
					properties: {
						challenge: base64url32,
						state: { type: 'string', minLength: 1, maxLength: 128 },
						redirect: { type: 'string', maxLength: 256 },
					},
				},
			},
		},
		async (request) => {
			const { user, session } = await requireSession(request);
			// An app session must not mint further app sessions.
			if (session.clientKind === 'mobile') {
				throw new HttpError(403, ErrorCodes.FORBIDDEN);
			}
			await assertRateLimit(request, 'connect', user.id);
			const { challenge, state, redirect } = request.body;
			return createMobileCode(user.id, challenge, state, redirect);
		}
	);

	// No session: the code and verifier are the proof. Rate limited per address.
	app.post<{ Body: { code: string; verifier: string; label?: string } }>(
		'/api/v1/mobile/token',
		{
			schema: {
				body: {
					type: 'object',
					required: ['code', 'verifier'],
					properties: {
						code: base64url32,
						verifier: {
							type: 'string',
							pattern: '^[A-Za-z0-9._~-]{43,128}$',
						},
						label: { type: 'string', minLength: 1, maxLength: 64 },
					},
				},
			},
		},
		async (request) => {
			await assertRateLimit(request, 'connect');
			const { code, verifier, label } = request.body;
			return exchangeMobileCode(code, verifier, label, request);
		}
	);
}
