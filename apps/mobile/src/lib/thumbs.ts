import { onlineManager } from '@tanstack/react-query';
import { File } from 'expo-file-system';
import { getToken } from './auth';
import { serverUrl } from './config';
import { copyDb, THUMBS } from './copy';

/// How much the thumbnails may take, in bytes.
export const MAX_BYTES = 100 * 1024 * 1024;
/// So many failures in a row end a run; the next sync goes on.
const MAX_FAILURES = 5;

/// The file of a thumbnail URL (`/api/v1/files/<id>/thumb`).
function fileOf(url: string): File | null {
	const id = /\/files\/([\w-]+)\/thumb$/.exec(url)?.[1];
	return id ? new File(THUMBS, `${id}.webp`) : null;
}

/// Not asked for again until the app restarts, so they do not hold up the rest.
const failed = new Set<string>();
let running: Promise<void> | undefined;
let again = false;

/// The thumbnails on the device by URL, so a list asks neither the database nor
/// the file system for each row; read again for another database.
let known: { db: ReturnType<typeof copyDb>; uris: Map<string, string> } = {
	db: null,
	uris: new Map(),
};

function uris(): Map<string, string> {
	const db = copyDb();
	if (known.db === db) return known.uris;
	known = { db, uris: new Map() };
	if (!db || !THUMBS.exists) return known.uris;
	// The system may empty the cache directory while the app is closed.
	const there = new Set(THUMBS.list().map((f) => f.name));
	for (const { url } of db.getAllSync<{ url: string }>(
		'SELECT url FROM thumb WHERE bytes IS NOT NULL'
	)) {
		const file = fileOf(url);
		if (file && there.has(file.name)) known.uris.set(url, file.uri);
	}
	return known.uris;
}

/// The thumbnail on the device, null when it has to come from the server.
export const thumbUri = (url: string): string | null => uris().get(url) ?? null;

/// Loads the missing thumbnails of the kept spaces and deletes those nothing
/// shows any more. React Native's own cache only has what was on screen and
/// cannot be filled with a token.
export function fillThumbs(maxBytes = MAX_BYTES): Promise<void> {
	again = true;
	running ??= (async () => {
		// Once more after a call meanwhile: a space may have been removed.
		while (again) {
			again = false;
			// Without thumbnails the app shows icons.
			await fill(maxBytes).catch(() => undefined);
		}
	})().finally(() => (running = undefined));
	return running;
}

async function fill(maxBytes: number) {
	const db = copyDb();
	if (!db) return;
	THUMBS.create({ intermediates: true, idempotent: true });
	const local = uris();
	for (const { url } of db.getAllSync<{ url: string }>(
		'SELECT url FROM thumb WHERE bytes IS NOT NULL'
	))
		if (!local.has(url)) db.runSync('DELETE FROM thumb WHERE url = ?', url);
	for (const { url } of db.getAllSync<{ url: string }>(
		'SELECT url FROM thumb WHERE url NOT IN (SELECT url FROM picture)'
	)) {
		const file = fileOf(url);
		if (file?.exists) file.delete();
		local.delete(url);
		db.runSync('DELETE FROM thumb WHERE url = ?', url);
	}
	const missing = db.getAllSync<{ url: string }>(
		'SELECT url FROM picture WHERE url NOT IN (SELECT url FROM thumb)'
	);
	let failures = 0;
	for (const { url } of missing) {
		const file = fileOf(url);
		if (!file || failed.has(url)) continue;
		// Its space was removed meanwhile.
		if (!db.getFirstSync('SELECT 1 FROM picture WHERE url = ?', url))
			continue;
		if (!onlineManager.isOnline() || failures >= MAX_FAILURES) return;
		const ok = await File.downloadFileAsync(`${serverUrl()}${url}`, file, {
			headers: { authorization: `Bearer ${getToken()}` },
			idempotent: true,
		}).then(
			() => true,
			() => false
		);
		// Signed out meanwhile: nothing may stay. A failure can leave a part.
		const current = copyDb() === db;
		if ((!ok || !current) && file.exists) file.delete();
		if (!current) return;
		if (!ok) {
			failures++;
			failed.add(url);
			continue;
		}
		failures = 0;
		db.runSync(
			'INSERT OR REPLACE INTO thumb (url, bytes, at) VALUES (?, ?, ?)',
			url,
			file.size,
			Date.now()
		);
		local.set(url, file.uri);
		makeRoom(db, maxBytes);
	}
}

/// Deletes the oldest ones over the limit. Their entries stay without a size,
/// so they are not loaded again and again.
function makeRoom(
	db: NonNullable<ReturnType<typeof copyDb>>,
	maxBytes: number
) {
	for (;;) {
		const sum = db.getFirstSync<{ n: number }>(
			'SELECT SUM(bytes) AS n FROM thumb'
		);
		if ((sum?.n ?? 0) <= maxBytes) return;
		const { url } = db.getFirstSync<{ url: string }>(
			'SELECT url FROM thumb WHERE bytes IS NOT NULL ORDER BY at, rowid LIMIT 1'
		)!;
		const file = fileOf(url);
		if (file?.exists) file.delete();
		uris().delete(url);
		db.runSync('UPDATE thumb SET bytes = NULL WHERE url = ?', url);
	}
}
