import { lastChanges } from '../../services/AuditService.js';
import { imageUrl } from '../../services/FileService.js';
import {
	type FieldFilter,
	toldValues,
	valuesOf,
} from '../../services/customFieldValues.js';
import { withinLimit } from '../../services/LimitService.js';
import * as MergeService from '../../services/MergeService.js';
import * as MinStockService from '../../services/MinStockService.js';
import * as ProductService from '../../services/ProductService.js';
import { ownerOfSpace } from '../../services/ProductService.js';
import type {
	ProductInput,
	ProductWithCodes,
} from '../../services/ProductService.js';
import { assertRateLimit } from '../../lib/rateLimits.js';
import { fileLocale } from '../../routes/export.route.js';
import type { Context } from '../context.js';
import { requireUser, withHttpErrors } from '../errors.js';
import { auditView } from '../policies/audit.policy.js';
import { assertFileAttachable } from '../policies/file.policy.js';
import {
	assertCatalogRole,
	assertProductRole,
	assertTrackingModule,
	visibleProductFilter,
} from '../policies/product.policy.js';
import { canReadSpace } from '../policies/space.policy.js';

type InSpace = { spaceId: string; id: string };
type Tracking = 'none' | 'batch' | 'serial';

/// The product for a unit change; its units are read again afterwards.
async function managed(ctx: Context, spaceId: string, productId: string) {
	const { id: userId } = await requireUser(ctx);
	const product = await assertProductRole(ctx, spaceId, productId, 'manager');
	ctx.loaders.unitsByProduct.clear(product.id);
	return { product, by: { userId, spaceId } };
}

const mergedBy = (ctx: Context, user: { id: string }, spaceId: string) => ({
	userId: user.id,
	spaceId,
	locale: fileLocale(user),
	mayRead: (spaceId: string) => canReadSpace(ctx, spaceId),
});

type OfProduct = { spaceId: string; productId: string };
type MergeArgs = { spaceId: string; keepId: string; dropId: string };

