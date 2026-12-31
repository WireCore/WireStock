import type { Prisma } from '../../generated/prisma/client.js';
import { changeLotSupplier } from '../../services/LotService.js';
import { keyOf } from '../../services/ProductService.js';
import * as SupplierService from '../../services/SupplierService.js';
import { ErrorCodes } from '../../utils/ErrorCodes.js';
import type { Context } from '../context.js';
import { gqlError, requireUser, withHttpErrors } from '../errors.js';
import { assertLotReadable } from '../policies/lot.policy.js';
import { assertProductRole } from '../policies/product.policy.js';
import {
	assertSupplier,
	assertSuppliers,
} from '../policies/supplier.policy.js';

type InSpace = { spaceId: string };
type Pair = InSpace & { supplierId: string; productId: string };
type Owned = { ownerUserId: string | null; organizationId: string | null };

/// A manager, the supplier and a product they see; each else NOT_FOUND.
async function pairFor(ctx: Context, { spaceId, supplierId, productId }: Pair) {
	const { id: userId } = await requireUser(ctx);
	const access = await assertSupplier(ctx, spaceId, supplierId, 'manager');
	await assertProductRole(ctx, spaceId, productId, 'manager');
	return { ...access, by: { userId, spaceId } };
}

const ownerKeyOf = ({ owner }: { owner: { kind: string; id: string } }) =>
	`${owner.kind === 'organization' ? 'o' : 'u'}:${owner.id}`;

export const supplierResolvers = {
	Supplier: {
		productCount: (s: { _count: { products: number } }) =>
			s._count.products,
	},
	SupplierProduct: {
		// Wherever an entry comes from: nobody else gets a price.
		price: async (
			e: { price: Prisma.Decimal | null; supplier: Owned },
			_: unknown,
			ctx: Context
		) =>
			(await ctx.loaders.seesPrices.load(keyOf(e.supplier)))
				? e.price
				: null,
	},
	Lot: {
		supplier: (
			lot: { supplierId: string | null },
			_: unknown,
			ctx: Context
		) =>
			lot.supplierId ? ctx.loaders.suppliers.load(lot.supplierId) : null,
	},
	Space: {
		canSeePrices: (
			space: Parameters<typeof ownerKeyOf>[0],
			_: unknown,
			ctx: Context
		) => ctx.loaders.seesPrices.load(ownerKeyOf(space)),
		hasSuppliers: (space: Parameters<typeof ownerKeyOf>[0]) =>
			SupplierService.hasSuppliers(ownerKeyOf(space)),
	},
	Query: {
		suppliers: async (
			_: unknown,
			{
				spaceId,
				...args
			}: InSpace & { search?: string | null; take: number; skip: number },
			ctx: Context
		) => {
			await requireUser(ctx);
			const { ownerKey, visible } = await assertSuppliers(
				ctx,
				spaceId,
				'viewer'
			);
			return withHttpErrors(
				SupplierService.listSuppliers(ownerKey, visible, args)
			);
		},
		supplier: async (
			_: unknown,
			{ spaceId, id }: InSpace & { id: string },
			ctx: Context
		) => {
			await requireUser(ctx);
			return (await assertSupplier(ctx, spaceId, id, 'viewer')).supplier;
		},
		supplierProducts: async (
			_: unknown,
			{
				spaceId,
				supplierId,
				productId,
				...page
			}: InSpace & {
				supplierId?: string | null;
				productId?: string | null;
				take: number;
				skip: number;
			},
			ctx: Context
		) => {
			await requireUser(ctx);
			const { visible } = await assertSuppliers(ctx, spaceId, 'viewer');
			if (!supplierId === !productId)
				throw gqlError(ErrorCodes.VALIDATION);
			const of = supplierId
				? {
						supplierId: (
							await assertSupplier(
								ctx,
								spaceId,
								supplierId,
								'viewer'
							)
						).supplier.id,
					}
				: {
						productId: (
							await assertProductRole(
								ctx,
								spaceId,
								productId!,
								'viewer'
							)
						).id,
					};
			return withHttpErrors(
				SupplierService.listEntries(of, visible, page)
			);
		},
	},
	Mutation: {
		setLotSupplier: async (
			_: unknown,
			{
				spaceId,
				lotId,
				supplierId,
			}: InSpace & { lotId: string; supplierId?: string | null },
			ctx: Context
		) => {
			const { id: userId } = await requireUser(ctx);
			await assertSuppliers(ctx, spaceId, 'manager');
			const { lot } = await assertLotReadable(ctx, spaceId, lotId);
			await withHttpErrors(
				changeLotSupplier({ userId, spaceId }, lot, supplierId ?? null)
			);
			return (await assertLotReadable(ctx, spaceId, lotId)).lot;
		},
		createSupplier: async (
			_: unknown,
			{
				spaceId,
				input,
			}: InSpace & {
				input: Parameters<typeof SupplierService.createSupplier>[2];
			},
			ctx: Context
		) => {
			const { id: userId } = await requireUser(ctx);
			const { ownerKey } = await assertSuppliers(ctx, spaceId, 'manager');
			return withHttpErrors(
				SupplierService.createSupplier(
					{ userId, spaceId },
					ownerKey,
					input
				)
			);
		},
		updateSupplier: async (
			_: unknown,
			{
				spaceId,
				id,
				input,
			}: InSpace & {
				id: string;
				input: Parameters<typeof SupplierService.updateSupplier>[4];
			},
			ctx: Context
		) => {
			const { id: userId } = await requireUser(ctx);
			const { ownerKey, visible } = await assertSupplier(
				ctx,
				spaceId,
				id,
				'manager'
			);
			return withHttpErrors(
				SupplierService.updateSupplier(
					{ userId, spaceId },
					ownerKey,
					id,
					visible,
					input
				)
			);
		},
		deleteSupplier: async (
			_: unknown,
			{
				spaceId,
				id,
				revision,
			}: InSpace & { id: string; revision: number },
			ctx: Context
		) => {
			const { id: userId } = await requireUser(ctx);
			const { ownerKey } = await assertSupplier(
				ctx,
				spaceId,
				id,
				'manager'
			);
			return withHttpErrors(
				SupplierService.deleteSupplier(
					{ userId, spaceId },
					ownerKey,
					id,
					revision
				)
			);
		},
		setSupplierProduct: async (
			_: unknown,
			{
				spaceId,
				input,
			}: InSpace & {
				input: Parameters<typeof SupplierService.setEntry>[3];
			},
			ctx: Context
		) => {
			const { by, ownerKey, visible } = await pairFor(ctx, {
				spaceId,
				...input,
			});
			return withHttpErrors(
				SupplierService.setEntry(by, ownerKey, visible, input)
			);
		},
		removeSupplierProduct: async (
			_: unknown,
			{ spaceId, ...pair }: Pair,
			ctx: Context
		) => {
			const { by, ownerKey } = await pairFor(ctx, { spaceId, ...pair });
			return withHttpErrors(
				SupplierService.removeEntry(by, ownerKey, pair)
			);
		},
		setPreferredSupplier: async (
			_: unknown,
			{ spaceId, ...pair }: Pair,
			ctx: Context
		) => {
			const { by, ownerKey, visible } = await pairFor(ctx, {
				spaceId,
				...pair,
			});
			return withHttpErrors(
				SupplierService.prefer(by, ownerKey, visible, pair)
			);
		},
	},
};
