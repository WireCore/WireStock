import { imageUrl } from '../../services/FileService.js';
import { withinLimit } from '../../services/LimitService.js';
import * as ProductService from '../../services/ProductService.js';
import { ownerOfSpace } from '../../services/ProductService.js';
import type {
	ProductInput,
	ProductWithCodes,
} from '../../services/ProductService.js';
import type { Context } from '../context.js';
import { requireUser, withHttpErrors } from '../errors.js';
import { assertFileAttachable } from '../policies/file.policy.js';
import {
	assertCatalogRole,
	assertProductRole,
	visibleProductFilter,
} from '../policies/product.policy.js';

type InSpace = { spaceId: string; id: string };

export const productResolvers = {
	Product: {
		codes: (p: ProductWithCodes) => p.codes.map((c) => c.code),
		imageUrl: (p: ProductWithCodes) => imageUrl(p.imageFileId),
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
			return ProductService.findProduct(
				await visibleProductFilter(ctx, ownerKey),
				{ codes: { some: { code: clean } } }
			);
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
			const user = await requireUser(ctx);
			const ownerKey = await assertCatalogRole(ctx, spaceId, 'member');
			const product = await withHttpErrors(
				withinLimit(ownerKey, { key: 'products' }, (db) =>
					ProductService.createProduct(ownerKey, input, db)
				)
			);
			const code = product.codes[0]?.code;
			if (!code) return product;
			await ProductService.completeFromWcpd(ownerKey, user.id, code);
			// The revision may have changed.
			return (
				(await ProductService.findProduct({ id: product.id })) ??
				product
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
		setProductImage: async (
			_: unknown,
			{ spaceId, id, fileId }: InSpace & { fileId: string },
			ctx: Context
		) => {
			await requireUser(ctx);
			const product = await assertProductRole(
				ctx,
				spaceId,
				id,
				'manager'
			);
			await assertFileAttachable(
				ctx,
				await ownerOfSpace(spaceId),
				fileId
			);
			// shortcut: the replaced object stays in S3, delete it with a cleanup job.
			return ProductService.setImage(product, fileId);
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
