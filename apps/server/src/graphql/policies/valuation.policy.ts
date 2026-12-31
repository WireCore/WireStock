import { assertModule } from '../../services/modules.js';
import type { Context } from '../context.js';
import { withHttpErrors } from '../errors.js';
import { assertSpaceRole } from './space.policy.js';

/// Average prices and the value of the stock of a space: only for its managers,
/// while its module is on. `read`: also while the owner may not write.
export async function assertValuation(
	ctx: Pick<Context, 'user' | 'prisma'>,
	spaceId: string,
	read = false
) {
	await assertSpaceRole(ctx, spaceId, 'manager', read);
	await withHttpErrors(assertModule(ctx.prisma, spaceId, 'valuation'));
}
