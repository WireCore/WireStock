import type { FastifyInstance } from 'fastify';
import prisma from '../database.js';
import { assertRateLimit } from '../lib/rateLimits.js';
import {
	type LabelFormat,
	type LabelKind,
	labels,
	labelsPdf,
} from '../services/LabelService.js';
import { fileLocale } from './export.route.js';
import { asHttp, requireUser } from './files.route.js';

/// POST: 500 ids do not fit into a URL.
export function registerLabelRoutes(app: FastifyInstance): void {
	app.post<{
		Params: { id: string };
		Body: {
			kind: LabelKind;
			ids: string[];
			format: LabelFormat;
			locale?: 'de' | 'en';
		};
	}>(
		'/api/v1/spaces/:id/labels.pdf',
		{
			schema: {
				body: {
					type: 'object',
					required: ['kind', 'ids', 'format'],
					properties: {
						kind: { enum: ['location', 'product', 'device'] },
						ids: {
							type: 'array',
							minItems: 1,
							items: { type: 'string', maxLength: 64 },
						},
						format: { enum: ['a4', 'roll62'] },
						locale: { enum: ['de', 'en'] },
					},
				},
			},
		},
		async (request, reply) => {
			const user = await requireUser(request);
			await assertRateLimit(request, 'export', user.id);
			const { kind, ids, format } = request.body;
			const locale = fileLocale(user, request.body.locale);
			const items = await asHttp(
				labels({ user, prisma }, request.params.id, kind, ids)
			);
			const title = locale === 'de' ? 'Etiketten' : 'Labels';
			const pdf = await labelsPdf(items, format, title, locale);
			return reply
				.header('Content-Type', 'application/pdf')
				.header(
					'Content-Disposition',
					`attachment; filename="${title}.pdf"`
				)
				.header('Cache-Control', 'private, no-store')
				.header('X-Content-Type-Options', 'nosniff')
				.send(pdf);
		}
	);
}
