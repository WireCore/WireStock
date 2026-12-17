import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';

// shortcut: spike for Phase 0, replaced by /connect-mobile in Release 1 (BAUPLAN 7.2)
// In-memory codes, no cleanup of unused ones; fine for a spike, Release 1 stores them in the database.
const CODE_TTL_MS = 60_000;
const codes = new Map<string, { challenge: string; expires: number }>();

const escapeHtml = (s: string) =>
	s
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');

export function registerSpikeConnect(app: FastifyInstance): void {
	app.get<{
		Querystring: { challenge?: string; state?: string; redirect?: string };
	}>('/spike/connect', (req, reply) => {
		const {
			challenge,
			state,
			redirect = 'wirestock://connect',
		} = req.query;
		if (
			!challenge ||
			!/^[A-Za-z0-9_-]{43}$/.test(challenge) ||
			!state ||
			state.length > 128 ||
			!/^(wirestock|exp):\/\//.test(redirect)
		) {
			return reply.code(400).send({ error: 'invalid_request' });
		}
		const code = randomBytes(32).toString('base64url');
		codes.set(code, { challenge, expires: Date.now() + CODE_TTL_MS });
		const href = escapeHtml(
			`${redirect}${redirect.includes('?') ? '&' : '?'}code=${code}&state=${encodeURIComponent(state)}`
		);
		return reply
			.type('text/html')
			.send(
				`<!doctype html><meta charset="utf-8"><title>WireStock</title><a href="${href}">Open WireStock</a>`
			);
	});

	app.post<{ Body: { code?: unknown; verifier?: unknown } }>(
		'/spike/connect/token',
		(req, reply) => {
			const { code, verifier } = req.body ?? {};
			const entry =
				typeof code === 'string' ? codes.get(code) : undefined;
			if (typeof code === 'string') codes.delete(code); // single use, also on failure
			if (
				!entry ||
				entry.expires < Date.now() ||
				typeof verifier !== 'string' ||
				createHash('sha256').update(verifier).digest('base64url') !==
					entry.challenge
			) {
				return reply.code(400).send({ error: 'invalid_grant' });
			}
			return { token: 'spike-ok' };
		}
	);
}
