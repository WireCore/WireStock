import type { FastifyInstance } from 'fastify';
import prisma from '../database.js';
import { assertValuation } from '../graphql/policies/valuation.policy.js';
import { DateScalar } from '../graphql/scalars.js';
import { assertRateLimit } from '../lib/rateLimits.js';
import { exportFilename } from '../services/ExportService.js';
import { valueCsv, valuePdf } from '../services/ValueReport.js';
import { dayIn } from '../services/StockService.js';
import { fileLocale, sendCsv, sendFile } from './export.route.js';
import { asHttp, requireUser } from './files.route.js';

export function registerValuationRoutes(app: FastifyInstance): void {
	app.get<{
		Params: { id: string; type: 'csv' | 'pdf' };
		Querystring: {
			locale?: 'de' | 'en';
			day?: string;
			locationId?: string;
			category?: string;
			unpriced?: boolean;
		};
	}>(
		'/api/v1/spaces/:id/value.:type(csv|pdf)',
		{
			schema: {
				querystring: {
					type: 'object',
					properties: {
						locale: { enum: ['de', 'en'] },
						day: { type: 'string', format: 'date' },
						locationId: { type: 'string', maxLength: 64 },
						category: { type: 'string', maxLength: 255 },
						unpriced: { type: 'boolean' },
					},
				},
			},
		},
		async (request, reply) => {
			const user = await requireUser(request);
			await assertRateLimit(request, 'export', user.id);
			const { id, type } = request.params;
			await asHttp(assertValuation({ user, prisma }, id, true));
			const space = await prisma.space.findUniqueOrThrow({
				where: { id },
				select: { id: true, name: true, timezone: true },
			});
			const { day, locationId, category, unpriced } = request.query;
			const locale = fileLocale(user, request.query.locale);
			const of = {
				space,
				locale,
				filter: {
					day: day ? DateScalar.parseValue(day) : null,
					locationId: locationId ?? null,
					category,
					unpriced,
				},
			};
			const filename = exportFilename(
				space.name,
				locale === 'de' ? 'Lagerwert' : 'stock-value',
				day ??
					dayIn(space.timezone, new Date(), 0)
						.toISOString()
						.slice(0, 10),
				type
			);
			return type === 'csv'
				? sendCsv(reply, filename, await valueCsv(of))
				: sendFile(
						reply,
						filename,
						'application/pdf',
						await valuePdf(of)
					);
		}
	);
}
