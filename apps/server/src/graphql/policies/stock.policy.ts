import { ownerOfSpace } from '../../services/ProductService.js';
import { ErrorCodes } from '../../utils/ErrorCodes.js';
import type { Context } from '../context.js';
import { gqlError } from '../errors.js';
import { assertProductRole, canSeePrices } from './product.policy.js';
import { assertSpaceRole } from './space.policy.js';

/// Booking is for members of the space. A product given by id must be one the
/// caller sees (never booked by a guessed id); a product by code or name is
/// resolved by the service in the owner's whole catalog. A merged product
/// counts as the one that was kept. What comes back from a project was taken
/// from a space of the same catalog the caller may read. A price is only for
/// those who see prices.
export async function assertBookingRole(
	ctx: Pick<Context, 'user' | 'prisma'>,
	input: {
		spaceId: string;
		productId?: string | null;
		takenFromSpaceId?: string | null;
		unitPrice?: string | null;
	}
) {
	if (input.takenFromSpaceId)
		await assertSpaceRole(ctx, input.takenFromSpaceId, 'viewer');
	if (input.productId) {
		await assertProductRole(
			ctx,
			input.spaceId,
			input.productId,
			'member',
			true
		);
	} else {
		await assertSpaceRole(ctx, input.spaceId, 'member');
	}
	if (
		input.takenFromSpaceId &&
		(await ownerOfSpace(input.takenFromSpaceId, ctx.prisma)) !==
			(await ownerOfSpace(input.spaceId, ctx.prisma))
	)
		throw gqlError(ErrorCodes.NOT_FOUND);
	if (
		input.unitPrice != null &&
		!(await canSeePrices(
			ctx,
			await ownerOfSpace(input.spaceId, ctx.prisma)
		))
	)
		throw gqlError(ErrorCodes.FORBIDDEN);
}
