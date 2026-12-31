import DataLoader from 'dataloader';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { byMovement } from '../../services/AssignmentService.js';
import {
	type InSpace,
	onHand,
	onOrder,
} from '../../services/MinStockService.js';
import { activeModules } from '../../services/modules.js';
import { closingsOf, receiptsOf } from '../../services/ReceiptService.js';
import { lastWithdrawals } from '../../services/ProjectService.js';
import { liveFields } from '../../services/customFieldValues.js';
import { entryInclude } from '../../services/SupplierService.js';
import {
	keyOf,
	type OwnerKey,
	ownerOfSpace,
	ownerWhere,
	type ProductWithCodes,
	unitsQuery,
	withCodes,
} from '../../services/ProductService.js';
import type { User } from '../context.js';
import {
	canSeePrices,
	readableSpaceIds,
	visibleProductFilter,
} from '../policies/product.policy.js';

type PreferredSupplier = Prisma.SupplierProductGetPayload<{
	include: ReturnType<typeof entryInclude>;
}>;

/// The DataLoaders of one request; every resolver that would query per parent
/// goes through one of them.
export function createLoaders(prisma: PrismaClient, user: User | null) {
	return {
		/// The live locations of a space, so path and children cost one query.
		locationsBySpace: new DataLoader(
			async (spaceIds: readonly string[]) => {
				const rows = await prisma.location.findMany({
					where: { spaceId: { in: [...spaceIds] }, deletedAt: null },
					orderBy: [{ name: 'asc' }, { createdAt: 'asc' }],
				});
				return spaceIds.map((id) =>
					rows.filter((l) => l.spaceId === id)
				);
			}
		),
		/// The live custom fields of catalogs, by owner key. Batches only: a
		/// mutation of the same request may have changed them.
		customFields: new DataLoader(
			(owners: readonly OwnerKey[]) =>
				Promise.all(
					owners.map((key) => liveFields(prisma, ownerWhere(key)))
				),
			{ cache: false }
		),
		/// The units of products with their codes.
		unitsByProduct: new DataLoader(
			async (productIds: readonly string[]) => {
				const rows = await prisma.productUnit.findMany({
					where: { productId: { in: [...productIds] } },
					...unitsQuery,
				});
				const units = new Map<string, typeof rows>();
				for (const row of rows) {
					const list = units.get(row.productId);
					if (list) list.push(row);
					else units.set(row.productId, [row]);
				}
				return productIds.map((id) => units.get(id) ?? []);
			}
		),
		/// A live product the caller may see in the space's catalog, else null.
		/// Batches only, like `stockLevel`.
		visibleProduct: new DataLoader(
			async (keys: readonly InSpace[]) => {
				const found = new Map<string, ProductWithCodes>();
				for (const spaceId of new Set(keys.map((k) => k.spaceId))) {
					const visible = await visibleProductFilter(
						{ prisma, user },
						await ownerOfSpace(spaceId)
					);
					const ids = keys
						.filter((k) => k.spaceId === spaceId)
						.map((k) => k.productId);
					const products = await prisma.product.findMany({
						where: {
							AND: [
								visible,
								{ id: { in: ids }, deletedAt: null },
							],
						},
						include: withCodes,
					});
					for (const p of products)
						found.set(`${spaceId}:${p.id}`, p);
				}
				return keys.map(
					(k) => found.get(`${k.spaceId}:${k.productId}`) ?? null
				);
			},
			{ cache: false }
		),
		/// Stock and minimum of a product in a space. Batches only: a later
		/// mutation of the same request must not see an old amount.
		stockLevel: new DataLoader(
			async (keys: readonly InSpace[]) => {
				const stock = await onHand(prisma, keys);
				const settings = await prisma.productSpaceSetting.findMany({
					where: {
						spaceId: { in: keys.map((k) => k.spaceId) },
						productId: { in: keys.map((k) => k.productId) },
					},
				});
				const minimum = new Map(
					settings.map((s) => [
						`${s.spaceId}:${s.productId}`,
						s.minQuantity,
					])
				);
				return keys.map((k, i) => ({
					// eslint-disable-next-line security/detect-object-injection -- array index
					onHand: stock[i]!,
					minQuantity:
						minimum.get(`${k.spaceId}:${k.productId}`) ?? null,
				}));
			},
			{ cache: false }
		),
		/// What of a product is still to come. Batches only, like `stockLevel`.
		onOrder: new DataLoader(
			(keys: readonly InSpace[]) => onOrder(prisma, keys),
			{ cache: false }
		),
		/// What of a product is in drafts of orders.
		inDrafts: new DataLoader(
			(keys: readonly InSpace[]) =>
				onOrder(prisma, keys, { equals: 'draft' }),
			{ cache: false }
		),
		/// The product at its preferred supplier; null while the space has no
		/// orders. For products the caller sees, else null.
		preferredSupplier: new DataLoader(async (keys: readonly InSpace[]) => {
			const found = new Map<string, PreferredSupplier>();
			for (const spaceId of new Set(keys.map((k) => k.spaceId))) {
				const modules = await activeModules(prisma, spaceId);
				if (!modules.includes('orders')) continue;
				const visible = await visibleProductFilter(
					{ prisma, user },
					await ownerOfSpace(spaceId)
				);
				const productId = {
					in: keys
						.filter((k) => k.spaceId === spaceId)
						.map((k) => k.productId),
				};
				for (const e of await prisma.supplierProduct.findMany({
					where: { preferred: true, productId, product: visible },
					include: entryInclude(visible),
				}))
					found.set(`${spaceId}:${e.productId}`, e);
			}
			return keys.map(
				(k) => found.get(`${k.spaceId}:${k.productId}`) ?? null
			);
		}),
		/// Lots by id; whoever sees the row or booking sees its lot.
		lots: new DataLoader(async (ids: readonly string[]) => {
			const rows = await prisma.lot.findMany({
				where: { id: { in: [...ids] } },
			});
			const lots = new Map(rows.map((l) => [l.id, l]));
			return ids.map((id) => lots.get(id) ?? null);
		}),
		/// Id and name of suppliers, also of deleted ones.
		suppliers: new DataLoader(async (ids: readonly string[]) => {
			const rows = await prisma.supplier.findMany({
				where: { id: { in: [...ids] } },
				select: { id: true, name: true },
			});
			return ids.map((id) => rows.find((s) => s.id === id) ?? null);
		}),
		/// Where a product belongs in a space: its default location, else where most
		/// of it lies. Batches only, like `stockLevel`.
		usualLocation: new DataLoader(
			async (keys: readonly InSpace[]) => {
				const where = {
					spaceId: { in: keys.map((k) => k.spaceId) },
					productId: { in: keys.map((k) => k.productId) },
				};
				const live = { deletedAt: null };
				const settings = await prisma.productSpaceSetting.findMany({
					where: { ...where, defaultLocation: live },
				});
				const rows = await prisma.stockItem.findMany({
					where: { ...where, quantity: { gt: 0 }, location: live },
					orderBy: [{ quantity: 'desc' }, { id: 'asc' }],
				});
				return keys.map(({ spaceId, productId }) => {
					const of = (r: InSpace) =>
						r.spaceId === spaceId && r.productId === productId;
					return (
						settings.find(of)?.defaultLocationId ??
						rows.find(of)?.locationId ??
						null
					);
				});
			},
			{ cache: false }
		),
		/// What arrived of orders.
		receiptsByOrder: new DataLoader(
			async (ids: readonly string[]) => {
				const receipts = await receiptsOf(prisma, ids);
				return ids.map((id) =>
					receipts.filter((r) => r.orderId === id)
				);
			},
			{ cache: false }
		),
		closingsByOrder: new DataLoader(
			async (ids: readonly string[]) => {
				const closings = await closingsOf(prisma, ids);
				return ids.map((id) =>
					closings.filter((c) => c.orderId === id)
				);
			},
			{ cache: false }
		),
		/// When something the caller may read was last taken on a project. Batches
		/// only, like `stockLevel`.
		lastWithdrawal: new DataLoader(
			async (
				projects: readonly (Parameters<typeof keyOf>[0] & {
					id: string;
				})[]
			) => {
				// Those of one request belong to one catalog.
				const owners = [...new Set(projects.map(keyOf))];
				const spaceIds = await Promise.all(
					owners.map((key) => readableSpaceIds({ prisma, user }, key))
				);
				const last = await lastWithdrawals(
					projects.map((p) => p.id),
					spaceIds.flat()
				);
				return projects.map((p) => last.get(p.id) ?? null);
			},
			{ cache: false }
		),
		/// `canSeePrices` by catalog.
		seesPrices: new DataLoader((ownerKeys: readonly string[]) =>
			Promise.all(
				ownerKeys.map((key) => canSeePrices({ prisma, user }, key))
			)
		),
		/// The same by space.
		seesPricesOf: new DataLoader((spaceIds: readonly string[]) =>
			Promise.all(
				spaceIds.map(async (id) =>
					canSeePrices({ prisma, user }, await ownerOfSpace(id))
				)
			)
		),
		/// Who had the device, by the booking of the issue or return.
		assignmentByMovement: new DataLoader(async (ids: readonly string[]) => {
			const found = await byMovement(ids);
			return ids.map((id) => found.get(id) ?? null);
		}),
		/// Id and name of users, for the history (never the e-mail).
		userNames: new DataLoader(async (ids: readonly string[]) => {
			const rows = await prisma.user.findMany({
				where: { id: { in: [...ids] } },
				select: { id: true, name: true },
			});
			return ids.map(
				(id) => rows.find((u) => u.id === id) ?? { id, name: '' }
			);
		}),
		/// All teams of a user (across organisations), oldest first.
		teamsByUser: new DataLoader(async (userIds: readonly string[]) => {
			const rows = await prisma.teamMember.findMany({
				where: { userId: { in: [...userIds] } },
				include: { team: true },
			});
			const teams = rows
				.map((r) => ({ userId: r.userId, team: r.team }))
				.sort(
					(a, b) =>
						a.team.createdAt.getTime() - b.team.createdAt.getTime()
				);
			return userIds.map((id) =>
				teams.filter((t) => t.userId === id).map((t) => t.team)
			);
		}),
	};
}

export type Loaders = ReturnType<typeof createLoaders>;
