import rateLimit, { normalizeIP } from '@fastify/rate-limit';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';
import { env } from './env.js';

/// Without a user (`auth`, the app's token exchange) they count per address,
/// else per user.
const LIMITS = {
	auth: { max: 10, timeWindow: '1 minute' },
	connect: { max: 10, timeWindow: '1 minute' },
	invite: { max: 30, timeWindow: '1 hour' },
	upload: { max: 30, timeWindow: '1 minute' },
	export: { max: 20, timeWindow: '1 minute' },
	/// A preview works through up to 5,000 lines; the web app asks for one per
	/// check and one per start of an import.
	importPreview: { max: 20, timeWindow: '1 minute' },
	lookup: { max: 60, timeWindow: '1 minute' },
	/// Opened labels, and the preview while ticking what to print.
	label: { max: 120, timeWindow: '1 minute' },
	/// While typing, and up to six pictures per result list.
	wcpdSearch: { max: 120, timeWindow: '1 minute' },
	wcpdImage: { max: 300, timeWindow: '1 minute' },
	/// Calls of one chat client for one person.
	chat: { max: 120, timeWindow: '1 minute' },
	/// Calls of the write tools for one person through all chat clients, also
	/// refused and invalid ones.
	chatWrite: { max: 30, timeWindow: '1 minute' },
	/// Questions to one person; each may fetch a client's description.
	chatAsk: { max: 10, timeWindow: '1 minute' },
	/// Callers nobody knows, per address: claude.ai's people share a few.
	chatUnknown: { max: 600, timeWindow: '1 minute' },
	inviteLookup: { max: 20, timeWindow: '1 minute' },
	/// WireCloud's event delivery: batches with retries, generous.
	events: { max: 300, timeWindow: '1 minute' },
};
type LimitName = keyof typeof LIMITS;
type Limiter = ReturnType<FastifyInstance['createRateLimit']>;

declare module 'fastify' {
	interface FastifyInstance {
		rateLimiters: Record<LimitName, Limiter>;
	}
}

// The user a request counts for; read by the key generator.
const userOf = new WeakMap<FastifyRequest, string>();

/// shortcut: the counters live in the memory of one process, so each instance
/// counts on its own; give @fastify/rate-limit a shared store (Redis) once
/// WireStock runs as several instances.
export function registerRateLimits(app: FastifyInstance): void {
	app.register(rateLimit, {
		global: false,
		keyGenerator: (request) =>
			userOf.get(request) ?? normalizeIP(request.ip),
	}).after(() => {
		app.decorate(
			'rateLimiters',
			Object.fromEntries(
				Object.entries(LIMITS).map(([name, limit]) => [
					name,
					app.createRateLimit(limit),
				])
			) as Record<LimitName, Limiter>
		);
	});
}

/// Counts the request against `name`, per user when `userId` is given, else
/// per address; over the limit 429 `RATE_LIMIT`.
export async function assertRateLimit(
	request: FastifyRequest,
	name: LimitName,
	userId?: string
): Promise<void> {
	if (!env.RATE_LIMITS) return;
	if (userId) userOf.set(request, `u:${userId}`);
	// eslint-disable-next-line security/detect-object-injection -- closed union
	const result = await request.server.rateLimiters[name](request);
	if (!result.isAllowed && result.isExceeded) {
		throw new HttpError(429, ErrorCodes.RATE_LIMIT);
	}
}
