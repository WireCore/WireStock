import { newMovementId, type Unit } from '@wirestock/client';
import { useSyncExternalStore } from 'react';
import { t } from '../i18n';
import { GqlError, gqlWithin } from './api';
import { scanKey } from './auth';
import { bookAll, inDays, readAmount, unitsOf } from './booking';
import { copyProduct, readableCopy } from './copy';
import { addSerials } from './devices';
import {
	readIn,
	readingNotice,
	resolveLabel,
	targetNotice,
	type LabelledPlace,
	type Notice,
	type Source,
} from './labels';
import { asksSerials } from './lots';
import { placesNow } from './places';
import { keptProductDocument, productDocument } from './productEdit';
import { LOOKUP_MS } from './products';
import {
	errorText,
	resolveCode,
	scanNotice,
	type Resolved,
} from './resolveCode';
import { storage } from './storage';

export type ScanProduct = Extract<Resolved, { kind: 'product' }>['product'];

/// One booking to be: a product in one unit.
export type ScanLine = {
	/// The movement id: however often the list is booked, this line is one booking.
	id: string;
	/// The scanned code while it stands for this line's unit.
	code: string | null;
	/// Null for an unknown code, until the product was created.
	product: ScanProduct | null;
	/// What the product database knows about an unknown code.
	suggestion?: { name: string; wcpdProductId: string };
	unit?: Unit;
	/// In `unit`, else in the base unit.
	quantity: number;
	expiresOn: string | null;
	/// The batch. A scan does not count on a line with one: the next pack may be
	/// of another.
	lotCode?: string;
	/// Of a product with serial numbers: those entered so far, one for each piece.
	/// Without the list it goes without numbers.
	serials?: string[];
	/// The unit the amount was counted in, when the product has another one since:
	/// a person has to look at the amount.
	changedFrom?: string;
	/// The product was deleted since.
	gone?: true;
};
export type ScanList = {
	/// Where everything goes.
	place: { id: string; name: string } | null;
	lines: ScanLine[];
	/// Booked lines on their way into the queue: written in one step with the
	/// emptied list, so that a kill in between can be finished (`finish`).
	outgoing?: {
		place: { id: string; name: string };
		lines: ScanLine[];
		occurredAt: string;
	};
};
type Space = Parameters<typeof scanNotice>[1] & { modules: string[] };

/// The lists of one account on one server, by space (`scanKey`).
type Stored = [spaceId: string, list: ScanList][];

const EMPTY: ScanList = { place: null, lines: [] };
let raw: string | null = null;
let stored: Stored = [];
const listeners = new Set<() => void>();

/// The same object while nothing changed.
function lists(): Stored {
	const key = scanKey();
	const now = key && storage.getItemSync(key);
	if (now !== raw) {
		raw = now;
		stored = [];
		try {
			const read = JSON.parse(now ?? '[]') as Stored;
			if (Array.isArray(read)) stored = read;
		} catch {
			// A damaged list counts as none.
		}
	}
	return stored;
}

export const scanList = (spaceId: string): ScanList =>
	lists().find(([id]) => id === spaceId)?.[1] ?? EMPTY;

