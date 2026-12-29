import { env } from '../lib/env.js';
import { MAX_FILE_SIZE } from './FileService.js';

export type WcpdHit = {
	id: string;
	gtin: string;
	name: string;
	manufacturer: string | null;
	/// File id of the main picture, for `fetchWcpdImage`.
	imageId: string | null;
};

const TTL_MS = 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 5000;
const SEARCH_RESULTS = 6;
const cache = new Map<string, { hits: WcpdHit[]; expires: number }>();
const headers = { 'accept-language': 'de,en;q=0.8' };

type Raw = {
	id: string;
	gtin: string;
	name?: string;
	Manufacturer?: { name?: string } | null;
	Files?: {
		kind: string;
		is_main: boolean;
		File: { id: string; type: string };
	}[];
};

// WCPD names can carry stray spaces (" 2USB UP-…") and be longer than ours.
const clean = (name?: string) => name?.trim().slice(0, 255).trim() ?? '';

function hitOf(p: Raw): WcpdHit {
	const images = (p.Files ?? []).filter(
		(f) =>
			f.kind === 'IMAGE' && /^image\/(jpeg|png|webp)$/.test(f.File.type)
	);
	return {
		id: p.id,
		gtin: p.gtin,
		name: clean(p.name),
		manufacturer: clean(p.Manufacturer?.name) || null,
		imageId: (images.find((f) => f.is_main) ?? images[0])?.File.id ?? null,
	};
}

/// Products of the WCPD with exactly this GTIN. Errors and timeouts give `[]`
/// (not cached), so a lookup never fails because of the WCPD.
export async function searchByGtin(gtin: string): Promise<WcpdHit[]> {
	if (!env.WCPD_URL) return [];
	const cached = cache.get(gtin);
	if (cached && cached.expires > Date.now()) return cached.hits;
	try {
		const res = await fetch(
			`${env.WCPD_URL}/products/search?manufacturer=1&files=1`,
			{
				method: 'POST',
				headers: { ...headers, 'content-type': 'application/json' },
				body: JSON.stringify({ gtin }),
				signal: AbortSignal.timeout(3000),
			}
		);
		if (!res.ok) throw new Error(`WCPD answered ${res.status}`);
		const raw = (await res.json()) as Raw[];
		const hits = raw.map(hitOf).filter((p) => p.gtin === gtin && p.name);
		// Only hits are kept: a product added to the WCPD shows up at once.
		if (!hits.length) return hits;
		// Oldest first: a Map iterates in insertion order.
		if (cache.size >= MAX_ENTRIES) {
			cache.delete(cache.keys().next().value as string);
		}
		cache.set(gtin, { hits, expires: Date.now() + TTL_MS });
		return hits;
	} catch (error) {
		// eslint-disable-next-line no-console -- no request logger here
		console.error('wcpd lookup failed', error);
		return [];
	}
}

/// The first products of the WCPD whose name (or GTIN) contains `term`; errors
/// and timeouts give `[]`.
export async function searchByName(term: string): Promise<WcpdHit[]> {
	if (!env.WCPD_URL) return [];
	try {
		const query = new URLSearchParams({
			search: term,
			take: String(SEARCH_RESULTS),
			manufacturer: '1',
			files: '1',
		});
		const res = await fetch(`${env.WCPD_URL}/products?${query}`, {
			headers,
			signal: AbortSignal.timeout(5000),
		});
		if (!res.ok) throw new Error(`WCPD answered ${res.status}`);
		return ((await res.json()) as Raw[])
			.map(hitOf)
			.filter((p) => p.name && p.gtin);
	} catch (error) {
		// eslint-disable-next-line no-console -- no request logger here
		console.error('wcpd search failed', error);
		return [];
	}
}

/// The bytes of a WCPD file, null when it is missing, too large or the WCPD
/// does not answer. The caller checks that it is an image.
export async function fetchWcpdImage(id: string): Promise<Buffer | null> {
	if (!env.WCPD_URL) return null;
	try {
		const res = await fetch(
			`${env.WCPD_URL}/files/${encodeURIComponent(id)}/binary`,
			{ signal: AbortSignal.timeout(5000) }
		);
		if (!res.ok || !res.body) return null;
		const chunks: Uint8Array[] = [];
		let size = 0;
		for await (const chunk of res.body as AsyncIterable<Uint8Array>) {
			size += chunk.length;
			if (size > MAX_FILE_SIZE) return null;
			chunks.push(chunk);
		}
		return Buffer.concat(chunks);
	} catch {
		return null;
	}
}

export const clearWcpdCache = () => cache.clear();
