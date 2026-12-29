import { fromNodeHeaders } from 'better-auth/node';
import type { FastifyRequest } from 'fastify';
import type { PrismaClient } from '../generated/prisma/client.js';
import prisma from '../database.js';
import { auth, sessionOf } from '../lib/auth.js';
import { createLoaders, type Loaders } from './dataloader/index.js';

type SessionResult = NonNullable<
	Awaited<ReturnType<typeof auth.api.getSession>>
>;
export type User = SessionResult['user'];
export type Session = SessionResult['session'];

export type Context = {
	user: User | null;
	session: Session | null;
	prisma: PrismaClient;
	/// DataLoaders per request; filled as the resolvers need them.
	loaders: Loaders;
	/// For the rate limits.
	request: FastifyRequest;
};

declare module 'mercurius' {
	// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- adds the fields of `Context`
	interface MercuriusContext extends Context {}
}

/// Cookie or `Authorization: Bearer` (the signed token of `set-auth-token`).
export async function createContext(request: FastifyRequest): Promise<Context> {
	const result = await sessionOf(fromNodeHeaders(request.headers));
	const user = result?.user ?? null;
	return {
		user,
		session: result?.session ?? null,
		prisma,
		loaders: createLoaders(prisma, user),
		request,
	};
}