function save(spaceId: string, list: ScanList) {
	const key = scanKey();
	if (!key) return;
	const next: Stored = [
		...lists().filter(([id]) => id !== spaceId),
		[spaceId, list],
	];
	storage.setItemSync(key, JSON.stringify(next));
	listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

/// The list of a space for screens.
export const useScanList = (spaceId: string): ScanList =>
	useSyncExternalStore(subscribe, () => scanList(spaceId));

/// The lines not booked yet in all spaces: a sign-out deletes them.
export const scannedCount = (): number =>
	lists().reduce(
		(sum, [, { lines, outgoing }]) =>
			sum + lines.length + (outgoing?.lines.length ?? 0),
		0
	);

/// The place the scanned lines are for. One that was deleted since holds
/// nothing.
export function heldPlace(spaceId: string): ScanList['place'] {
	const { place, lines } = scanList(spaceId);
	if (!place || !lines.length) return null;
	const places = placesNow(spaceId);
	return !places || places.some((l) => l.id === place.id) ? place : null;
}

export const setScanPlace = (spaceId: string, place: ScanList['place']) =>
	save(spaceId, { ...scanList(spaceId), place });

/// Throws all lines away; the place stays for the next ones.
export const clearLines = (spaceId: string) =>
	save(spaceId, { ...scanList(spaceId), lines: [] });

export const removeLine = (spaceId: string, id: string) => {
	const list = scanList(spaceId);
	save(spaceId, { ...list, lines: list.lines.filter((l) => l.id !== id) });
};

/// `seen`: the amount the change was made from. What a late scan counted on top
/// of it stays, in another unit or batch as a line of its own.
export function changeLine(
	spaceId: string,
	id: string,
	next: Partial<
		Pick<
			ScanLine,
			'quantity' | 'unit' | 'expiresOn' | 'lotCode' | 'serials'
		>
	>,
	seen?: number
) {
	const list = scanList(spaceId);
	save(spaceId, {
		...list,
		lines: list.lines.flatMap((l) => {
			if (l.id !== id) return [l];
			const late = Math.max(0, l.quantity - (seen ?? l.quantity));
			const otherUnit = 'unit' in next && next.unit?.id !== l.unit?.id;
			const otherLot = 'lotCode' in next && next.lotCode !== l.lotCode;
			const changed = {
				...l,
				...next,
				// In another unit the code is one of a new line.
				...(otherUnit && { code: null }),
				// Applied in the sheet, which shows the unit: looked at.
				...('unit' in next && { changedFrom: undefined }),
			};
			if (!late) return [changed];
			if (otherUnit || otherLot)
				return [{ ...l, id: newMovementId(), quantity: late }, changed];
			const quantity =
				Math.round((changed.quantity + late) * 1000) / 1000;
			return [{ ...changed, quantity }];
		}),
	});
}

/// One more or less; at least something stays.
export const step = (quantity: number, by: 1 | -1): number => {
	const next = Math.round((quantity + by) * 1000) / 1000;
	return next > 0 ? next : quantity;
};

const bestBefore = ({ shelfLifeDays }: ScanProduct) =>
	shelfLifeDays == null ? null : inDays(shelfLifeDays);

/// An empty list where the numbers are asked for.
const serialsFor = (
	space: { modules: string[] } | undefined,
	p: ScanProduct
) => (asksSerials(space, p) ? { serials: [] } : {});

/// Gives an unknown code its product, in the unit the code stands for.
export function nameLine(
	spaceId: string,
	id: string,
	product: ScanProduct & { codes?: string[] },
	unit?: Unit,
	space?: { modules: string[] }
) {
	const list = scanList(spaceId);
	save(spaceId, {
		...list,
		lines: list.lines.map((l) =>
			l.id === id
				? {
						...l,
						product,
						unit,
						// It may have been changed in the form.
						code:
							product.codes && !product.codes.includes(l.code!)
								? null
								: l.code,
						suggestion: undefined,
						expiresOn: bestBefore(product),
						...serialsFor(space, product),
					}
				: l
		),
	});
}

/// One more of the line that `is` it, else `line` as a new one on top.
function count(
	spaceId: string,
	is: (line: ScanLine) => boolean,
	line: Omit<ScanLine, 'id' | 'quantity'>
): ScanLine {
	const list = scanList(spaceId);
	const known = list.lines.find(is);
	const counted = known
		? { ...known, quantity: step(known.quantity, 1) }
		: { ...line, id: newMovementId(), quantity: 1 };
	save(spaceId, {
		...list,
		lines: known
			? list.lines.map((l) => (l === known ? counted : l))
			: [counted, ...list.lines],
	});
	return counted;
}

const countProduct = (
	spaceId: string,
	space: Space,
	product: ScanProduct,
	unit: Unit | undefined,
	code: string | null
) =>
	count(
		spaceId,
		(l) =>
			l.product?.id === product.id &&
			l.unit?.id === unit?.id &&
			!l.lotCode,
		{
			code,
			product,
			unit,
			expiresOn: bestBefore(product),
			...serialsFor(space, product),
		}
	);

/// The number of a device. One that is here or out is no receipt; one that is
/// gone comes in again, for a piece that has no number yet or as one more.
function countDevice(
	spaceId: string,
	{ device, status, product }: Extract<Resolved, { kind: 'device' }>
): ScanOutcome {
	const { id, code } = device;
	if (status !== 'gone')
		return notice({
			text: t(
				status === 'available'
					? 'scanMode.inStock'
					: status === 'issued'
						? 'scanMode.issued'
						: 'refused.serialElsewhere',
				{ code, codes: code }
			),
			device: id,
		});
	const list = scanList(spaceId);
	const known = list.lines.find(
		(l) => l.product?.id === product.id && l.serials && !l.unit && !l.gone
	);
	const { list: serials, problem } = addSerials(known?.serials ?? [], [code]);
	if (problem) return notice({ text: problem });
	const line: ScanLine = {
		id: newMovementId(),
		code: null,
		product,
		expiresOn: bestBefore(product),
		...known,
		serials,
		quantity: Math.max(serials.length, known?.quantity ?? 0),
	};
	save(spaceId, {
		...list,
		lines: known
			? list.lines.map((l) => (l === known ? line : l))
			: [line, ...list.lines],
	});
	return { kind: 'counted', line };
}

export type ScanOutcome =
	| { kind: 'counted'; line: ScanLine }
	/// The label of a place: everything goes there now.
	| { kind: 'place'; place: LabelledPlace }
	| { kind: 'notice'; notice: Notice };

const notice = (notice: Notice): ScanOutcome => ({ kind: 'notice', notice });

/// The product of a label as this space has it.
export async function labelProduct(
	spaceId: string,
	id: string,
	online: boolean
): Promise<
	| { kind: 'product'; product: ScanProduct }
	| { kind: 'notice'; notice: Notice }
> {
	const offline = {
		kind: 'notice' as const,
		notice: targetNotice({ kind: 'offline' }),
	};
	const known = copyProduct(spaceId, id);
	if (known) return { kind: 'product', product: known };
	if (!online) return offline;
	try {
		const { product } = await gqlWithin(LOOKUP_MS, productDocument, {
			spaceId,
			id,
		});
		return { kind: 'product', product };
	} catch (error) {
		if (!(error instanceof GqlError)) return offline;
		if (error.code !== 'NOT_FOUND') throw error;
		return {
			kind: 'notice',
			notice: { text: t('scanMode.productElsewhere') },
		};
	}
}

async function scanLabel(
	spaceId: string,
	space: Space,
	label: Parameters<typeof resolveLabel>[1],
	online: boolean,
	mine: () => boolean
): Promise<ScanOutcome | null> {
	const target = await resolveLabel(spaceId, label, online);
	if (!mine()) return null;
	if (target.kind === 'place') {
		const { place } = target;
		if (place.spaceId !== spaceId)
			return notice({ text: t('scanMode.placeElsewhere') });
		const held = heldPlace(spaceId);
		// Else what was scanned for one place would go to the other.
		if (held && held.id !== place.id)
			return notice({
				text: t('scanMode.placeKept', { place: held.name }),
			});
		setScanPlace(spaceId, { id: place.id, name: place.name });
		return { kind: 'place', place };
	}
	if (target.kind !== 'product') return notice(targetNotice(target));
	const found = await labelProduct(spaceId, target.product.id, online);
	if (!mine()) return null;
	return found.kind === 'notice'
		? found
		: {
				kind: 'counted',
				line: countProduct(
					spaceId,
					space,
					found.product,
					undefined,
					null
				),
			};
}

/// The unit a code stands for, where the space has units.
export const unitIn = (
	space: { modules: string[] },
	{ product, unit }: Extract<Resolved, { kind: 'product' }>
) => unitsOf(space, product).find((u) => u.id === unit?.id);

/// Names a line whose code belongs to a product by now, e.g. because somebody
/// else created it. Without an answer it stays as it is.
export async function nameIfKnown(
	spaceId: string,
	space: { modules: string[] },
	{ id, code }: ScanLine,
	online: boolean
): Promise<void> {
	if (!code) return;
	const owner = scanKey();
	const found = await resolveCode(spaceId, code, online).catch(() => null);
	if (found?.kind === 'product' && owner && scanKey() === owner)
		nameLine(spaceId, id, found.product, unitIn(space, found), space);
}

async function scanCode(
	spaceId: string,
	space: Space,
	raw: string,
	online: boolean,
	mine: () => boolean
): Promise<ScanOutcome | null> {
	// As the server stores it; a serial number keeps its spaces.
	const code = raw.replace(/\s+/g, '');
	const same = (l: ScanLine) => l.code === code && !l.gone;
	const has = (l: ScanLine) => same(l) && !l.lotCode;
	const list = scanList(spaceId).lines;
	const known = list.find(has) ?? list.find(same);
	if (known?.product) {
		const { product } = known;
		return {
			kind: 'counted',
			line: count(spaceId, has, {
				...known,
				expiresOn: bestBefore(product),
				lotCode: undefined,
				changedFrom: undefined,
			}),
		};
	}
	const found = await resolveCode(spaceId, raw, online);
	if (!mine()) return null;
	if (found.kind === 'device') return countDevice(spaceId, found);
	if (found.kind === 'product') {
		const { product } = found;
		const unit = unitIn(space, found);
		const unnamed = scanList(spaceId).lines.find(has);
		// Somebody created it meanwhile.
		if (unnamed && !unnamed.product)
			nameLine(spaceId, unnamed.id, product, unit, space);
		return {
			kind: 'counted',
			line: countProduct(spaceId, space, product, unit, code),
		};
	}
	// One without a name yet goes on counting, whatever the lookup says now.
	if (!scanList(spaceId).lines.some(has)) {
		if (found.kind === 'offline')
			return notice({
				title: 'net.offline',
				text: t('scanMode.offline'),
			});
		const refused = scanNotice(found, space);
		if (refused)
			return notice({ title: refused.title, text: t(refused.text) });
	}
	const suggestion =
		found.kind === 'suggestion'
			? {
					name: found.wcpd.name,
					wcpdProductId: found.wcpd.wcpdProductId,
				}
			: undefined;
	return {
		kind: 'counted',
		line: count(spaceId, has, {
			code,
			product: null,
			suggestion,
			expiresOn: null,
		}),
	};
}

/// Puts a scan into the list of the space; scans may overlap, each counts when its
/// lookup is done. Null when the account changed meanwhile. Never throws an API
/// error.
export async function scanInto(
	spaceId: string,
	space: Space,
	content: string,
	online: boolean,
	source: Source
): Promise<ScanOutcome | null> {
	const owner = scanKey();
	const mine = () => !!owner && scanKey() === owner;
	const reading = readIn(spaceId, content, source);
	try {
		if (reading.kind === 'label')
			return await scanLabel(spaceId, space, reading.label, online, mine);
		if (reading.kind !== 'code') return notice(readingNotice(reading));
		return await scanCode(spaceId, space, reading.code, online, mine);
	} catch (error) {
		return notice({ text: errorText(error) });
	}
}

/// A product as the copy, else the server has it now, a merged one as the kept
/// one. Null when it is gone, undefined when nobody can say.
async function productNow(
	spaceId: string,
	id: string,
	online: boolean
): Promise<ScanProduct | null | undefined> {
	const copied = !!readableCopy(spaceId);
	const known = copied && copyProduct(spaceId, id);
	if (known) return known;
	const load = async (id: string) =>
		(await gqlWithin(LOOKUP_MS, productDocument, { spaceId, id })).product;
	if (online)
		try {
			return await load(id).catch(async (error) => {
				if (!(error instanceof GqlError) || error.code !== 'NOT_FOUND')
					throw error;
				const { product: kept } = (
					await gqlWithin(LOOKUP_MS, keptProductDocument, {
						spaceId,
						id,
					})
				).productChanges;
				return kept && load(kept.id);
			});
		} catch {
			// No answer: what the copy says counts.
		}
	return copied ? null : undefined;
}

/// A line with its product as it is now.
function renewed(line: ScanLine, now: ScanProduct | null): ScanLine {
	if (!now) return { ...line, gone: true };
	const unit = now.units?.find((u) => u.id === line.unit?.id);
	const lost = line.unit && !unit;
	const counted =
		line.changedFrom ?? (lost ? line.unit!.name : line.product!.baseUnit);
	return {
		...line,
		product: now,
		unit,
		code: lost ? null : line.code,
		gone: undefined,
		changedFrom: lost || now.baseUnit !== counted ? counted : undefined,
	};
}

/// Compares the lines with their products as they are now: takes over names and
/// packs, and marks what needs a look before it can be booked.
export async function checkLines(
	spaceId: string,
	online: boolean
): Promise<void> {
	const owner = scanKey();
	const ids = new Set(
		scanList(spaceId).lines.flatMap((l) => l.product?.id ?? [])
	);
	const now = new Map(
		await Promise.all(
			[...ids].map(
				async (id) =>
					[id, await productNow(spaceId, id, online)] as const
			)
		)
	);
	if (scanKey() !== owner) return;
	const list = scanList(spaceId);
	const lines = list.lines.map((l) => {
		const product = l.product && now.get(l.product.id);
		return l.product && product !== undefined ? renewed(l, product) : l;
	});
	if (JSON.stringify(lines) !== JSON.stringify(list.lines))
		save(spaceId, { ...list, lines });
}

/// The pieces of a line in the base unit: each wants a serial number.
export const piecesOf = ({ quantity, unit }: ScanLine): number =>
	readAmount(quantity, unit)?.base ?? 0;

/// Whether numbers are missing, or there are more than pieces.
export const wantsSerials = (line: ScanLine): boolean =>
	!!line.serials && line.serials.length !== piecesOf(line);

/// Whether a line can be booked.
export const isReady = (line: ScanLine): boolean =>
	!!line.product &&
	!line.gone &&
	!line.changedFrom &&
	!wantsSerials(line) &&
	!!readAmount(line.quantity, line.unit);

/// Queues the lines on their way, all or none. Done again it is the same
/// requests, which the queue and the server know.
function finish(spaceId: string, locale: string) {
	const { outgoing, ...rest } = scanList(spaceId);
	if (!outgoing) return;
	bookAll(
		outgoing.lines.map((line) => ({
			movementId: line.id,
			spaceId,
			type: 'receive' as const,
			product: line.product!,
			location: outgoing.place,
			...(line.serials
				? {
						serials: line.serials,
						quantity: String(line.serials.length),
					}
				: {
						quantity: readAmount(line.quantity, line.unit)!
							.quantity,
						unit: line.unit,
					}),
			expiresOn: line.expiresOn,
			lotCode: line.lotCode,
		})),
		locale,
		outgoing.occurredAt
	);
	try {
		save(spaceId, rest);
	} catch {
		// E.g. a full disk: the next `finish` does it.
	}
}

/// Finishes what a killed app was booking, in all spaces; on the start of the app.
export const finishBookings = (locale: string) =>
	lists().forEach(([spaceId]) => finish(spaceId, locale));

/// Books a receipt per line, all or none, and empties the list; the number of
/// lines, 0 when something is missing, needs a look (`checkLines`) or there is
/// nothing (a second press).
export async function bookScanList(
	spaceId: string,
	locale: string,
	online: boolean
): Promise<number> {
	const owner = scanKey();
	finish(spaceId, locale);
	await checkLines(spaceId, online);
	if (scanKey() !== owner) return 0;
	const { place, lines } = scanList(spaceId);
	if (!place || !lines.length || !lines.every(isReady)) return 0;
	const occurredAt = new Date().toISOString();
	save(spaceId, { place, lines: [], outgoing: { place, lines, occurredAt } });
	try {
		finish(spaceId, locale);
	} catch (error) {
		save(spaceId, { place, lines });
		throw error;
	}
	return lines.length;
}
