import type { FastifyInstance } from 'fastify';
import { Readable } from 'node:stream';
import prisma from '../database.js';
import type { AuditArea } from '../generated/prisma/client.js';
import { auditView } from '../graphql/policies/audit.policy.js';
import { assertRateLimit } from '../lib/rateLimits.js';
import { auditPage } from '../services/AuditService.js';
import { areaWord, auditWords } from '../services/AuditWords.js';
import {
	BOM,
	csvLine,
	exportFilename,
	type ExportLocale,
	formats,
} from '../services/ExportService.js';
import { fileLocale, sendCsv } from './export.route.js';
import { asHttp, requireUser } from './files.route.js';

const HEADERS = {
	de: ['Zeit', 'Person', 'Bereich der Änderung', 'Geändert', 'Was'],
	en: ['Time', 'Person', 'Area', 'Changed', 'What'],
};

export function registerAuditRoutes(app: FastifyInstance): void {
	app.get<{
		Params: { id: string };
		Querystring: {
			locale?: ExportLocale;
			area?: AuditArea;
			personId?: string;
			from?: string;
			to?: string;
		};
	}>(
		'/api/v1/spaces/:id/changes.csv',
		{
			schema: {
				querystring: {
					type: 'object',
					properties: {
						locale: { enum: ['de', 'en'] },
						area: {
							enum: [
								'catalog',
								'locations',
								'access',
								'settings',
							],
						},
						personId: { type: 'string', maxLength: 191 },
						from: { type: 'string', format: 'date-time' },
						to: { type: 'string', format: 'date-time' },
					},
				},
			},
		},
		async (request, reply) => {
			const user = await requireUser(request);
			await assertRateLimit(request, 'export', user.id);
			const { id } = request.params;
			const { area, personId, from, to } = request.query;
			const view = await asHttp(auditView({ user, prisma }, id));
			const locale = fileLocale(user, request.query.locale);
			const { name, timezone } = await prisma.space.findUniqueOrThrow({
				where: { id },
				select: { name: true, timezone: true },
			});
			const { time } = formats(locale, timezone);
			const filter = {
				area,
				personId,
				from: from ? new Date(from) : null,
				to: to ? new Date(to) : null,
			};
			async function* rows() {
				// eslint-disable-next-line security/detect-object-injection -- closed union
				yield BOM + csvLine(HEADERS[locale], locale);
				let cursor: string | null = null;
				do {
					const page = await auditPage(view, filter, cursor, 500);
					for (const e of page.entries) {
						const words = auditWords(e, locale);
						yield csvLine(
							[
								time(e.at),
								words.person,
								areaWord(e.area, locale),
								words.changed,
								words.what.join('; '),
							],
							locale
						);
					}
					cursor = page.cursor;
				} while (cursor);
			}
			const day = new Date().toISOString().slice(0, 10);
			return sendCsv(
				reply,
				exportFilename(name, 'changes', day),
				Readable.from(rows())
			);
		}
	);
}
