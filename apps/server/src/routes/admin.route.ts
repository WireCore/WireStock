import type { FastifyInstance, FastifyRequest } from 'fastify';
import { fromNodeHeaders } from 'better-auth/node';
import prisma from '../database.js';
import { assertInstanceAdmin } from '../graphql/policies/instance.policy.js';
import { createResetLink, sessionOf } from '../lib/auth.js';
import { env } from '../lib/env.js';
import { assertRateLimit } from '../lib/rateLimits.js';
import { createInvite } from '../services/InviteService.js';
import {
	assertHasSecondFactor,
	assertTwoFactorSetUp,
	setRequired,
} from '../services/TwoFactorPolicyService.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';

/// Invitations and passwords are WireCloud's in `wirecloud` mode.
function refuseInWireCloudMode(): void {
	if (env.AUTH_MODE === 'wirecloud') {
		throw new HttpError(403, ErrorCodes.FORBIDDEN, 'WIRECLOUD');
	}
}

/// The signed-in instance admin, or 401 A-AUTH / 403 A-FORBIDDEN.
async function requireAdmin(request: FastifyRequest) {
	const session = await sessionOf(fromNodeHeaders(request.headers));
	if (!session) throw new HttpError(401, ErrorCodes.AUTH);
	await assertTwoFactorSetUp(session.user);
	assertInstanceAdmin(session.user);
	return session.user;
}

export function registerAdminRoutes(app: FastifyInstance): void {
	app.get('/api/v1/admin/users', async (request) => {
		await requireAdmin(request);
		return prisma.user.findMany({
			select: {
				id: true,
				name: true,
				email: true,
				role: true,
				twoFactorEnabled: true,
				createdAt: true,
			},
			orderBy: { createdAt: 'asc' },
		});
	});

	app.post<{ Body: { email?: string } | undefined }>(
		'/api/v1/admin/invites',
		{
			schema: {
				body: {
					type: 'object',
					properties: {
						email: {
							type: 'string',
							format: 'email',
							maxLength: 255,
						},
					},
					additionalProperties: false,
				},
			},
		},
		async (request, reply) => {
			refuseInWireCloudMode();
			const admin = await requireAdmin(request);
			await assertRateLimit(request, 'invite', admin.id);
			const { link } = await createInvite(admin.id, request.body?.email);
			return reply.status(201).send({ link });
		}
	);

	app.post<{ Params: { id: string } }>(
		'/api/v1/admin/users/:id/reset-link',
		async (request) => {
			refuseInWireCloudMode();
			await requireAdmin(request);
			const user = await prisma.user.findUnique({
				where: { id: request.params.id },
				select: { email: true },
			});
			if (!user) throw new HttpError(404, ErrorCodes.NOT_FOUND);
			return { link: await createResetLink(user.email) };
		}
	);

	app.put<{ Body: { require2fa: boolean } }>(
		'/api/v1/admin/settings',
		{
			schema: {
				body: {
					type: 'object',
					properties: { require2fa: { type: 'boolean' } },
					required: ['require2fa'],
					additionalProperties: false,
				},
			},
		},
		async (request, reply) => {
			const admin = await requireAdmin(request);
			// An admin may demand it only once their own account has it.
			if (request.body.require2fa) assertHasSecondFactor(admin);
			await setRequired(request.body.require2fa);
			return reply.status(204).send();
		}
	);
}
