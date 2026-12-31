import type { FastifyInstance } from 'fastify';
import prisma from '../database.js';
import { assertOrder } from '../graphql/policies/order.policy.js';
import { assertRateLimit } from '../lib/rateLimits.js';
import { exportFilename } from '../services/ExportService.js';
import { orderPdf } from '../services/OrderPdf.js';
import { fileLocale, sendFile } from './export.route.js';
import { asHttp, requireUser } from './files.route.js';

export function registerOrderRoutes(app: FastifyInstance): void {
	app.get<{
		Params: { id: string; orderId: string };
		Querystring: { locale?: 'de' | 'en' };
	}>(
		'/api/v1/spaces/:id/orders/:orderId/order.pdf',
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
			const { id, orderId } = request.params;
			const { order, prices } = await asHttp(
				assertOrder({ user, prisma }, id, orderId, 'viewer')
			);
			const { name, timezone, organization } =
				await prisma.space.findUniqueOrThrow({
					where: { id },
					select: {
						name: true,
						timezone: true,
						organization: { select: { name: true } },
					},
				});
			const locale = fileLocale(user, request.query.locale);
			const [draft, kind] =
				locale === 'de'
					? ['Entwurf', 'Bestellung']
					: ['Draft', 'order'];
			return sendFile(
				reply,
				exportFilename(
					`${order.number ?? draft} ${order.supplier.name}`,
					kind,
					new Date().toISOString().slice(0, 10),
					'pdf'
				),
				'application/pdf',
				await orderPdf(
					order,
					organization ? `${organization.name}, ${name}` : name,
					{ locale, timezone, prices }
				)
			);
		}
	);
}
