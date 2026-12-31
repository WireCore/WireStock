import helmet from '@fastify/helmet';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { join } from 'node:path';
import { registerGraphql } from './graphql/plugin.js';
import { env } from './lib/env.js';
import { originGuard } from './lib/originGuard.js';
import { registerRateLimits } from './lib/rateLimits.js';
import { registerAdminRoutes } from './routes/admin.route.js';
import { registerAuditRoutes } from './routes/audit.route.js';
import { registerAuthRoutes } from './routes/auth.route.js';
import { registerCountRoutes } from './routes/counts.route.js';
import { registerExportRoutes } from './routes/export.route.js';
import { registerFileRoutes } from './routes/files.route.js';
import { registerInstanceRoutes } from './routes/instance.route.js';
import { registerInviteRoutes } from './routes/invites.route.js';
import { registerLabelRoutes } from './routes/labels.route.js';
import { registerLotRoutes } from './routes/lots.route.js';
import { registerMcpRoutes } from './routes/mcp.route.js';
import { registerMobileRoutes } from './routes/mobile.route.js';
import { registerProjectRoutes } from './routes/projects.route.js';
import { registerOrderRoutes } from './routes/orders.route.js';
import { registerSessionRoutes } from './routes/sessions.route.js';
import { registerValuationRoutes } from './routes/valuation.route.js';
import { registerWireCloudRoutes } from './routes/wirecloud.route.js';
import { ErrorCodes, HttpError } from './utils/ErrorCodes.js';

export function buildServer(
	options: {
		logger?: boolean;
		/// Where the log goes instead of stdout (tests).
		logStream?: { write(line: string): void };
	} = {}
): FastifyInstance {
	const trust = env.TRUST_PROXY;
	const app = Fastify({
		logger: options.logger
			? { serializers: { req: logRequest }, stream: options.logStream }
			: false,
		// A hop count trusts that many proxies next to the server.
		trustProxy:
			typeof trust === 'number'
				? (_address: string, hop: number) => hop < trust
				: trust,
	});
	if (process.env.NODE_ENV === 'production') registerHelmet(app);
	registerRateLimits(app);
	app.addHook('onRequest', originGuard);
	// REST errors are `{ code }`; details stay in the log.
	app.setErrorHandler((error, request, reply) => {
		if (error instanceof HttpError) {
			return reply.status(error.status).send({
				code: error.code,
				...(error.reason && { reason: error.reason }),
				...error.extra,
			});
		}
		const status = (error as { statusCode?: number }).statusCode ?? 500;
		if (status < 500) {
			if (status === 429) {
				return reply.status(429).send({ code: ErrorCodes.RATE_LIMIT });
			}
			return reply.status(status).send({
				code: ErrorCodes.VALIDATION,
				...(status === 413 && { reason: 'SIZE' }),
			});
		}
		request.log.error(error);
		return reply.status(500).send({ code: ErrorCodes.INTERNAL });
	});
	const web = env.WEB_DIST;
	if (web) registerWeb(app, web);
	// Page loads of client-side routes get the web app; anything else that is
	// missing (API, GraphQL, a hashed asset) is a JSON 404.
	app.setNotFoundHandler((request, reply) => {
		if (
			web &&
			(request.method === 'GET' || request.method === 'HEAD') &&
			request.headers.accept?.includes('text/html') &&
			!NOT_SPA.test(request.url)
		) {
			return reply.sendFile('index.html');
		}
		return reply.status(404).send({ code: ErrorCodes.NOT_FOUND });
	});
	app.get('/health', () => ({ status: 'ok' }));
	registerAuthRoutes(app);
	registerInstanceRoutes(app);
	registerInviteRoutes(app);
	registerAdminRoutes(app);
	registerFileRoutes(app);
	registerExportRoutes(app);
	registerAuditRoutes(app);
	registerLabelRoutes(app);
	registerCountRoutes(app);
	registerLotRoutes(app);
	registerOrderRoutes(app);
	registerProjectRoutes(app);
	registerValuationRoutes(app);
	if (env.MCP) registerMcpRoutes(app);
	registerMobileRoutes(app);
	registerSessionRoutes(app);
	registerWireCloudRoutes(app);
	registerGraphql(app);
	return app;
}

/// Method and path only: query strings (reset, invite and verify tokens) and
/// the org invitation id in the path are secrets.
const logRequest = (request: FastifyRequest) => ({
	method: request.method,
	url: request.url
		.split('?')[0]
		?.replace(/^\/org-invite\/[^/]+/, '/org-invite/***'),
	remoteAddress: request.ip,
});

const NOT_SPA = /^\/(api|graphi?ql|health|\.well-known|assets|wc|mcp)(\/|\?|$)/;

/// The built web app. Vite hashes everything under assets/, so those files
/// never change; index.html must be fetched fresh after an update.
function registerWeb(app: FastifyInstance, root: string): void {
	app.register(fastifyStatic, {
		root,
		cacheControl: false,
		setHeaders: (reply, path) => {
			reply.header(
				'cache-control',
				path.startsWith(join(root, 'assets/'))
					? 'public, max-age=31536000, immutable'
					: 'no-cache'
			);
		},
	});
}

/// Security headers; the CSP lets the barcode scanner (zxing) run its
/// WebAssembly and shows uploaded and captured images.
function registerHelmet(app: FastifyInstance): void {
	const origin = new URL(env.PUBLIC_URL);
	app.register(helmet, {
		contentSecurityPolicy: {
			directives: {
				scriptSrc: ["'self'", "'wasm-unsafe-eval'"],
				imgSrc: ["'self'", 'blob:', 'data:'],
				connectSrc: [
					"'self'",
					`${origin.protocol === 'https:' ? 'wss' : 'ws'}://${origin.host}`,
				],
				// An instance on plain http (LAN) would otherwise break.
				upgradeInsecureRequests:
					origin.protocol === 'https:' ? [] : null,
			},
		},
	});
}
