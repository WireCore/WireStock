import prisma from '../database.js';
import type { Lot, Prisma } from '../generated/prisma/client.js';
import type { User } from '../graphql/context.js';
import { createLoaders } from '../graphql/dataloader/index.js';
import { gqlError } from '../graphql/errors.js';
import { visibleProductFilter } from '../graphql/policies/product.policy.js';
import { assertSpaceRole } from '../graphql/policies/space.policy.js';
import { pathOf } from '../services/CountService.js';
import * as MinStockService from '../services/MinStockService.js';
import { choiceName, shownValues } from '../services/customFieldValues.js';
import {
	keyOf,
	listProducts,
	type OwnerKey,
	productSearch,
	type ProductWithCodes,
} from '../services/ProductService.js';
import * as ShoppingService from '../services/ShoppingService.js';
import * as SpaceService from '../services/SpaceService.js';
import * as StockService from '../services/StockService.js';
import { ErrorCodes } from '../utils/ErrorCodes.js';

/// The read tools, as one person: everything goes through the policies and
/// services of the GraphQL API. Results are cut at `MAX_ROWS`; `more` says so.
export const MAX_ROWS = 50;
/// Products looked at for a similar one, per word.
const CANDIDATES = 200;

type Space = SpaceService.SpaceView;

export function toolsFor(user: User) {
	const ctx = { user, prisma };
	const loaders = createLoaders(prisma, user);

	/// The spaces the person can read: private, shared, and those of their
	/// organizations; or the one of `spaceId` (else NOT_FOUND).
	async function spaces(spaceId?: string): Promise<Space[]> {
		if (spaceId) {
			await assertSpaceRole(ctx, spaceId, 'viewer');
			const space = await SpaceService.getSpace(user.id, spaceId);
			return space ? [space] : [];
		}
		const memberships = await prisma.member.findMany({
			where: { userId: user.id },
			select: { organizationId: true },
		});
		const lists = await Promise.all([
			SpaceService.listSpaces(user.id),
			...memberships.map((m) =>
				SpaceService.listSpaces(user.id, m.organizationId)
			),
		]);
		return [
			...new Map(lists.flat().map((space) => [space.id, space])).values(),
		];
	}

	const has = (space: Space, module: string) =>
		space.modules.includes(module);

	const productOf = async (p: ProductWithCodes) => {
		const fields = shownValues(
			await loaders.customFields.load(keyOf(p)),
			p
		);
		return {
			productId: p.id,
			name: p.name,
			manufacturer: p.manufacturer,
			category: p.category,
			tags: p.tags as string[],
			...(fields.length && {
				customFields: fields.map(({ field, value }) => ({
					name: field.name,
					value:
						field.type === 'choice'
							? choiceName(field, value)
							: value,
				})),
			}),
		};
	};

	/// The rows of `load` for each space, named after it.
	async function perSpace<T>(
		from: Space[],
		load: (space: Space) => Promise<T[]>
	) {
		const rows = [];
		for (const space of from) {
			for (const row of await load(space)) {
				rows.push({ spaceId: space.id, space: space.name, ...row });
			}
		}
		return rows;
	}

	const cut = <T>(rows: T[]) => ({
		items: rows.slice(0, MAX_ROWS),
		more: rows.length > MAX_ROWS,
	});

	/// Stock rows of these spaces with their place.
	const stockIn = (
		from: Space[],
		args: Omit<
			Parameters<typeof StockService.listStock>[1],
			'includeSublocations'
		>
	) =>
		perSpace(from, async (space) => {
			const places = await loaders.locationsBySpace.load(space.id);
			const items = await StockService.listStock(space.id, {
				...args,
				includeSublocations: true,
			});
			return items.map((item) => ({
				productId: item.productId,
				product: item.product.name,
				locationId: item.locationId,
				location: pathOf(places, item.locationId).join(' / '),
				quantity: Number(item.quantity),
				unit: item.product.baseUnit,
				expiresOn:
					StockService.expiryOf(item)?.toISOString().slice(0, 10) ??
					null,
				opened: item.openedOn !== null,
				...lotOf(item.lot),
			}));
		});

	return {
		async list_spaces() {
			const all = (await spaces()).map((s) => ({
				spaceId: s.id,
				name: s.name,
				owner: s.owner.name,
				role: s.myRole,
				modules: s.modules,
			}));
			return {
				spaces: all.slice(0, MAX_ROWS),
				more: all.length > MAX_ROWS,
			};
		},

		async list_locations({ spaceId }: { spaceId: string }) {
			await assertSpaceRole(ctx, spaceId, 'viewer');
			const places = await loaders.locationsBySpace.load(spaceId);
			const all = places
				.map((l) => ({
					locationId: l.id,
					path: pathOf(places, l.id).join(' / '),
					type: l.type,
				}))
				.sort((a, b) => a.path.localeCompare(b.path));
			return {
				locations: all.slice(0, MAX_LOCATIONS),
				more: all.length > MAX_LOCATIONS,
			};
		},

		async search_products({
			query,
			spaceId,
		}: {
			query: string;
			spaceId?: string;
		}) {
			const from = await spaces(spaceId);
			const owners = new Map<OwnerKey, Space[]>();
			for (const space of from) {
				const key: OwnerKey = `${space.owner.kind === 'user' ? 'u' : 'o'}:${space.owner.id}`;
				owners.set(key, [...(owners.get(key) ?? []), space]);
			}
			const found: Found[] = [];
			for (const [owner, ownSpaces] of owners) {
				const visible = await visibleProductFilter(ctx, owner);
				for (const hit of await matches(visible, query)) {
					found.push({ ...hit, spaces: ownSpaces });
				}
			}
			found.sort((a, b) => b.score - a.score);
			const shown = found.slice(0, MAX_PRODUCTS);
			const keys = shown.flatMap((f) =>
				f.spaces.map((s) => ({
					spaceId: s.id,
					productId: f.product.id,
				}))
			);
			// What is there: not the devices persons have.
			const amounts = await MinStockService.onHand(prisma, keys, false);
			const stock = new Map(
				keys.map((key, i) => [
					`${key.spaceId}:${key.productId}`,
					amounts.at(i),
				])
			);
			return {
				products: await Promise.all(
					shown.map(
						async ({ product, match, spaces: ownSpaces }) => ({
							...(await productOf(product)),
							match,
							unit: product.baseUnit,
							stock: ownSpaces.map((s) => ({
								spaceId: s.id,
								space: s.name,
								quantity: Number(
									stock.get(`${s.id}:${product.id}`)
								),
							})),
						})
					)
				),
				more: found.length > MAX_PRODUCTS,
			};
		},

		async get_stock({
			productId,
			query,
			spaceId,
			locationId,
		}: {
			productId?: string;
			query?: string;
			spaceId?: string;
			locationId?: string;
		}) {
			let within = spaceId;
			if (locationId) {
				const place = await prisma.location.findFirst({
					where: { id: locationId, deletedAt: null },
					select: { spaceId: true },
				});
				// A place elsewhere looks like one that does not exist.
				if (!place || (spaceId && spaceId !== place.spaceId))
					throw gqlError(ErrorCodes.NOT_FOUND);
				within = place.spaceId;
			}
			const rows = await stockIn(await spaces(within), {
				locationId,
				productId,
				search: query,
				sort: 'NAME',
			});
			const totals = new Map<string, Total>();
			for (const row of rows) {
				const key = `${row.spaceId}:${row.productId}`;
				const { spaceId, space, productId, product, unit } = row;
				const before = totals.get(key)?.quantity ?? 0;
				totals.set(key, {
					spaceId,
					space,
					productId,
					product,
					// The amounts have three decimals at most.
					quantity: Number((before + row.quantity).toFixed(3)),
					unit,
				});
			}
			return {
				totals: [...totals.values()].slice(0, MAX_ROWS),
				...cut(rows),
			};
		},

		async list_expiring({
			withinDays,
			spaceId,
		}: {
			withinDays: number;
			spaceId?: string;
		}) {
			const from = await spaces(spaceId);
			const rows = await stockIn(
				from.filter((s) => has(s, 'expiry')),
				{ expiringWithinDays: withinDays, sort: 'EXPIRES_ON' }
			);
			return cut(
				rows.sort((a, b) =>
					(a.expiresOn ?? '').localeCompare(b.expiresOn ?? '')
				)
			);
		},

		async list_low_stock({ spaceId }: { spaceId?: string }) {
			// Empty for a space without the module.
			const rows = await perSpace(await spaces(spaceId), async (space) =>
				(await MinStockService.lowStock(space.id)).map((l) => ({
					productId: l.product.id,
					product: l.product.name,
					quantity: Number(l.onHand),
					minimum: Number(l.minQuantity),
					unit: l.product.baseUnit,
				}))
			);
			return cut(rows);
		},

		async get_shopping_list({ spaceId }: { spaceId?: string }) {
			const from = await spaces(spaceId);
			const rows = await perSpace(
				from.filter((s) => has(s, 'shopping')),
				async (space) => {
					const lines = await ShoppingService.list(space.id, false);
					const products = await loaders.visibleProduct.loadMany(
						lines.map((l) => ({
							spaceId: space.id,
							productId: l.productId ?? '',
						}))
					);
					return lines.map((line, i) => {
						const product = products.at(i);
						return {
							name: line.name,
							quantity:
								line.quantity === null
									? null
									: Number(line.quantity),
							unit:
								product && !(product instanceof Error)
									? product.baseUnit
									: line.unit,
							note: line.note,
							automatic: line.source !== 'manual',
						};
					});
				}
			);
			return cut(rows);
		},
	};
}

