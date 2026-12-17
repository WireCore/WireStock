import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { makeSignature } from 'better-auth/crypto';
import type { FastifyRequest } from 'fastify';
import prisma from '../database.js';
import { auth } from '../lib/auth.js';
import { env } from '../lib/env.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';

/// How long a connect code can be exchanged.
const CODE_MS = 60_000;
/// At most this many app sessions per account; a new one ends the oldest.
const MAX_APP_SESSIONS = 10;

const sha256 = (value: string) => createHash('sha256').update(value).digest();

/// `wirestock://connect` always; Expo Go's `exp://<host>/--/connect` only
/// with `ALLOW_EXPO_REDIRECT=1` (development).
function allowedRedirect(redirect: string): boolean {
	return (
		redirect === 'wirestock://connect' ||
		(env.ALLOW_EXPO_REDIRECT &&
			/^exp:\/\/[\w.:-]+\/--\/connect$/.test(redirect))
	);
}

/// A one-time code for the app of `userId`, bound to its PKCE `challenge`
/// (base64url SHA-256 of the verifier), as the link back into the app. Only
/// the code's hash is stored; expired codes go first.
export async function createMobileCode(
	userId: string,
	challenge: string,
	state: string,
	redirect: string
) {
	if (!allowedRedirect(redirect)) {
		throw new HttpError(400, ErrorCodes.VALIDATION, 'REDIRECT');
	}
	const code = randomBytes(32).toString('base64url');
	await prisma.mobileConnectCode.deleteMany({
		where: { expiresAt: { lt: new Date() } },
	});
	await prisma.mobileConnectCode.create({
		data: {
			codeHash: sha256(code),
			challenge,
			userId,
			expiresAt: new Date(Date.now() + CODE_MS),
		},
	});
	return {
		redirectTo: `${redirect}?code=${code}&state=${encodeURIComponent(state)}`,
	};
}

/// The signed bearer token of a new app session for `code` and its PKCE
/// `verifier`. The code is gone after this call whatever the outcome, so a
/// wrong verifier burns it; unknown, expired, used and wrong all give the
/// same 400 VALIDATION/CODE.
export async function exchangeMobileCode(
	code: string,
	verifier: string,
	label: string | undefined,
	request: FastifyRequest
) {
	const row = await prisma.mobileConnectCode.findUnique({
		where: { codeHash: sha256(code) },
	});
	// The delete is the single-use gate: of two exchanges of one code only
	// one removes the row (one atomic statement; a read-then-delete
	// transaction fails under MariaDB's snapshot isolation instead).
	const used =
		row &&
		(await prisma.mobileConnectCode.deleteMany({ where: { id: row.id } }))
			.count === 1;
	const found = used ? row : null;
	const expected = Buffer.from(found?.challenge ?? '');
	const actual = Buffer.from(sha256(verifier).toString('base64url'));
	if (
		!found ||
		found.expiresAt.getTime() <= Date.now() ||
		expected.length !== actual.length ||
		!timingSafeEqual(expected, actual)
	) {
		throw new HttpError(400, ErrorCodes.VALIDATION, 'CODE');
	}
	return { token: await createMobileSession(found.userId, label, request) };
}

/// A better-auth session marked as app session, in the signed form the
/// `bearer` plugin (`requireSignature`) accepts. Ends the oldest app sessions
/// beyond `MAX_APP_SESSIONS`; web sessions do not count.
async function createMobileSession(
	userId: string,
	label: string | undefined,
	request: FastifyRequest
) {
	const ctx = await auth.$context;
	const created = await ctx.internalAdapter.createSession(userId, false, {
		userAgent: request.headers['user-agent'] ?? '',
		ipAddress: request.ip,
		clientKind: 'mobile',
		deviceLabel: label ?? null,
	});
	await prisma
		.$transaction(async (tx) => {
			// Parallel connects of one account trim one after the other.
			await tx.$queryRaw`SELECT id FROM User WHERE id = ${userId} FOR UPDATE`;
			const older = await tx.session.findMany({
				where: {
					userId,
					clientKind: 'mobile',
					id: { not: created.id },
				},
				orderBy: { createdAt: 'desc' },
				skip: MAX_APP_SESSIONS - 1,
				select: { id: true },
			});
			if (older.length) {
				await tx.session.deleteMany({
					where: { id: { in: older.map((s) => s.id) } },
				});
			}
		})
		.catch(async (error: unknown) => {
			// No token nobody got may live on; failing too, it must not hide `error`.
			await prisma.session
				.deleteMany({ where: { id: created.id } })
				.catch(() => undefined);
			throw error;
		});
	return `${created.token}.${await makeSignature(created.token, ctx.secret)}`;
}
