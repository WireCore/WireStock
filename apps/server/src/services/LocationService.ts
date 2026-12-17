import prisma from '../database.js';
import type { Location, LocationType } from '../generated/prisma/client.js';
import { conflictError } from '../graphql/errors.js';
import { imageUrl } from './FileService.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';

function invalid(message: string): never {
	throw Object.assign(new HttpError(400, ErrorCodes.VALIDATION), { message });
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

async function parentIn(spaceId: string, parentId: string): Promise<Location> {
	const parent = await findLocation(parentId);
	if (!parent || parent.spaceId !== spaceId) invalid('Invalid parent');
	return parent;
}

export async function createLocation(input: {
	spaceId: string;
	parentId?: string | null;
	name: string;
	type: LocationType;
	movable?: boolean | null;
}) {
	const name = cleanName(input.name);
	if (input.parentId) await parentIn(input.spaceId, input.parentId);
	return prisma.location.create({
		data: {
			spaceId: input.spaceId,
			parentId: input.parentId ?? null,
			name,
			type: input.type,
			movable: input.movable ?? false,
		},
	});
}

/// Applies `data` when the caller saw the current revision, else CONFLICT.
async function writeWithRevision(
	location: Location,
	revision: number,
	data: Parameters<typeof prisma.location.updateMany>[0]['data']
) {
	const { count } = await prisma.location.updateMany({
		where: { id: location.id, revision, deletedAt: null },
		data: { ...data, revision: { increment: 1 } },
	});
	const current = await findLocation(location.id);
	if (!current) invalid('Location is gone');
	if (!count) throw conflictError(view(current));
	return current;
}

export async function updateLocation(
	location: Location,
	input: {
		name?: string | null;
		type?: LocationType | null;
		movable?: boolean | null;
		revision: number;
	}
) {
	return writeWithRevision(location, input.revision, {
		...(input.name != null && { name: cleanName(input.name) }),
		...(input.type != null && { type: input.type }),
		...(input.movable != null && { movable: input.movable }),
	});
}

/// Sets the image (a file of this owner, checked by the policy).
export const setImage = (location: Location, fileId: string) =>
	prisma.location.update({
		where: { id: location.id },
		data: { imageFileId: fileId, revision: { increment: 1 } },
	});

/// The location with all its descendants' ids.
function subtreeIds(all: Location[], rootId: string): string[] {
	const ids = [rootId];
	for (const id of ids) {
		for (const l of all) if (l.parentId === id) ids.push(l.id);
	}
	return ids;
}

// shortcut: StockItem arrives in Task 5 of 1a-2, which replaces this
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- until then
async function hasStock(_locationIds: string[]): Promise<boolean> {
	return false;
}

/// Soft delete of the location and its sub-locations; refused while any holds stock.
export async function deleteLocation(location: Location, revision: number) {
	const ids = subtreeIds(await listLocations(location.spaceId), location.id);
	if (await hasStock(ids)) invalid('Location holds stock');
	if (location.revision !== revision) {
		throw conflictError(view(location));
	}
	await prisma.$transaction(async (tx) => {
		const { count } = await tx.location.updateMany({
			where: { id: location.id, revision, deletedAt: null },
			data: { deletedAt: new Date(), revision: { increment: 1 } },
		});
		if (!count) throw conflictError(view(location));
		await tx.location.updateMany({
			where: { id: { in: ids.slice(1) }, deletedAt: null },
			data: { deletedAt: new Date(), revision: { increment: 1 } },
		});
	});
	return true;
}

/// Moves a movable container under another location of its space (or to the
/// top level); never into itself or its descendants. Task 5 wraps this with
/// the movement record.
export async function moveContainer(
	location: Location,
	toParentId: string | null
) {
	if (!location.movable) invalid('Location is not movable');
	if (toParentId) {
		await parentIn(location.spaceId, toParentId);
		const all = await listLocations(location.spaceId);
		if (subtreeIds(all, location.id).includes(toParentId)) {
			invalid('A container cannot move into itself');
		}
	}
	return prisma.location.update({
		where: { id: location.id },
		data: { parentId: toParentId, revision: { increment: 1 } },
	});
}

export function assertMovementId(movementId: string) {
	if (!UUID.test(movementId)) invalid('Invalid movementId');
}
