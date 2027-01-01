import { graphql } from '@wirestock/api-types';
import { t, type TextKey } from '../i18n';
import { gqlWithin, GqlError } from './api';
import { serverUrl } from './config';
import {
	copyCode,
	copyLabel,
	copyLocations,
	copyProduct,
	copyStock,
	readableCopy,
} from './copy';
import { syncSpace } from './copySync';
import { findDevice, splitCodes } from './devices';
import { LOOKUP_MS } from './products';
import { queryClient } from './queryClient';

/// What the QR code of a printed label stands for.
export type Label = { kind: 'location' | 'product'; code: string };

export type Reading =
	| { kind: 'code'; code: string }
	| { kind: 'label'; label: Label }
	/// A label of another WireStock, by its origin.
	| { kind: 'foreign'; server: string }
	/// A link or a text that is no code of a product.
	| { kind: 'other' };

/// The scheme, the host and the code may be in any case (the server ignores that
/// of the code), the path not. No user, query or trailing part.
const LABEL =
	/^([a-zA-Z][\w+.-]*:\/\/[^\s/?#\\@]+)\/q\/([lp])\/([a-zA-Z0-9]{10})$/;
/// What QR codes hold apart from codes: links, contacts, Wi-Fi and the like.
const LINK =
	/:\/\/|^(www\.|(mailto|tel|sms|smsto|geo|wifi|matmsg|mecard|begin|data|javascript|intent|otpauth):)/i;
/// The longest code the server takes.
const MAX_CODE = 64;

/// The origin of `scheme://host`, or null.
function originOf(url: string): string | null {
	try {
		const { protocol, hostname, origin } = new URL(url);
		return hostname && /^https?:$/.test(protocol) ? origin : null;
	} catch {
		return null;
	}
}

/// Where a content comes from. A one-dimensional barcode is always a code, a QR
/// code may hold any text. What is typed may be either: a link is none, but a text
/// with spaces is a code.
export type Source = 'qr' | 'barcode' | 'typed';

/// Tells a label from a code. The content comes from anywhere: it is only
/// compared here, never requested or opened.
export function readScan(
	raw: string,
	source: Source,
	server = serverUrl()
): Reading {
	const text = raw.trim();
	if (source === 'barcode') return { kind: 'code', code: text };
	const [, address, kind, code] = LABEL.exec(text) ?? [];
	const origin = address && originOf(address);
	if (origin && code)
		return server && origin === originOf(server)
			? {
					kind: 'label',
					label: {
						kind: kind === 'l' ? 'location' : 'product',
						code: code.toLowerCase(),
					},
				}
			: { kind: 'foreign', server: origin };
	const clean = text.replace(/\s+/g, '');
	return LINK.test(text) ||
		clean.length > MAX_CODE ||
		/[\r\n]/.test(text) ||
		// Digits may be in groups.
		(source === 'qr' && clean !== text && /\D/.test(clean))
		? { kind: 'other' }
		: { kind: 'code', code: text };
}

/// `readScan`, but a text that is stored as the code of a product or device is
/// that code.
export function readIn(spaceId: string, raw: string, source: Source): Reading {
	const reading = readScan(raw, source);
	return reading.kind === 'other' &&
		readableCopy(spaceId) &&
		(copyCode(spaceId, raw) || findDevice(spaceId, raw))
		? { kind: 'code', code: raw.trim() }
		: reading;
}

/// The article that serial numbers are for.
type Article = { id?: string; name?: string; codes?: string[] };

/// A scan for the list of serial numbers of a receipt: the code of the article,
/// which is on the same box, and our own labels are none. `own`: the article, for
/// when there is no copy.
export function readSerial(
	spaceId: string,
	raw: string,
	source: Source,
	own?: Article
): { code: string; problem?: undefined } | { problem: string } {
	const { kind } = readScan(raw, source);
	if (kind === 'label' || kind === 'foreign')
		return { problem: t('serials.label') };
	const code = raw.trim();
	const found = readableCopy(spaceId) && copyCode(spaceId, code)?.product;
	// The camera reads what else is on the box, a person means what they type.
	const known = own?.codes?.includes(code.replace(/\s+/g, ''))
		? own
		: source !== 'typed' || found?.id === own?.id
			? found
			: undefined;
	return known
		? {
				problem: t('serials.productCode', {
					code,
					name: known.name ?? '',
				}),
			}
		: { code };
}

/// Typed or pasted serial numbers. The codes of the article itself are refused, as a
/// hand scanner types, too; that of another one may be a number.
export function typedSerials(
	spaceId: string,
	text: string,
	own?: Article
): { codes: string[]; problem?: string } {
	const read = splitCodes(text).map((code) =>
		readSerial(spaceId, code, 'typed', own)
	);
	const problem = read.find((r) => r.problem !== undefined)?.problem;
	return {
		codes: read.flatMap((r) => (r.problem === undefined ? [r.code] : [])),
		...(problem && { problem }),
	};
}

/// A message about a scan; `text` is ready to show.
/// `device`: the one it is about, to be opened.
export type Notice = {
	title?: TextKey;
	text: string;
	toStock?: true;
	device?: string;
};

/// What to say about a scan that is neither a code nor a label of this server.
export const readingNotice = (
	reading: Extract<Reading, { kind: 'foreign' | 'other' }>
): Notice =>
	reading.kind === 'foreign'
		? {
				title: 'label.foreignTitle',
				text: t('label.foreign', {
					server: reading.server,
					own: serverUrl() ?? '',
				}),
			}
		: { title: 'label.otherTitle', text: t('label.other') };

/// A place with where it is: `path` from the top down to its parent.
export type LabelledPlace = {
	id: string;
	spaceId: string;
	name: string;
	movable: boolean;
	path: { id: string; name: string }[];
};

/// "Halle / Regal 2".
export const placeText = ({ path, name }: LabelledPlace): string =>
	[...path.map((p) => p.name), name].join(' / ');
/// Where a place is, without its own name; null at the top level.
export const parentText = ({ path }: LabelledPlace): string | null =>
	path.map((p) => p.name).join(' / ') || null;

export type LabelTarget =
	| { kind: 'place'; place: LabelledPlace }
	/// `spaces`: the asked one alone when it has the product, else those to
	/// choose from.
	| {
			kind: 'product';
			product: { id: string; name: string };
			spaces: { id: string; name: string }[];
	  }
	/// Unknown and not visible are the same.
	| { kind: 'unknown' }
	/// No network, and no copy knows it.
	| { kind: 'offline' };

export const labelTargetDocument = graphql(`
	query AppLabelTarget($kind: LabelKind!, $code: String!) {
		labelTarget(kind: $kind, code: $code) {
			location {
				id
				name
				movable
				path {
					id
					name
				}
			}
			product {
				id
				name
			}
			spaces {
				id
				name
			}
		}
	}
`);

/// The name of a space from what was loaded before.
function spaceName(id: string): string {
	const lists = queryClient.getQueriesData<{ id: string; name: string }[]>({
		queryKey: ['spaces'],
	});
	return (
		lists.flatMap(([, list]) => list ?? []).find((s) => s.id === id)
			?.name ??
		queryClient.getQueryData<{ name: string }>(['space', id])?.name ??
		''
	);
}

function placeInCopy(spaceId: string, id: string): LabelledPlace | null {
	const all = copyLocations(spaceId);
	const byId = new Map(all.map((l) => [l.id, l]));
	const place = byId.get(id);
	if (!place) return null;
	const path: LabelledPlace['path'] = [];
	// The length check stops at a (broken) cycle.
	for (
		let p = place.parent && byId.get(place.parent.id);
		p && path.length < all.length;
		p = p.parent && byId.get(p.parent.id)
	)
		path.unshift({ id: p.id, name: p.name });
	return { id, spaceId, name: place.name, movable: place.movable, path };
}

/// What the copies know of a label. A product of another space only without a
/// network: the server knows all spaces that have it.
function inCopy(
	spaceId: string,
	{ kind, code }: Label,
	online: boolean
): LabelTarget | null {
	const hits = copyLabel(kind, code, spaceId);
	const [first] = hits;
	if (!first) return null;
	if (kind === 'location') {
		const place = placeInCopy(first.spaceId, first.id);
		return place && { kind: 'place', place };
	}
	const here = first.spaceId === spaceId;
	if (!here && online) return null;
	const product = copyProduct(first.spaceId, first.id);
	const holding = hits.filter(
		(h) => copyStock(h.spaceId, { productId: h.id }).length
	);
	return (
		product && {
			kind: 'product',
			product: { id: product.id, name: product.name },
			spaces: (here ? [first] : holding.length ? holding : hits).map(
				(h) => ({ id: h.spaceId, name: spaceName(h.spaceId) })
			),
		}
	);
}

/// What a label stands for, asked for from the space `spaceId`. `fresh` asks the
/// server also when a copy knows it, e.g. for a move: somebody may have moved it
/// since. API errors other than NOT_FOUND are thrown.
export async function resolveLabel(
	spaceId: string,
	label: Label,
	online: boolean,
	fresh = false
): Promise<LabelTarget> {
	const known = fresh && online ? null : inCopy(spaceId, label, online);
	if (known) return known;
	if (!online) return { kind: 'offline' };
	try {
		const { location, product, spaces } = (
			await gqlWithin(LOOKUP_MS, labelTargetDocument, label)
		).labelTarget;
		const [space] = spaces;
		// Its copy, if there is one, is older than this place or product.
		if (space) void syncSpace(space.id);
		if (location && space)
			return {
				kind: 'place',
				place: { ...location, spaceId: space.id },
			};
		if (!product) return { kind: 'unknown' };
		const here = spaces.filter((s) => s.id === spaceId);
		return {
			kind: 'product',
			product,
			spaces: here.length ? here : spaces,
		};
	} catch (error) {
		if (error instanceof GqlError) {
			if (error.code === 'NOT_FOUND') return { kind: 'unknown' };
			throw error;
		}
		// The request never got through: what the copies know is better.
		return inCopy(spaceId, label, false) ?? { kind: 'offline' };
	}
}

/// What to say about a label that opens nothing.
export const targetNotice = (
	target: Extract<LabelTarget, { kind: 'unknown' | 'offline' }>
): Notice =>
	target.kind === 'offline'
		? { title: 'net.offline', text: t('label.offline'), toStock: true }
		: { title: 'label.unknownTitle', text: t('label.unknown') };
