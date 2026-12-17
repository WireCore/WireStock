import type { FastifyInstance } from 'fastify';
import prisma from '../database.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';
import { requireSession } from './files.route.js';

/// The user's own sessions (web and app). better-auth's `list-sessions` is
/// not used: it returns the session tokens to the browser.
export function registerSessionRoutes(app: FastifyInstance): void {
	app.get('/api/v1/sessions', async (request) => {
		const { user, session } = await requireSession(request);
		const rows = await prisma.session.findMany({
			where: { userId: user.id, expiresAt: { gt: new Date() } },
			orderBy: { createdAt: 'desc' },
		});
		return rows.map((row) => ({
			id: row.id,
			kind: row.clientKind,
			// The app's device name; for the web the browser.
			label: row.deviceLabel ?? row.userAgent,
			createdAt: row.createdAt,
			lastUsedAt: row.updatedAt,
			current: row.id === session.id,
		}));
	});

	// Another user's session is invisible: NOT_FOUND.
	app.delete<{ Params: { id: string } }>(
		'/api/v1/sessions/:id',
		async (request, reply) => {
			const { user } = await requireSession(request);
			const { count } = await prisma.session.deleteMany({
				where: { id: request.params.id, userId: user.id },
			});
			if (count === 0) throw new HttpError(404, ErrorCodes.NOT_FOUND);
			return reply.status(204).send();
		}
	);
}