export const productResolvers = {
	Product: {
		codes: (p: ProductWithCodes) => p.codes.map((c) => c.code),
		imageUrl: (p: ProductWithCodes) => imageUrl(p.imageFileId),
		units: (p: ProductWithCodes, _: unknown, ctx: Context) =>
			ctx.loaders.unitsByProduct.load(p.id),
		customFields: async (p: ProductWithCodes, _: unknown, ctx: Context) =>
			ProductService.customFieldsOf(
				await ctx.loaders.customFields.load(ProductService.keyOf(p)),
				p
			),
	},
	ProductUnit: {
		codes: (u: { codes: { code: string }[] }) => u.codes.map((c) => c.code),
	},
	Query: {
		products: async (
			_: unknown,
			args: {
				spaceId: string;
				search?: string | null;
				customField?: FieldFilter | null;
				take: number;
				skip: number;
			},
			ctx: Context
		) => {
			await requireUser(ctx);
			const { customField } = args;
			const ownerKey = await assertCatalogRole(
				ctx,
				args.spaceId,
				'viewer'
			);
			return withHttpErrors(
				ProductService.listProducts(
					await visibleProductFilter(ctx, ownerKey),
					{
						...args,
						...(customField && {
							ids: await withHttpErrors(
								ProductService.idsByField(ownerKey, customField)
							),
						}),
					}
				)
			);
		},
		product: async (_: unknown, { spaceId, id }: InSpace, ctx: Context) => {
			await requireUser(ctx);
			return assertProductRole(ctx, spaceId, id, 'viewer');
		},
		productSetting: async (
			_: unknown,
			{ spaceId, productId }: OfProduct,
			ctx: Context
		) => {
			await requireUser(ctx);
			await assertProductRole(ctx, spaceId, productId, 'viewer');
			return MinStockService.getSetting({ spaceId, productId });
		},
		productChanges: async (
			_: unknown,
			{ spaceId, productId }: OfProduct,
			ctx: Context
		) => {
			await requireUser(ctx);
			// The names follow the rules of the change log.
			const view = await auditView(ctx, spaceId);
			const ownerKey = await ownerOfSpace(spaceId);
			const product = await ProductService.findProduct(
				await visibleProductFilter(ctx, ownerKey),
				ProductService.idOrMerged(productId)
			);
			if (!product) return { product, fields: [] };
			const { minQuantity } = await MinStockService.getSetting({
				spaceId,
				productId: product.id,
			});
			return {
				product,
				fields: await lastChanges(view, product.id, {
					name: product.name,
					category: product.category,
					shelfLifeDays: product.shelfLifeDays,
					openedLifeDays: product.openedLifeDays,
					...toldValues(
						await ctx.loaders.customFields.load(ownerKey),
						valuesOf(product)
					),
					// As `setSetting` records it.
					minQuantity: minQuantity && {
						amount: minQuantity.toString(),
						unit: product.baseUnit,
					},
				}),
			};
		},
		mergePreview: async (
			_: unknown,
			{ spaceId, keepId, dropId }: MergeArgs,
			ctx: Context
		) => {
			const user = await requireUser(ctx);
			const ownerKey = await assertCatalogRole(ctx, spaceId, 'manager');
			return withHttpErrors(
				MergeService.mergePreview(
					mergedBy(ctx, user, spaceId),
					ownerKey,
					keepId,
					dropId
				)
			);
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
		setProductSetting: async (
			_: unknown,
			{
				spaceId,
				productId,
				input,
			}: OfProduct & { input: MinStockService.SettingInput },
			ctx: Context
		) => {
			const user = await requireUser(ctx);
			await assertProductRole(ctx, spaceId, productId, 'manager');
			return withHttpErrors(
				MinStockService.setSetting(
					user.id,
					{ spaceId, productId },
					input
				)
			);
		},
		createProduct: async (
			_: unknown,
			{
				spaceId,
				input,
			}: {
				spaceId: string;
				input: ProductInput & {
					name: string;
					codes?: string[] | null;
					tracking?: Tracking | null;
				};
			},
			ctx: Context
		) => {
			const user = await requireUser(ctx);
			const ownerKey = await assertCatalogRole(ctx, spaceId, 'member');
			if (input.tracking && input.tracking !== 'none')
				await assertTrackingModule(ctx, ownerKey, input.tracking);
			const product = await withHttpErrors(
				withinLimit(ownerKey, { key: 'products' }, (tx) =>
					ProductService.addProduct(
						{ userId: user.id, spaceId },
						ownerKey,
						input,
						tx
					)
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
			}: InSpace & {
				input: ProductInput & {
					revision: number;
					tracking?: Tracking | null;
				};
			},
			ctx: Context
		) => {
			const user = await requireUser(ctx);
			const product = await assertProductRole(
				ctx,
				spaceId,
				id,
				'manager'
			);
			const { tracking } = input;
			// Staying as it is works without the module.
			if (
				tracking &&
				tracking !== 'none' &&
				tracking !== product.tracking
			)
				await assertTrackingModule(
					ctx,
					await ownerOfSpace(spaceId),
					tracking
				);
			return withHttpErrors(
				ProductService.updateProduct(
					{ userId: user.id, spaceId },
					product,
					input
				)
			);
		},
		updateProducts: async (
			_: unknown,
			{
				spaceId,
				ids,
				input,
			}: {
				spaceId: string;
				ids: string[];
				input: Parameters<typeof ProductService.updateProducts>[3];
			},
			ctx: Context
		) => {
			const user = await requireUser(ctx);
			const ownerKey = await assertCatalogRole(ctx, spaceId, 'manager');
			return withHttpErrors(
				ProductService.updateProducts(
					{ userId: user.id, spaceId },
					ownerKey,
					ids,
					input
				)
			);
		},
		mergeProducts: async (
			_: unknown,
			{ spaceId, keepId, dropId }: MergeArgs,
			ctx: Context
		) => {
			const user = await requireUser(ctx);
			const ownerKey = await assertCatalogRole(ctx, spaceId, 'manager');
			ctx.loaders.unitsByProduct.clear(keepId);
			return withHttpErrors(
				MergeService.mergeProducts(
					mergedBy(ctx, user, spaceId),
					ownerKey,
					keepId,
					dropId
				)
			);
		},
		linkProductToWcpd: async (
			_: unknown,
			{
				spaceId,
				id,
				input,
			}: InSpace & {
				input: Parameters<typeof ProductService.linkToWcpd>[2];
			},
			ctx: Context
		) => {
			const user = await requireUser(ctx);
			const product = await assertProductRole(
				ctx,
				spaceId,
				id,
				'manager'
			);
			await withHttpErrors(
				assertRateLimit(ctx.request, 'lookup', user.id)
			);
			return withHttpErrors(
				ProductService.linkToWcpd(
					{ userId: user.id, spaceId },
					product,
					input
				)
			);
		},
		deleteProduct: async (
			_: unknown,
			{ spaceId, id, revision }: InSpace & { revision: number },
			ctx: Context
		) => {
			const user = await requireUser(ctx);
			const product = await assertProductRole(
				ctx,
				spaceId,
				id,
				'manager'
			);
			return withHttpErrors(
				ProductService.deleteProduct(
					{ userId: user.id, spaceId },
					product,
					revision
				)
			);
		},
		setProductImage: async (
			_: unknown,
			{ spaceId, id, fileId }: InSpace & { fileId: string },
			ctx: Context
		) => {
			const user = await requireUser(ctx);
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
			return ProductService.setImage(
				{ userId: user.id, spaceId },
				product,
				fileId
			);
		},
		addProductCode: async (
			_: unknown,
			{
				spaceId,
				id,
				code,
				unitId,
			}: InSpace & { code: string; unitId?: string | null },
			ctx: Context
		) => {
			const user = await requireUser(ctx);
			const product = await assertProductRole(
				ctx,
				spaceId,
				id,
				'manager'
			);
			ctx.loaders.unitsByProduct.clear(product.id);
			return withHttpErrors(
				ProductService.addCode(
					{ userId: user.id, spaceId },
					product,
					code,
					unitId
				)
			);
		},
		removeProductCode: async (
			_: unknown,
			{ spaceId, id, code }: InSpace & { code: string },
			ctx: Context
		) => {
			const user = await requireUser(ctx);
			const product = await assertProductRole(
				ctx,
				spaceId,
				id,
				'manager'
			);
			ctx.loaders.unitsByProduct.clear(product.id);
			return withHttpErrors(
				ProductService.removeCode(
					{ userId: user.id, spaceId },
					product,
					code
				)
			);
		},
		addProductUnit: async (
			_: unknown,
			{
				spaceId,
				productId,
				input,
			}: OfProduct & {
				input: Parameters<typeof ProductService.addUnit>[2];
			},
			ctx: Context
		) => {
			const { product, by } = await managed(ctx, spaceId, productId);
			return withHttpErrors(ProductService.addUnit(by, product, input));
		},
		updateProductUnit: async (
			_: unknown,
			{
				spaceId,
				productId,
				unitId,
				input,
			}: OfProduct & {
				unitId: string;
				input: Parameters<typeof ProductService.updateUnit>[3];
			},
			ctx: Context
		) => {
			const { product, by } = await managed(ctx, spaceId, productId);
			return withHttpErrors(
				ProductService.updateUnit(by, product, unitId, input)
			);
		},
		removeProductUnit: async (
			_: unknown,
			{ spaceId, productId, unitId }: OfProduct & { unitId: string },
			ctx: Context
		) => {
			const { product, by } = await managed(ctx, spaceId, productId);
			return withHttpErrors(
				ProductService.removeUnit(by, product, unitId)
			);
		},
	},
};
