import prisma from '../database.js';
import type { Prisma } from '../generated/prisma/client.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';
import { withCodes } from './ProductService.js';
import { movementInclude, stockInclude } from './StockService.js';

const PAGE = 500;
// shortcut: master data is found by updatedAt minus this margin, so a write
// whose transaction commits later than that after its timestamp is missed and
// rows of that time come again (a merge may run 30 s); a change sequence for master data replaces
// it when the app keeps a full offline copy (release 2).
const MARGIN_MS = 35_000;

function invalid(): never {
	throw Object.assign(new HttpError(400, ErrorCodes.VALIDATION), {
		message: 'Invalid cursor',
	});
}

/// The cursor: the last movement seq and the master-data watermark.
function parse(since: string | null | undefined) {
	if (!since) return { seq: 0n, at: new Date(0) };
	try {
		const { s, t } = JSON.parse(
			Buffer.from(since, 'base64url').toString()
		) as { s: unknown; t: unknown };
		const at = new Date(String(t));
		if (
			typeof s !== 'string' ||
			!/^\d+$/.test(s) ||
			Number.isNaN(at.getTime())
		) {
			invalid();
		}
		return { seq: BigInt(s), at };
	} catch {
		invalid();
	}
}

const cursorOf = (seq: bigint, at: Date) =>
	Buffer.from(
		JSON.stringify({ s: seq.toString(), t: at.toISOString() })
	).toString('base64url');

/// What changed in the space since the cursor: movements by seq (at most 500,
/// `hasMore` beyond), before them known ones that a merge gave another product,
/// stock items, settings, locations and the `visible`
/// products by updatedAt, plus the products of the returned rows.
/// Bookings hold the space lock, so seq follows commit order within a space.
export async function changes(
	visible: Prisma.ProductWhereInput,
	spaceId: string,
	since: string | null | undefined
) {
	const { seq, at } = parse(since);
	const next = new Date(Date.now() - MARGIN_MS);
	const page = await prisma.movement.findMany({
		where: { spaceId, seq: { gt: seq } },
		include: movementInclude,
		orderBy: { seq: 'asc' },
		take: PAGE + 1,
	});
	const fresh = page.slice(0, PAGE);
	// shortcut: not paged, a merge of a product with very many bookings sends
	// them all at once; page them when that gets too large for a phone.
	const remapped = await prisma.movement.findMany({
		where: { spaceId, seq: { lte: seq }, mergedAt: { gt: at } },
		include: movementInclude,
		orderBy: { seq: 'asc' },
	});
	const movements = [...remapped, ...fresh];
	const stockItems = await prisma.stockItem.findMany({
		where: { spaceId, updatedAt: { gt: at } },
		include: stockInclude,
	});
	const locations = await prisma.location.findMany({
		where: { spaceId, updatedAt: { gt: at } },
	});
	const settings = await prisma.productSpaceSetting.findMany({
		where: { spaceId, updatedAt: { gt: at }, product: { deletedAt: null } },
	});
	const used = [...movements, ...stockItems, ...settings].flatMap((r) =>
		r.productId ? [r.productId] : []
	);
	const products = await prisma.product.findMany({
		where: {
			AND: [
				// Whoever sees the kept product learns that the other is gone.
				{ OR: [visible, { mergedInto: { is: visible } }] },
				{ OR: [{ updatedAt: { gt: at } }, { id: { in: used } }] },
			],
		},
		include: withCodes,
	});
	return {
		cursor: cursorOf(fresh.at(-1)?.seq ?? seq, next > at ? next : at),
		hasMore: page.length > PAGE,
		movements,
		stockItems,
		settings,
		locations: locations.filter((l) => !l.deletedAt),
		deletedLocationIds: locations
			.filter((l) => l.deletedAt)
			.map((l) => l.id),
		products: products.filter((p) => !p.deletedAt),
		deletedProductIds: products.filter((p) => p.deletedAt).map((p) => p.id),
	};
}
