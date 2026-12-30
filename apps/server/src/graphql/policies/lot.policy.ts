import { findLot, spacesOfLot } from '../../services/LotService.js';
import { ErrorCodes } from '../../utils/ErrorCodes.js';
import type { Context } from '../context.js';
import { gqlError } from '../errors.js';
import { assertCatalogRole, readableSpaceIds } from './product.policy.js';

/// A lot of the space's catalog, with the spaces that have or had it and that the
/// caller may read. Without any it is NOT_FOUND, as an unknown one.
/// `elsewhere`: there are others, which is all the caller learns of them.
export async function assertLotReadable(
	ctx: Pick<Context, 'user' | 'prisma'>,
	spaceId: string,
	lotId: string
) {
	const ownerKey = await assertCatalogRole(ctx, spaceId, 'viewer');
	const lot = await findLot(ownerKey, lotId);
	if (!lot) throw gqlError(ErrorCodes.NOT_FOUND);
	const all = await spacesOfLot(lot.id);
	const readable = await readableSpaceIds(ctx, ownerKey);
	const spaces = all.filter((s) => readable.includes(s.id));
	if (!spaces.length) throw gqlError(ErrorCodes.NOT_FOUND);
	return { lot, spaces, elsewhere: spaces.length < all.length };
}
