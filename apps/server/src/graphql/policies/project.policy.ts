import type { SpaceRole } from '../../generated/prisma/client.js';
import { activeModules, assertModule } from '../../services/modules.js';
import { findProject, isUsedIn } from '../../services/ProjectService.js';
import { ErrorCodes } from '../../utils/ErrorCodes.js';
import type { Context } from '../context.js';
import { gqlError, withHttpErrors } from '../errors.js';
import {
	assertCatalogRole,
	readableSpaceIds,
	showsValues,
} from './product.policy.js';

type PolicyContext = Pick<Context, 'user' | 'prisma'>;

/// The catalog of the space while its module is on, for a caller with `needed`
/// there: viewers read projects, members create, edit and close them, managers
/// delete them.
export async function assertProjects(
	ctx: PolicyContext,
	spaceId: string,
	needed: SpaceRole
) {
	const ownerKey = await assertCatalogRole(ctx, spaceId, needed);
	await withHttpErrors(assertModule(ctx.prisma, spaceId, 'projects'));
	return ownerKey;
}

/// A project of the catalog, else NOT_FOUND, with the spaces the caller may read
/// and whether what its material is worth is shown.
/// With the module off one the space booked on, which its history shows.
export async function assertProject(
	ctx: PolicyContext,
	spaceId: string,
	id: string,
	needed: SpaceRole
) {
	const ownerKey = await assertCatalogRole(ctx, spaceId, needed);
	const modules = await activeModules(ctx.prisma, spaceId);
	if (!modules.includes('projects') && !(await isUsedIn(spaceId, id)))
		throw gqlError(ErrorCodes.VALIDATION, undefined, 'MODULE_OFF');
	const project = await findProject(ownerKey, id);
	if (!project) throw gqlError(ErrorCodes.NOT_FOUND);
	const spaceIds = await readableSpaceIds(ctx, ownerKey);
	const values = await showsValues(ctx, ownerKey, spaceId);
	return { ownerKey, project, spaceIds, values };
}
