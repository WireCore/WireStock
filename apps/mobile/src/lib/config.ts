import { SERVER_KEY, storage } from './storage';

/// The highest `apiVersion` of `GET /api/v1/instance` this app speaks.
export const API_VERSION = 1;

/// A newer server needs a newer app; an older one without `apiVersion` is
/// not refused.
export function serverTooNew(apiVersion: unknown): boolean {
	return typeof apiVersion === 'number' && apiVersion > API_VERSION;
}

/// The lowest `apiRevision` this app needs (4: batches, devices, custom fields
/// and projects in `changes`).
export const MIN_API_REVISION = 4;

/// An older server lacks what this app relies on; one from before
/// `apiRevision` (server 0.2.1 and older) counts as 1.
export function serverTooOld(apiRevision: unknown): boolean {
	const revision = typeof apiRevision === 'number' ? apiRevision : 1;
	return revision < MIN_API_REVISION;
}

/// What the chosen server says about itself.
export function instanceQuery() {
	const server = serverUrl();
	return {
		queryKey: ['instance', server],
		queryFn: async () => {
			const res = await fetch(`${server}/api/v1/instance`, {
				credentials: 'omit',
			});
			// A proxy's error page says nothing about the server's age.
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			return (await res.json()) as {
				apiVersion?: number;
				apiRevision?: number;
				/// It sends messages to the app; missing on older servers.
				push?: boolean;
			};
		},
		enabled: Boolean(server),
	};
}

let confirmed: string | undefined;

/// Remembers that this server answered in this run of the app and is not too
/// old; undefined takes it back.
export function confirmServer(url: string | undefined): void {
	confirmed = url;
}

/// Whether bookings may go out and copies be loaded: an older server refuses
/// what this app sends, and waiting bookings would end in „Prüfen“.
export const serverReady = () => !!confirmed && confirmed === serverUrl();

/// 127/8, 10/8, 172.16/12, 192.168/16 and localhost.
const PRIVATE_HOST =
	/^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|192\.168\.\d+\.\d+)$/;

/// The origin of a server address, or null: `https://`, or `http://` for a
/// local or private host when `allowHttp` (dev builds).
export function validateServerUrl(
	input: string,
	allowHttp: boolean
): string | null {
	let url: URL;
	try {
		url = new URL(input.trim());
	} catch {
		return null;
	}
	if (!url.hostname) return null;
	if (url.protocol === 'https:') return url.origin;
	if (
		url.protocol === 'http:' &&
		allowHttp &&
		PRIVATE_HOST.test(url.hostname)
	)
		return url.origin;
	return null;
}

/// The chosen server, else the one of the build (`EXPO_PUBLIC_SERVER_URL`).
export function serverUrl(): string | undefined {
	const env = process.env.EXPO_PUBLIC_SERVER_URL as string | undefined;
	return (
		storage.getItemSync(SERVER_KEY) ??
		(env?.replace(/\/+$/, '') || undefined)
	);
}

export function setServerUrl(url: string): void {
	storage.setItemSync(SERVER_KEY, url);
}
