import { createHash, randomUUID } from 'node:crypto';
import { fileTypeFromBuffer } from 'file-type';
import sharp from 'sharp';
import prisma from '../database.js';
import type { Prisma } from '../generated/prisma/client.js';
import { putObject } from '../lib/storage.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';
import { assertWithinLimit, withinLimit } from './LimitService.js';
import type { OwnerKey } from './ProductService.js';

export const MAX_FILE_SIZE = 10 * 1024 * 1024;
const THUMB_SIZE = 512;
const PREVIEW_SIZE = 160;
export const MAX_PIXELS = 40_000_000;
const MAX_IMAGE_JOBS = 2;

// Little RAM: one libvips thread per job, at most two jobs at once.
sharp.concurrency(1);

/// Runs each job once fewer than `max` jobs of this pool are running.
export function slots(max: number) {
	let running = 0;
	const waiting: (() => void)[] = [];
	return async <T>(job: () => Promise<T>): Promise<T> => {
		if (running < max) running++;
		else await new Promise<void>((resolve) => waiting.push(resolve));
		try {
			return await job();
		} finally {
			// The slot passes straight to the next waiting job.
			const next = waiting.shift();
			if (next) next();
			else running--;
		}
	};
}
export const inImageSlot = slots(MAX_IMAGE_JOBS);

// HEIC/HEIF is refused: the prebuilt libvips of sharp decodes AV1 (AVIF) only,
// not HEVC, and a native build is out of scope.
const ACCEPTED = new Set(['image/jpeg', 'image/png', 'image/webp']);

function invalid(message: string, reason?: string): never {
	throw Object.assign(new HttpError(400, ErrorCodes.VALIDATION, reason), {
		message,
	});
}

/// The URL clients show; relative to the server.
export const imageUrl = (fileId: string | null) =>
	fileId ? `/api/v1/files/${fileId}/thumb` : null;

/// The image type of `data` by its bytes (not the client's mime); other
/// types are refused.
export async function checkImage(data: Buffer) {
	const type = await fileTypeFromBuffer(data);
	if (!type || !ACCEPTED.has(type.mime)) {
		const heic = type?.mime === 'image/heic' || type?.mime === 'image/heif';
		invalid(
			heic
				? 'HEIC/HEIF is not supported, please upload JPEG, PNG or WebP'
				: 'Only JPEG, PNG and WebP images are accepted',
			heic ? 'HEIC' : 'TYPE'
		);
	}
	return type;
}

/// A small WebP of an image that is shown but not stored.
export async function previewOf(data: Buffer): Promise<Buffer> {
	await checkImage(data);
	return inImageSlot(() =>
		sharp(data, { limitInputPixels: MAX_PIXELS })
			.rotate()
			.resize(PREVIEW_SIZE, PREVIEW_SIZE, {
				fit: 'inside',
				withoutEnlargement: true,
			})
			.webp()
			.toBuffer()
			.catch(() => invalid('The image cannot be read'))
	);
}

/// Validates the bytes, stores the original and a WebP thumbnail (<= 512 px,
/// EXIF orientation applied, metadata stripped).
export async function createFile(
	ownerKey: OwnerKey,
	createdById: string,
	data: Buffer,
	/// Checks the WireCloud storage limit (the migration does not).
	limited = false
) {
	const type = await checkImage(data);
	// sharp drops metadata unless asked to keep it. The pixel limit keeps a
	// small but huge-when-decoded image from exhausting memory.
	const read = () => sharp(data, { limitInputPixels: MAX_PIXELS }).rotate();
	const unreadable = () => invalid('The image cannot be read');
	const [thumb, original] = await inImageSlot(async () => [
		await read()
			.resize(THUMB_SIZE, THUMB_SIZE, {
				fit: 'inside',
				withoutEnlargement: true,
			})
			.webp()
			.toBuffer()
			.catch(unreadable),
		// The original is re-encoded in its format: no EXIF/GPS, orientation applied.
		await (
			type.mime === 'image/jpeg'
				? read().jpeg({ quality: 90 })
				: type.mime === 'image/png'
					? read().png()
					: read().webp({ quality: 90 })
		)
			.toBuffer()
			.catch(unreadable),
	]);
	const id = randomUUID();
	const key = `files/${id}`;
	const thumbKey = `files/${id}.thumb.webp`;
	const growth = { key: 'storage_mb', bytes: original.length } as const;
	// Refuse before anything is stored (no lock), store outside any
	// transaction, then record the file under a short lock that checks again.
	if (limited) await assertWithinLimit(prisma, ownerKey, growth);
	await putObject(key, original, type.mime);
	await putObject(thumbKey, thumb, 'image/webp');
	const record = (db: Prisma.TransactionClient) =>
		db.file.create({
			data: {
				id,
				ownerKey,
				key,
				thumbKey,
				mime: type.mime,
				size: original.length,
				sha256: createHash('sha256').update(original).digest('hex'),
				createdById,
			},
		});
	// shortcut: a refusal by the second check (a race) leaves the two objects
	// in S3; a cleanup job for orphaned objects comes later.
	return limited ? withinLimit(ownerKey, growth, record) : record(prisma);
}

export const findFile = (id: string) =>
	prisma.file.findUnique({ where: { id } });