/// The batch or serial number, only on rows that have one.
const lotOf = (lot: Lot | null) =>
	lot ? { [lot.kind === 'batch' ? 'batch' : 'serialNumber']: lot.code } : {};

type Total = {
	spaceId: string;
	space: string;
	productId: string;
	product: string;
	quantity: number;
	unit: string;
};

const MAX_LOCATIONS = 200;
const MAX_PRODUCTS = 20;

type Match = 'gtin' | 'name' | 'similar';
type Hit = { product: ProductWithCodes; match: Match; score: number };
type Found = Hit & { spaces: Space[] };

const words = (text: string) => [
	...new Set(
		text
			.toLowerCase()
			.split(/[^\p{L}\p{N}]+/u)
			.filter((w) => w.length >= 3)
	),
];

/// The products `visible` allows, best first by score: with this code; named
/// exactly so, then starting so, then containing it; with every word of it; and
/// similar ones, by single words or by the category and the tags of the ones
/// found by name.
/// shortcut: compares words with LIKE like the catalog search, so spelling
/// mistakes find nothing; a FULLTEXT or trigram index once catalogs outgrow it.
async function matches(
	visible: Prisma.ProductWhereInput,
	query: string
): Promise<Hit[]> {
	const hits = new Map<string, Hit>();
	const add = (product: ProductWithCodes, match: Match, score: number) => {
		if ((hits.get(product.id)?.score ?? -1) < score)
			hits.set(product.id, { product, match, score });
	};
	const code = query.replace(/\s+/g, '');
	if (/^\d{8,14}$/.test(code)) {
		const [product] = await listProducts(
			{ AND: [visible, { codes: { some: { code } } }] },
			{ take: 1, skip: 0 }
		);
		if (product) return [{ product, match: 'gtin', score: 1000 }];
	}
	// Each cut on its own, so that many weaker hits never push out a better one.
	// The database compares the names: without case and accents.
	const phrase = query.trim().replace(/\s+/g, ' ');
	const like = phrase.replace(/[\\%_]/g, '\\$&');
	const best = (...filters: Prisma.ProductWhereInput[]) =>
		listProducts(
			{ AND: [visible, ...filters] },
			{ take: MAX_PRODUCTS + 1, skip: 0 }
		);
	const named: ProductWithCodes[] = [];
	for (const [name, score] of [
		[{ equals: phrase }, 900],
		[{ startsWith: like }, 850],
		[{ contains: like }, 800],
	] as const) {
		const found = await best({ name });
		named.push(...found);
		for (const product of found) add(product, 'name', score);
	}
	// Every word of it, in any order, also in category, maker, tags and codes.
	const parts = like.match(/\S*[\p{L}\p{N}]\S*/gu);
	if (parts) {
		for (const product of await best(
			...parts.slice(0, 8).map(productSearch)
		))
			add(product, 'similar', 700);
	}
	const wanted = words(query);
	for (const word of wanted.slice(0, 8)) {
		for (const product of await listProducts(visible, {
			search: word,
			take: CANDIDATES,
			skip: 0,
		})) {
			const text = product.searchText;
			add(
				product,
				'similar',
				80 * wanted.filter((w) => text.includes(w)).length
			);
		}
	}
	const categories = named.flatMap((p) => p.category ?? []);
	const tags = new Set(named.flatMap((p) => p.tags as string[]));
	const terms = [...new Set([...categories, ...tags])].slice(0, 8);
	for (const term of terms) {
		for (const product of await listProducts(visible, {
			search: term,
			take: MAX_PRODUCTS,
			skip: 0,
		})) {
			const shares =
				categories.includes(product.category ?? '') ||
				(product.tags as string[]).some((t) => tags.has(t));
			if (shares) add(product, 'similar', 50);
		}
	}
	return [...hits.values()];
}
