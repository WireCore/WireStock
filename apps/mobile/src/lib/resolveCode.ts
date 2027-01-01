import { GqlError } from './api';
import { copyCode, copyProduct, readableCopy, type CopyProduct } from './copy';
import { deviceOf, findDevice, type ShownDevice } from './devices';
import type { Device } from './booking';
import { canCreate, lookupCode } from './products';
import { t, type TextKey } from '../i18n';

export type Resolved =
	| {
			kind: 'product';
			product: {
				id: string;
				name: string;
				baseUnit: string;
				imageUrl?: string | null;
				shelfLifeDays?: number | null;
				/// Missing in a line an app before 0.4 stored.
				tracking?: CopyProduct['tracking'];
				units?: { id: string; name: string; factor: string }[];
			};
			/// Set when the code stands for a pack.
			unit?: { id: string; name: string; factor: string } | null;
	  }
	| {
			kind: 'suggestion';
			wcpd: {
				name: string;
				manufacturer?: string | null;
				gtin: string;
				wcpdProductId: string;
			};
	  }
	/// A serial number: the device, also one that is not in stock any more.
	| {
			kind: 'device';
			device: Device;
			status: ShownDevice['status'];
			product: Extract<Resolved, { kind: 'product' }>['product'];
	  }
	| { kind: 'unknown' }
	/// The code belongs to a product the caller cannot see: do not create it.
	| { kind: 'hidden' }
	/// No network, and the copy does not know the code: it may exist.
	| { kind: 'offline' };

/// What a code is: a product of the copy or the catalog, a device, a WCPD
/// suggestion or unknown. The code of a product comes first, as on the server.
/// API errors (rate limit, read-only, forbidden) are thrown.
export async function resolveCode(
	spaceId: string,
	code: string,
	online: boolean,
	lookup = lookupCode
): Promise<Resolved> {
	const known = readableCopy(spaceId) && copyCode(spaceId, code);
	if (known) return { kind: 'product', ...known };
	const device = findDevice(spaceId, code);
	if (device) {
		const { id, code, product } = device;
		return {
			kind: 'device',
			device: { id, code },
			status: deviceOf(spaceId, id)?.status ?? 'gone',
			product: copyProduct(spaceId, product.id) ?? product,
		};
	}
	if (!online) return { kind: 'offline' };
	try {
		const { lookupCode: hit } = await lookup(spaceId, code.trim());
		if (hit.product)
			return { kind: 'product', product: hit.product, unit: hit.unit };
		if (hit.device) {
			const { lot, product, status } = hit.device;
			return { kind: 'device', device: lot, status, product };
		}
		if (hit.existsInCatalog) return { kind: 'hidden' };
		if (hit.suggestion) return { kind: 'suggestion', wcpd: hit.suggestion };
		return { kind: 'unknown' };
	} catch (error) {
		// Not an answer of the API: the request never got through.
		if (error instanceof GqlError) throw error;
		return { kind: 'offline' };
	}
}

/// The titled warning for a code that opens no screen; null when it opens the
/// product or the new-product form. Offline it points to the stock.
export function scanNotice(
	found: Resolved,
	space: Parameters<typeof canCreate>[0]
): { title: TextKey; text: TextKey; toStock?: true } | null {
	if (found.kind === 'product' || found.kind === 'device') return null;
	if (found.kind === 'offline')
		return { title: 'net.offline', text: 'scan.offline', toStock: true };
	if (found.kind === 'hidden')
		return { title: 'scan.hiddenTitle', text: 'scan.hidden' };
	if (canCreate(space)) return null;
	return {
		title: 'scan.unknownTitle',
		text: space?.readOnlyReason ? 'scan.readOnlyUnknown' : 'scan.noAccess',
	};
}

/// `accept(code, now)` is false while a code stays in front of the camera, which
/// reports it again and again: it counts once, and again after it was out of the
/// picture for `awayMs`. Call it for every report, also for those not used. The
/// camera component holds equal reports back for 0.5 s, so less would count twice.
export function codeGuard(awayMs = 1500) {
	const seen = new Map<string, number>();
	return (code: string, now = Date.now()): boolean => {
		const last = seen.get(code);
		seen.set(code, now);
		return last === undefined || now - last >= awayMs;
	};
}

/// What was read for a sheet over a page that scans: still in front of the camera
/// when the page has it back, and read anew, as the page's guard has not seen it
/// meanwhile. `has` is true for it while the sheet is open and `forMs` longer.
export function codeHandover(forMs = 3000) {
	let codes = new Set<string>();
	let until = Infinity;
	return {
		add: (code: string, now = Date.now()) => {
			// Of the sheet before.
			if (now >= until) codes = new Set();
			until = Infinity;
			codes.add(code);
		},
		close: (now = Date.now()) => void (until = now + forMs),
		has: (code: string, now = Date.now()) => now < until && codes.has(code),
	};
}

/// The message key of an API error.
export function errorKey(error: unknown): TextKey {
	switch ((error as { code?: string })?.code) {
		case 'A-FORBIDDEN':
			return 'errors.forbidden';
		case 'WC-SUS':
			return 'errors.suspended';
		case 'WC-LIM':
			return 'errors.limit';
		case 'RATE_LIMIT':
			return 'errors.rate';
		case 'VALIDATION':
			return 'errors.validation';
		case 'NOT_FOUND':
			return 'errors.notFound';
		case 'CONFLICT':
			return 'errors.conflict';
		default:
			return 'errors.generic';
	}
}

export const errorText = (error: unknown) =>
	t(errorKey(error), { max: String((error as GqlError)?.max ?? '') });
