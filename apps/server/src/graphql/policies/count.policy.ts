import type { SpaceRole } from '../../generated/prisma/client.js';
import { findCount } from '../../services/CountService.js';
import { ErrorCodes } from '../../utils/ErrorCodes.js';
import type { Context } from '../context.js';
import { gqlError } from '../errors.js';
import { assertSpaceRole } from './space.policy.js';

/// A stock count the caller has `needed` for in its space; unknown and
/// invisible ones are both NOT_FOUND.
export async function assertCountRole(
	ctx: Pick<Context, 'user' | 'prisma'>,
	id: string,
	needed: SpaceRole
) {
	const session = await findCount(id);
	if (!session) throw gqlError(ErrorCodes.NOT_FOUND);
	await assertSpaceRole(ctx, session.spaceId, needed);
	return session;
}
