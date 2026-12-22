import type { FastifyInstance } from 'fastify';
import { env } from '../lib/env.js';
import { assertRateLimit } from '../lib/rateLimits.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';
import { verifyAdminToken } from '../wirecloud/adminToken.js';
import { ROLES } from '../wirecloud/contract.js';
import {
	applyEvents,
	type ContractEventInput,
	EVENT_TYPES,
} from '../wirecloud/events.js';

/// Off in `local` mode (404); read per request like the other mode checks.
function assertWireCloud(): void {
	if (env.AUTH_MODE !== 'wirecloud') {
		throw new HttpError(404, ErrorCodes.NOT_FOUND);
	}
}

/// The admin API of the tool contract (`VERTRAG.md` 7): the tool's
/// description and WireCloud's events. Called by WireCloud with a bearer, no
/// cookie, so the origin guard does not apply.
export function registerWireCloudRoutes(app: FastifyInstance): void {
	app.get('/.well-known/wirecloud-tool.json', () => {
		assertWireCloud();
		return {
			contract_version: 1,
			tool: 'wirestock',
			audience: env.WIRECLOUD_AUDIENCE,
			role_keys: ROLES,
			capabilities: {
				teams: true,
				events: true,
				limits: env.WIRECLOUD_PLAN_LIMITS,
			},
			project_shares: 'tool',
			admin_api: '/wc/v1',
			events: EVENT_TYPES,
			wirecloud_url:
				env.WIRECLOUD_PUBLIC_URL?.replace(/\/+$/, '') ?? null,
		};
	});

	app.post<{ Body: { events: ContractEventInput[] } }>(
		'/wc/v1/events',
		{
			// The token is checked before the body is read; a snapshot of a
			// large instance is big.
			bodyLimit: 16 * 1024 * 1024,
			onRequest: async (request, reply) => {
				assertWireCloud();
				await assertRateLimit(request, 'events');
				if (
					!(await verifyAdminToken(
						request.headers.authorization,
						'events:write'
					))
				) {
					return reply.status(401).send({ error: 'invalid_token' });
				}
			},
			schema: {
				// Only what every event needs; the fields of each type are
				// checked per event, so a malformed one is rejected, not the batch.
				body: {
					type: 'object',
					required: ['events'],
					properties: {
						events: {
							type: 'array',
							minItems: 1,
							maxItems: 100,
							items: {
								type: 'object',
								required: ['id', 'type', 'sequence'],
								properties: {
									id: {
										type: 'string',
										minLength: 1,
										maxLength: 191,
									},
									type: { type: 'string', maxLength: 191 },
									sequence: { type: 'integer', minimum: 0 },
								},
							},
						},
					},
				},
			},
		},
		(request) => applyEvents(request.body.events)
	);
}
