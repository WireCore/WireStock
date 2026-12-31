import prisma from '../database.js';
import type {
	Location,
	LocationType,
	Prisma,
} from '../generated/prisma/client.js';
import { conflictError } from '../graphql/errors.js';
import { changed, record, spaceScope } from './AuditService.js';
import { OPEN_COUNT } from './CountState.js';
import { imageUrl } from './FileService.js';
import { imageChange } from './ProductService.js';
import { lockSpace } from './SpaceService.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';

function invalid(message: string, reason?: string): never {
	throw Object.assign(new HttpError(400, ErrorCodes.VALIDATION, reason), {
		message,
	});
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function cleanName(name: string): string {
	const trimmed = name.trim();
	if (!trimmed || trimmed.length > 255) invalid('Invalid name');
	return trimmed;
}

/// The location as the API returns it (the `extensions.current` of a CONFLICT).
const view = (l: Location) => ({
	id: l.id,
	spaceId: l.spaceId,
	parentId: l.parentId,
	name: l.name,
	type: l.type,
	movable: l.movable,
	imageUrl: imageUrl(l.imageFileId),
	revision: l.revision,
});

/// All live locations of a space.
export const listLocations = (spaceId: string) =>
	prisma.location.findMany({
		where: { spaceId, deletedAt: null },
		orderBy: [{ name: 'asc' }, { createdAt: 'asc' }],
	});

/// A live location, or null.
export const findLocation = (id: string) =>
	prisma.location.findFirst({ where: { id, deletedAt: null } });

async function parentIn(
	tx: Prisma.TransactionClient,
	spaceId: string,
	parentId: string
): Promise<Location> {
	const parent = await tx.location.findFirst({
		where: { id: parentId, deletedAt: null },
	});
	if (!parent || parent.spaceId !== spaceId) invalid('Invalid parent');
	return parent;
}

const recordLocation = (
	tx: Prisma.TransactionClient,
	userId: string,
	{ id, name, spaceId }: Location,
	change: {
		action: string;
		before?: Record<string, unknown>;
		after?: Record<string, unknown>;
	}
) =>
	record(
		tx,
		spaceScope(spaceId),
		{ userId },
		{ area: 'locations', kind: 'location', id, name, ...change }
	);

export async function createLocation(
	userId: string,
	input: {
		spaceId: string;
		parentId?: string | null;
		name: string;
		type: LocationType;
		movable?: boolean | null;
	}
) {
	const name = cleanName(input.name);
	// Under the space lock, so the parent is not deleted meanwhile.
	return prisma.$transaction(
		async (tx) => {
			await lockSpace(tx, input.spaceId);
			if (input.parentId)
				await parentIn(tx, input.spaceId, input.parentId);
			const location = await tx.location.create({
				data: {
					spaceId: input.spaceId,
					parentId: input.parentId ?? null,
					name,
					type: input.type,
					movable: input.movable ?? false,
				},
			});
			await recordLocation(tx, userId, location, { action: 'create' });
			return location;
		},
		{ isolationLevel: 'ReadCommitted' }
	);
}

/// Applies `data` and records what it changes. Null when the location is gone
/// or not at `revision`.
const write = (
	userId: string,
	id: string,
	revision: number | undefined,
	data: Partial<Pick<Location, 'name' | 'type' | 'movable' | 'imageFileId'>>
) =>
	prisma.$transaction(
		async (tx) => {
			// Locks the row: what is read then is what `data` replaces.
			const { count } = await tx.location.updateMany({
				where: { id, revision, deletedAt: null },
				data: { revision: { increment: 1 } },
			});
			if (!count) return null;
			const where = { id };
			const before = await tx.location.findUniqueOrThrow({ where });
			await tx.location.updateMany({ where, data });
			const now = await tx.location.findUniqueOrThrow({ where });
			const { name, type, movable, imageFileId } = now;
			const diff = changed(before, { name, type, movable });
			const image = imageChange(before.imageFileId, imageFileId);
			if (diff ?? image) {
				await recordLocation(tx, userId, now, {
					action: 'update',
					before: { ...diff?.before, ...image?.before },
					after: { ...diff?.after, ...image?.after },
				});
			}
			return now;
		},
		{ isolationLevel: 'ReadCommitted' }
	);

/// Applies `input` when the caller saw the current revision, else CONFLICT.
export async function updateLocation(
	userId: string,
	location: Location,
	input: {
		name?: string | null;
		type?: LocationType | null;
		movable?: boolean | null;
		revision: number;
	}
) {
	const written = await write(userId, location.id, input.revision, {
		...(input.name != null && { name: cleanName(input.name) }),
		...(input.type != null && { type: input.type }),
		...(input.movable != null && { movable: input.movable }),
	});
	if (written) return written;
	const current = await findLocation(location.id);
	if (!current) invalid('Location is gone');
	throw conflictError(view(current));
}

/// Sets the image (a file of this owner, checked by the policy).
export const setImage = async (
	userId: string,
	location: Location,
	fileId: string | null
) =>
	(await write(userId, location.id, undefined, { imageFileId: fileId })) ??
	invalid('Location is gone');

/// The location with all its descendants' ids.
export function subtreeIds(all: Location[], rootId: string): string[] {
	const ids = [rootId];
	for (const id of ids) {
		for (const l of all) if (l.parentId === id) ids.push(l.id);
	}
	return ids;
}

/// Soft delete of the location and its sub-locations; refused while any holds
/// stock or is part of an open stock count. Under the space lock, so no booking adds stock meanwhile.
export async function deleteLocation(
	userId: string,
	location: Location,
	revision: number
) {
	if (location.revision !== revision) {
		throw conflictError(view(location));
	}
	await prisma.$transaction(
		async (tx) => {
			await lockSpace(tx, location.spaceId);
			const all = await tx.location.findMany({
				where: { spaceId: location.spaceId, deletedAt: null },
			});
			const ids = subtreeIds(all, location.id);
			const stock = await tx.stockItem.count({
				where: { locationId: { in: ids }, quantity: { not: 0 } },
			});
			if (stock) invalid('Location holds stock', 'HAS_STOCK');
			const counts = await tx.countPlace.count({
				where: {
					locationId: { in: ids },
					session: { status: { in: [...OPEN_COUNT] } },
				},
			});
			if (counts) invalid('Location is being counted', 'IN_COUNT');
			const { count } = await tx.location.updateMany({
				where: { id: location.id, revision, deletedAt: null },
				data: { deletedAt: new Date(), revision: { increment: 1 } },
			});
			if (!count) throw conflictError(view(location));
			await tx.location.updateMany({
				where: { id: { in: ids.slice(1) }, deletedAt: null },
				data: { deletedAt: new Date(), revision: { increment: 1 } },
			});
			await tx.productSpaceSetting.updateMany({
				where: { defaultLocationId: { in: ids } },
				data: { defaultLocationId: null, revision: { increment: 1 } },
			});
			await tx.purchaseOrder.updateMany({
				where: { locationId: { in: ids } },
				data: { locationId: null, revision: { increment: 1 } },
			});
			await recordLocation(tx, userId, location, {
				action: 'delete',
				...(ids.length > 1 && {
					after: { sublocations: ids.length - 1 },
				}),
			});
		},
		{ isolationLevel: 'ReadCommitted' }
	);
	return true;
}

/// Moves a live movable container under another location of its space (or to
/// the top level); never into itself or its descendants. Runs in the
/// transaction of `StockService.moveContainer`, which holds the space lock.
export async function moveContainer(
	tx: Prisma.TransactionClient,
	userId: string,
	location: Location,
	toParentId: string | null
) {
	const all = await tx.location.findMany({
		where: { spaceId: location.spaceId, deletedAt: null },
	});
	const live =
		all.find((l) => l.id === location.id) ?? invalid('Location is gone');
	if (!live.movable) invalid('Location is not movable');
	if (toParentId) {
		if (!all.some((l) => l.id === toParentId)) invalid('Invalid parent');
		if (subtreeIds(all, live.id).includes(toParentId)) {
			invalid('A container cannot move into itself');
		}
	}
	const moved = await tx.location.update({
		where: { id: live.id, deletedAt: null },
		data: { parentId: toParentId, revision: { increment: 1 } },
	});
	const nameOf = (id: string | null) =>
		all.find((l) => l.id === id)?.name ?? null;
	if (live.parentId !== toParentId) {
		await recordLocation(tx, userId, moved, {
			action: 'move',
			before: { parent: nameOf(live.parentId) },
			after: { parent: nameOf(toParentId) },
		});
	}
	return { from: live.parentId, moved };
}

export function assertMovementId(movementId: string) {
	if (!UUID.test(movementId)) invalid('Invalid movementId');
}
