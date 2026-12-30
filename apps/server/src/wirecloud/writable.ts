import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { gqlError } from '../graphql/errors.js';
import { env } from '../lib/env.js';
import { ErrorCodes } from '../utils/ErrorCodes.js';

/// A write refused because of the WireCloud plan state: 409 `WC-SUS`, the
/// reason says what is suspended (`PRIVATE_ACCESS`, later the organisation).
export const suspended = (reason: string) =>
	gqlError(ErrorCodes.WIRECLOUD_SUSPENDED, undefined, reason);

/// An owner WireCloud suspended (organisation or private access) is read-only.
export async function assertNotSuspended(
	db: Pick<PrismaClient, 'suspension'> | Prisma.TransactionClient,
	ownerKey: string
): Promise<void> {
	if (env.AUTH_MODE !== 'wirecloud') return;
	if (await db.suspension.findUnique({ where: { ownerKey } })) {
		throw suspended('SUSPENDED');
	}
}

/// Why a space is read-only (`PRIVATE_ACCESS`, `SUSPENDED`) or null; always
/// null in local mode. The one rule behind the write guard and the web banner.
export async function readOnlyReason(
	db: Pick<PrismaClient, 'space' | 'suspension'> | Prisma.TransactionClient,
	spaceId: string
): Promise<'PRIVATE_ACCESS' | 'SUSPENDED' | null> {
	if (env.AUTH_MODE !== 'wirecloud') return null;
	const space = await db.space.findUnique({
		where: { id: spaceId },
		select: {
			ownerUserId: true,
			organizationId: true,
			ownerUser: { select: { privateAccess: true } },
		},
	});
	if (!space) return null;
	if (space.ownerUser && !space.ownerUser.privateAccess)
		return 'PRIVATE_ACCESS';
	const ownerKey = space.organizationId
		? `o:${space.organizationId}`
		: `u:${space.ownerUserId}`;
	return (await db.suspension.findUnique({ where: { ownerKey } }))
		? 'SUSPENDED'
		: null;
}

/// The one guard of every write into a space (called by the space policies, and
/// where a viewer's print has to make a label code):
/// in `wirecloud` mode a personal space whose owner has no private access, and
/// every space of a suspended owner, is read-only. Reads and the CSV export
/// never call it; a no-op in local mode (the migration and the WireCloud
/// events write through services and never come here).
export async function assertOwnerWritable(
	db: Pick<PrismaClient, 'space' | 'suspension'> | Prisma.TransactionClient,
	spaceId: string
): Promise<void> {
	const reason = await readOnlyReason(db, spaceId);
	if (reason) throw suspended(reason);
}

/// A personal space needs private access in `wirecloud` mode.
export async function assertMayCreatePersonal(
	db: Pick<PrismaClient, 'user' | 'suspension'>,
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
	await assertNotSuspended(db, `u:${userId}`);
}
