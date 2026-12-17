import * as ProductService from '../../services/ProductService.js';
import type {
	ProductInput,
	ProductWithCodes,
} from '../../services/ProductService.js';
import type { Context } from '../context.js';
import { requireUser, withHttpErrors } from '../errors.js';
import {
	assertCatalogRole,
	assertProductRole,
	visibleProductFilter,
} from '../policies/product.policy.js';

type InSpace = { spaceId: string; id: string };

export const productResolvers = {
	Product: {
		codes: (p: ProductWithCodes) => p.codes.map((c) => c.code),
		imageUrl: () => null,
	},
	Query: {
		products: async (
			_: unknown,
			args: {
				spaceId: string;
				search?: string | null;
				take: number;
				skip: number;
			},
			ctx: Context
		) => {
			await requireUser(ctx);
			const ownerKey = await assertCatalogRole(
				ctx,
				args.spaceId,
				'viewer'
			);
			return withHttpErrors(
				ProductService.listProducts(
					await visibleProductFilter(ctx, ownerKey),
					args
				)
			);
		},
		product: async (_: unknown, { spaceId, id }: InSpace, ctx: Context) => {
			await requireUser(ctx);
			return assertProductRole(ctx, spaceId, id, 'viewer');
		},
		productByCode: async (
			_: unknown,
			{ spaceId, code }: { spaceId: string; code: string },
			ctx: Context
		) => {
			await requireUser(ctx);
			const ownerKey = await assertCatalogRole(ctx, spaceId, 'viewer');
			const clean = code.replace(/\s+/g, '');
			if (!clean) return null;
			return ProductService.findProduct({
				...(await visibleProductFilter(ctx, ownerKey)),
				codes: { some: { code: clean } },
			});
		},
	},
	Mutation: {
		createProduct: async (
			_: unknown,
			{
				spaceId,
				input,
			}: {
				spaceId: string;
				input: ProductInput & { name: string; codes?: string[] | null };
			},
			ctx: Context
		) => {
			await requireUser(ctx);
			const ownerKey = await assertCatalogRole(ctx, spaceId, 'member');
			return withHttpErrors(
				ProductService.createProduct(ownerKey, input)
			);
		},
		updateProduct: async (
			_: unknown,
			{
				spaceId,
				id,
				input,
			}: InSpace & { input: ProductInput & { revision: number } },
			ctx: Context
		) => {
			await requireUser(ctx);
			const product = await assertProductRole(
				ctx,
				spaceId,
				id,
				'manager'
			);
			return withHttpErrors(ProductService.updateProduct(product, input));
		},
		deleteProduct: async (
			_: unknown,
			{ spaceId, id, revision }: InSpace & { revision: number },
			ctx: Context
		) => {
			await requireUser(ctx);
			const product = await assertProductRole(
				ctx,
				spaceId,
				id,
				'manager'
			);
			return withHttpErrors(
				ProductService.deleteProduct(product, revision)
			);
		},
		addProductCode: async (
			_: unknown,
			{ spaceId, id, code }: InSpace & { code: string },
			ctx: Context
		) => {
			await requireUser(ctx);
			const product = await assertProductRole(
				ctx,
				spaceId,
				id,
				'manager'
			);
			return withHttpErrors(ProductService.addCode(product, code));
		},
		removeProductCode: async (
			_: unknown,
			{ spaceId, id, code }: InSpace & { code: string },
			ctx: Context
		) => {
			await requireUser(ctx);
			const product = await assertProductRole(
				ctx,
				spaceId,
				id,
				'manager'
			);
			return withHttpErrors(ProductService.removeCode(product, code));
		},
	},
};
