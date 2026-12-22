import type { LocationQuery } from 'vue-router';

/// The `to` of a login link; only local paths, it comes from the address bar.
export function returnTo(query: LocationQuery): string | undefined {
	const to = query.to;
	return typeof to === 'string' && /^\/(?![/\\])/.test(to) ? to : undefined;
}
