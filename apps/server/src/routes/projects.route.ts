import type { FastifyInstance } from 'fastify';
import prisma from '../database.js';
import { assertProject } from '../graphql/policies/project.policy.js';
import { assertRateLimit } from '../lib/rateLimits.js';
import { exportFilename } from '../services/ExportService.js';
import { materialCsv, materialPdf } from '../services/ProjectReport.js';
import { projectText } from '../services/projectName.js';
import { fileLocale, sendCsv, sendFile } from './export.route.js';
import { asHttp, requireUser } from './files.route.js';

export function registerProjectRoutes(app: FastifyInstance): void {
	app.get<{
		Params: { id: string; projectId: string; type: 'csv' | 'pdf' };
		Querystring: { locale?: 'de' | 'en' };
	}>(
		'/api/v1/spaces/:id/projects/:projectId/material.:type(csv|pdf)',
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
			const { id, projectId, type } = request.params;
			const { project, spaceIds, values } = await asHttp(
				assertProject({ user, prisma }, id, projectId, 'viewer')
			);
			const { timezone } = await prisma.space.findUniqueOrThrow({
				where: { id },
				select: { timezone: true },
			});
			const locale = fileLocale(user, request.query.locale);
			const filename = exportFilename(
				projectText(project),
				'material',
				new Date().toISOString().slice(0, 10),
				type
			);
			const options = { locale, timezone, values };
			return type === 'csv'
				? sendCsv(
						reply,
						filename,
						await materialCsv(project.id, spaceIds, options)
					)
				: sendFile(
						reply,
						filename,
						'application/pdf',
						await materialPdf(project, spaceIds, options)
					);
		}
	);
}
