import { env } from '../lib/env.js';

export type WcpdHit = {
	id: string;
	gtin: string;
	name: string;
	manufacturer: string | null;
};

const TTL_MS = 24 * 60 * 60 * 1000;
// Short for "nothing found": a product added to the WCPD shows up soon.
const MISS_TTL_MS = 60 * 60 * 1000;
const MAX_ENTRIES = 5000;
const cache = new Map<string, { hits: WcpdHit[]; expires: number }>();

type Raw = {
	id: string;
	gtin: string;
	name?: string;
	Manufacturer?: { name?: string } | null;
};

/// Products of the WCPD with exactly this GTIN. Errors and timeouts give `[]`
/// (not cached), so a lookup never fails because of the WCPD.
export async function searchByGtin(gtin: string): Promise<WcpdHit[]> {
	if (!env.WCPD_URL) return [];
	const cached = cache.get(gtin);
	if (cached && cached.expires > Date.now()) return cached.hits;
	try {
		const res = await fetch(
			`${env.WCPD_URL}/products/search?manufacturer=1`,
			{
				method: 'POST',
				headers: {
					'content-type': 'application/json',
					'accept-language': 'de,en;q=0.8',
				},
				body: JSON.stringify({ gtin }),
				signal: AbortSignal.timeout(3000),
			}
		);
		if (!res.ok) throw new Error(`WCPD answered ${res.status}`);
		const raw = (await res.json()) as Raw[];
		// WCPD names can carry stray spaces (" 2USB UP-…").
		const hits = raw
			.map((p) => ({
				id: p.id,
				gtin: p.gtin,
				name: p.name?.trim() ?? '',
				manufacturer: p.Manufacturer?.name?.trim() || null,
			}))
			.filter((p) => p.gtin === gtin && p.name);
		// Oldest first: a Map iterates in insertion order.
		if (cache.size >= MAX_ENTRIES) {
			cache.delete(cache.keys().next().value as string);
		}
		cache.set(gtin, {
			hits,
			expires: Date.now() + (hits.length ? TTL_MS : MISS_TTL_MS),
		});
		return hits;
	} catch (error) {
		// eslint-disable-next-line no-console -- no request logger here
		console.error('wcpd lookup failed', error);
		return [];
	}
}

export const clearWcpdCache = () => cache.clear();
