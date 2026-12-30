import type { FastifyInstance } from 'fastify';
import prisma from '../database.js';
import { assertLotReadable } from '../graphql/policies/lot.policy.js';
import { assertRateLimit } from '../lib/rateLimits.js';
import { exportFilename } from '../services/ExportService.js';
import { traceCsv, tracePdf } from '../services/LotReport.js';
import { lotTrace } from '../services/LotService.js';
import { fileLocale, sendCsv, sendFile } from './export.route.js';
import { asHttp, requireUser } from './files.route.js';

export function registerLotRoutes(app: FastifyInstance): void {
	app.get<{
		Params: { id: string; lotId: string; type: 'csv' | 'pdf' };
		Querystring: { locale?: 'de' | 'en' };
	}>(
		'/api/v1/spaces/:id/lots/:lotId/trace.:type(csv|pdf)',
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
			const { id, lotId, type } = request.params;
			const found = await asHttp(
				assertLotReadable({ user, prisma }, id, lotId)
			);
			const { timezone } = await prisma.space.findUniqueOrThrow({
				where: { id },
				select: { timezone: true },
			});
			const locale = fileLocale(user, request.query.locale);
			const trace = await lotTrace(found);
			const filename = exportFilename(
				`${trace.product.name} ${trace.lot.code}`,
				'trace',
				new Date().toISOString().slice(0, 10),
				type
			);
			const options = { locale, timezone };
			return type === 'csv'
				? sendCsv(reply, filename, await traceCsv(trace, options))
				: sendFile(
						reply,
						filename,
						'application/pdf',
						await tracePdf(trace, options)
					);
		}
	);
}
