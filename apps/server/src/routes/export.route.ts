import type { FastifyInstance, FastifyReply } from 'fastify';
import type { Readable } from 'node:stream';
import prisma from '../database.js';
import {
	assertCatalogRole,
	canSeePrices,
	readableSpaceIds,
	showsValues,
	visibleProductFilter,
} from '../graphql/policies/product.policy.js';
import { DateScalar } from '../graphql/scalars.js';
import { assertRateLimit } from '../lib/rateLimits.js';
import {
	EXPORT_KINDS,
	exportCsv,
	exportFilename,
	type ExportKind,
	type ExportLocale,
} from '../services/ExportService.js';
import {
	MOVEMENT_KINDS,
	type MovementKind,
} from '../services/HistoryService.js';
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

export const sendCsv = (
	reply: FastifyReply,
	filename: string,
	content: Readable | string
) => sendFile(reply, filename, 'text/csv; charset=utf-8', content);

export const sendFile = (
	reply: FastifyReply,
	filename: string,
	type: string,
	content: Readable | string | Buffer
) =>
	reply
		.header('Content-Type', type)
		.header(
			'Content-Disposition',
			`attachment; filename="${filename.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(filename)}`
		)
		.header('Cache-Control', 'private, no-store')
		.header('X-Content-Type-Options', 'nosniff')
		.send(content);

type HistoryQuery = Partial<
	Record<
		| 'productId'
		| 'locationId'
		| 'userId'
		| 'projectId'
		| 'kinds'
		| 'reference'
		| 'from'
		| 'to',
		string
	>
>;
const id = { type: 'string', maxLength: 64 };
const day = { type: 'string', format: 'date' };
const HISTORY = {
	type: 'object',
	properties: {
		productId: id,
		locationId: id,
		userId: id,
		projectId: id,
		// Separated by commas.
		kinds: {
			type: 'string',
			pattern: `^(${MOVEMENT_KINDS.join('|')})(,(${MOVEMENT_KINDS.join('|')}))*$`,
		},
		reference: { type: 'string', maxLength: 255 },
		from: day,
		to: day,
	},
};
/// Of the history as `movements` takes it: the file has what the page shows.
const historyFilter = ({ kinds, from, to, ...rest }: HistoryQuery) => ({
	...rest,
	kinds: kinds?.split(',') as MovementKind[] | undefined,
	from: from ? DateScalar.parseValue(from) : null,
	to: to ? DateScalar.parseValue(to) : null,
});

export function registerExportRoutes(app: FastifyInstance): void {
	app.get<{
		Params: { id: string; kind: string };
		Querystring: { locale?: string } & HistoryQuery;
	}>(
		'/api/v1/spaces/:id/export/:kind.csv',
		{ schema: { querystring: HISTORY } },
		async (request, reply) => {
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
			const { productWhere, spaceIds, prices, values, name } =
				await asHttp(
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
							spaceIds: await readableSpaceIds(
								{ user, prisma },
								ownerKey
							),
							prices: await canSeePrices(
								{ user, prisma },
								ownerKey
							),
							values: await showsValues(
								{ user, prisma },
								ownerKey,
								id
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
				spaceIds,
				prices,
				values,
				history: historyFilter(request.query),
			});
			return sendCsv(reply, filename, stream);
		}
	);
}
