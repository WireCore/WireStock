import type { SpaceRole } from '../../generated/prisma/client.js';
import { findLocation } from '../../services/LocationService.js';
import { ErrorCodes } from '../../utils/ErrorCodes.js';
import type { Context } from '../context.js';
import { gqlError } from '../errors.js';
import { assertSpaceRole } from './space.policy.js';

/// A live location the caller has `needed` in its space; unknown and invisible
/// ones are both NOT_FOUND.
export async function assertLocationRole(
	ctx: Pick<Context, 'user' | 'prisma'>,
	id: string,
	needed: SpaceRole
) {
	const location = await findLocation(id);
	if (!location) throw gqlError(ErrorCodes.NOT_FOUND);
	await assertSpaceRole(ctx, location.spaceId, needed);
	return location;
}
