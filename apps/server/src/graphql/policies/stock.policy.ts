import type { Context } from '../context.js';
import { assertProductRole } from './product.policy.js';
import { assertSpaceRole } from './space.policy.js';

/// Booking is for members of the space. A product given by id must be one the
/// caller sees (never booked by a guessed id); a product by code or name is
/// resolved by the service in the owner's whole catalog. A merged product
/// counts as the one that was kept.
export async function assertBookingRole(
	ctx: Pick<Context, 'user' | 'prisma'>,
	input: { spaceId: string; productId?: string | null }
) {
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
}
