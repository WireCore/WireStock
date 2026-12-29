import multipart from '@fastify/multipart';
import { fromNodeHeaders } from 'better-auth/node';
import { GraphQLError } from 'graphql';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import prisma from '../database.js';
import { assertFileReadable } from '../graphql/policies/file.policy.js';
import { assertCatalogRole } from '../graphql/policies/product.policy.js';
import { sessionOf } from '../lib/auth.js';
import { assertRateLimit } from '../lib/rateLimits.js';
import { getObject } from '../lib/storage.js';
import {
	createFile,
	MAX_FILE_SIZE,
	previewOf,
	slots,
} from '../services/FileService.js';
import { fetchWcpdImage } from '../services/WcpdClient.js';
import { assertTwoFactorSetUp } from '../services/TwoFactorPolicyService.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';

// Each may hold up to `MAX_FILE_SIZE` in memory.
const inDownloadSlot = slots(4);

const STATUS: Partial<Record<string, number>> = {
	[ErrorCodes.AUTH]: 401,
	[ErrorCodes.FORBIDDEN]: 403,
	[ErrorCodes.NOT_FOUND]: 404,
	[ErrorCodes.WIRECLOUD_SUSPENDED]: 409,
	[ErrorCodes.WIRECLOUD_LIMIT]: 409,
};

/// The policies throw GraphQL errors; REST answers them as `{ code }`.
export async function asHttp<T>(work: Promise<T>): Promise<T> {
	try {
		return await work;
	} catch (error) {
		if (error instanceof GraphQLError) {
			const { code, reason, ...extra } = error.extensions as {
				code: ErrorCodes;
				reason?: string;
				limit?: string;
				max?: number;
			};
			// eslint-disable-next-line security/detect-object-injection -- code from our own enum
			const status = STATUS[code] ?? 400;
			throw new HttpError(status, code, reason, {
				...(extra.limit && { limit: extra.limit }),
				...(extra.max != null && { max: extra.max }),
			});
		}
		throw error;
	}
}

/// The signed-in session (cookie or bearer) with its user.
export async function requireSession(request: FastifyRequest) {
	const session = await sessionOf(fromNodeHeaders(request.headers));
	if (!session) throw new HttpError(401, ErrorCodes.AUTH);
	await assertTwoFactorSetUp(session.user);
	return session;
}

export async function requireUser(request: FastifyRequest) {
	return (await requireSession(request)).user;
}

export function registerFileRoutes(app: FastifyInstance): void {
	app.register(multipart, { limits: { fileSize: MAX_FILE_SIZE, files: 1 } });

	app.post<{ Querystring: { spaceId?: string } }>(
		'/api/v1/files',
		async (request) => {
			const user = await requireUser(request);
			await assertRateLimit(request, 'upload', user.id);
			const { spaceId } = request.query;
			if (!spaceId) throw new HttpError(400, ErrorCodes.VALIDATION);
			const ownerKey = await asHttp(
				assertCatalogRole({ user, prisma }, spaceId, 'member')
			);
			const part = await request.file();
			if (!part || part.fieldname !== 'file') {
				throw new HttpError(400, ErrorCodes.VALIDATION);
			}
			// Over the limit this throws a 413, answered as VALIDATION.
			const data = await part.toBuffer();
			const file = await createFile(ownerKey, user.id, data, true);
			return { id: file.id };
		}
	);

	// Pictures of WCPD suggestions go through the server: the content security
	// policy allows no other host, and the WCPD never sees the users.
	app.get<{ Params: { id: string } }>(
		'/api/v1/wcpd/images/:id',
		async (request, reply) => {
			const user = await requireUser(request);
			await assertRateLimit(request, 'wcpdImage', user.id);
			const { id } = request.params;
			if (!/^[\da-f-]{36}$/i.test(id))
				throw new HttpError(404, ErrorCodes.NOT_FOUND);
			const preview = await inDownloadSlot(async () => {
				const data = await fetchWcpdImage(id);
				return data && previewOf(data);
			});
			if (!preview) throw new HttpError(404, ErrorCodes.NOT_FOUND);
			reply.header('Cache-Control', 'private, max-age=86400');
			reply.header('X-Content-Type-Options', 'nosniff');
			reply.header('Content-Type', 'image/webp');
			return reply.send(preview);
		}
	);

	for (const [path, variant] of [
		['/api/v1/files/:id', 'key'],
		['/api/v1/files/:id/thumb', 'thumbKey'],
	] as const) {
		app.get<{ Params: { id: string } }>(path, async (request, reply) => {
			const user = await requireUser(request);
			const file = await asHttp(
				assertFileReadable({ user, prisma }, request.params.id)
			);
			// eslint-disable-next-line security/detect-object-injection -- closed union
			const object = await getObject(file[variant]);
			reply.header('Cache-Control', 'private, max-age=3600');
			reply.header('X-Content-Type-Options', 'nosniff');
			reply.header(
				'Content-Type',
				variant === 'key' ? file.mime : 'image/webp'
			);
			if (object.length != null)
				reply.header('Content-Length', object.length);
			return reply.send(object.body);
		});
	}
}
