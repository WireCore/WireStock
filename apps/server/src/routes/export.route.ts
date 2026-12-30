import type { FastifyInstance } from 'fastify';
import prisma from '../database.js';
import {
	assertCatalogRole,
	visibleProductFilter,
} from '../graphql/policies/product.policy.js';
import { assertRateLimit } from '../lib/rateLimits.js';
import {
	EXPORT_KINDS,
	exportCsv,
	exportFilename,
	type ExportKind,
	type ExportLocale,
} from '../services/ExportService.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';
import { asHttp, requireUser } from './files.route.js';

const isLocale = (v: unknown): v is ExportLocale => v === 'de' || v === 'en';

/// The language of a file: the one asked for, else the account's.
export function fileLocale(
	user: object,
	requested?: ExportLocale
): ExportLocale {
	const own = (user as { locale?: unknown }).locale;
	// The instance locale is 'de' (InstanceService.describe).
	return requested ?? (isLocale(own) ? own : 'de');
}

export function registerExportRoutes(app: FastifyInstance): void {
	app.get<{
		Params: { id: string; kind: string };
		Querystring: { locale?: string };
	}>('/api/v1/spaces/:id/export/:kind.csv', async (request, reply) => {
		const user = await requireUser(request);
		await assertRateLimit(request, 'export', user.id);
		const { id, kind } = request.params;
		if (!EXPORT_KINDS.includes(kind)) {
			throw new HttpError(404, ErrorCodes.NOT_FOUND);
		}
		const requested = request.query.locale;
		if (requested !== undefined && !isLocale(requested)) {
			throw new HttpError(400, ErrorCodes.VALIDATION);
		}
		const locale = fileLocale(user, requested);
		const { productWhere, name } = await asHttp(
			(async () => {
				const ownerKey = await assertCatalogRole(
					{ user, prisma },
					id,
					'viewer'
				);
				const space = await prisma.space.findUniqueOrThrow({
					where: { id },
					select: { name: true },
				});
				return {
					productWhere: await visibleProductFilter(
						{ user, prisma },
						ownerKey
					),
					name: space.name,
				};
			})()
		);
		const filename = exportFilename(
			name,
			kind,
			new Date().toISOString().slice(0, 10)
		);
		// Headers only after the queries ran, so an error stays plain JSON.
		const stream = await exportCsv({
			spaceId: id,
			kind: kind as ExportKind,
			locale,
			productWhere,
		});
		reply.header('Content-Type', 'text/csv; charset=utf-8');
		reply.header(
			'Content-Disposition',
			`attachment; filename="${filename.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(filename)}`
		);
		reply.header('Cache-Control', 'private, no-store');
		reply.header('X-Content-Type-Options', 'nosniff');
		return reply.send(stream);
	});
}
