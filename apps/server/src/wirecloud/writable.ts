import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { gqlError } from '../graphql/errors.js';
import { env } from '../lib/env.js';
import { ErrorCodes } from '../utils/ErrorCodes.js';

/// A write refused because of the WireCloud plan state: 409 `WC-SUS`, the
/// reason says what is suspended (`PRIVATE_ACCESS`, later the organisation).
export const suspended = (reason: string) =>
	gqlError(ErrorCodes.WIRECLOUD_SUSPENDED, undefined, reason);

/// The one guard of every write into a space (called by the space policies):
/// in `wirecloud` mode a personal space whose owner has no private access is
/// read-only. Reads and the CSV export never call it; a no-op in local mode.
export async function assertOwnerWritable(
	db: Pick<PrismaClient, 'space'> | Prisma.TransactionClient,
	spaceId: string
): Promise<void> {
	if (env.AUTH_MODE !== 'wirecloud') return;
	const space = await db.space.findUnique({
		where: { id: spaceId },
		select: { ownerUser: { select: { privateAccess: true } } },
	});
	if (space?.ownerUser && !space.ownerUser.privateAccess) {
		throw suspended('PRIVATE_ACCESS');
	}
}

/// A personal space needs private access in `wirecloud` mode.
export async function assertMayCreatePersonal(
	db: Pick<PrismaClient, 'user'>,
	userId: string
): Promise<void> {
	if (env.AUTH_MODE !== 'wirecloud') return;
	const user = await db.user.findUnique({
		where: { id: userId },
		select: { privateAccess: true },
	});
	if (!user?.privateAccess) {
		throw gqlError(ErrorCodes.FORBIDDEN, undefined, 'PRIVATE_ACCESS');
	}
}
