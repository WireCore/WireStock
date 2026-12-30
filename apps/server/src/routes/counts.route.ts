import type { FastifyInstance } from 'fastify';
import prisma from '../database.js';
import { assertCountRole } from '../graphql/policies/count.policy.js';
import { assertRateLimit } from '../lib/rateLimits.js';
import { protocolPdf } from '../services/CountProtocol.js';
import { getCount } from '../services/CountService.js';
import { fileLocale } from './export.route.js';
import { asHttp, requireUser } from './files.route.js';

export function registerCountRoutes(app: FastifyInstance): void {
	app.get<{
		Params: { id: string };
		Querystring: { locale?: 'de' | 'en' };
	}>(
		'/api/v1/counts/:id/protocol.pdf',
		{
			schema: {
				querystring: {
					type: 'object',
					properties: { locale: { enum: ['de', 'en'] } },
				},
			},
		},
		async (request, reply) => {
			const user = await requireUser(request);
			await assertRateLimit(request, 'export', user.id);
			const { id } = request.params;
			await asHttp(assertCountRole({ user, prisma }, id, 'viewer'));
			const locale = fileLocale(user, request.query.locale);
			const pdf = await protocolPdf(await getCount(id, locale), locale);
			const filename =
				locale === 'de'
					? 'Inventurprotokoll.pdf'
					: 'Stock-count-report.pdf';
			return reply
				.header('Content-Type', 'application/pdf')
				.header(
					'Content-Disposition',
					`attachment; filename="${filename}"`
				)
				.header('Cache-Control', 'private, no-store')
				.header('X-Content-Type-Options', 'nosniff')
				.send(pdf);
		}
	);
}
