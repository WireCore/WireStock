import { findFile } from '../../services/FileService.js';
import { findProduct, type OwnerKey } from '../../services/ProductService.js';
import prisma from '../../database.js';
import { ErrorCodes } from '../../utils/ErrorCodes.js';
import type { Context } from '../context.js';
import { gqlError } from '../errors.js';
import { visibleProductFilter } from './product.policy.js';
import { canReadSpace } from './space.policy.js';

type PolicyContext = Pick<Context, 'user' | 'prisma'>;

/// Whether `fileId` is the image of a product of the owner's catalog or of a
/// location in one of the owner's spaces.
async function isAttached(ownerKey: OwnerKey, fileId: string) {
	const isOrg = ownerKey.startsWith('o:');
	const owner = ownerKey.slice(2);
	const location = await prisma.location.findFirst({
		where: {
			imageFileId: fileId,
			deletedAt: null,
			space: isOrg ? { organizationId: owner } : { ownerUserId: owner },
		},
		select: { id: true },
	});
	if (location) return true;
	return (
		(await prisma.product.findFirst({
			where: {
				imageFileId: fileId,
				deletedAt: null,
				...(isOrg ? { organizationId: owner } : { ownerUserId: owner }),
			},
			select: { id: true },
		})) !== null
	);
}

/// A file the caller may read: the image of a product they see or of a
/// location in a space they read; an unattached one only for its creator.
/// Anything else is NOT_FOUND.
export async function assertFileReadable(ctx: PolicyContext, id: string) {
	const file = await findFile(id);
	const userId = ctx.user?.id;
	if (!file || !userId) throw gqlError(ErrorCodes.NOT_FOUND);
	const product = await findProduct(
		await visibleProductFilter(ctx, file.ownerKey),
		{ imageFileId: id }
	);
	if (product) return file;
	const locations = await prisma.location.findMany({
		where: { imageFileId: id, deletedAt: null },
		select: { spaceId: true },
	});
	for (const { spaceId } of locations) {
		if (await canReadSpace(ctx, spaceId)) return file;
	}
	if (file.createdById === userId && !(await isAttached(file.ownerKey, id))) {
		return file;
	}
	throw gqlError(ErrorCodes.NOT_FOUND);
}

/// A file a manager may attach as an image in the catalog of `ownerKey`: one
/// of that owner uploaded by the caller or already attached there.
export async function assertFileAttachable(
	ctx: PolicyContext,
	ownerKey: OwnerKey,
	id: string
) {
	const file = await findFile(id);
	if (
		!file ||
		file.ownerKey !== ownerKey ||
		!(file.createdById === ctx.user?.id || (await isAttached(ownerKey, id)))
	) {
		throw gqlError(ErrorCodes.NOT_FOUND);
	}
	return file;
}
