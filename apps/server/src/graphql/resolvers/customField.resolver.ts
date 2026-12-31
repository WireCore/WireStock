import * as CustomFieldService from '../../services/CustomFieldService.js';
import { choicesOf } from '../../services/customFieldValues.js';
import { categoriesOf } from '../../services/ProductService.js';
import type { Context } from '../context.js';
import { requireUser, withHttpErrors } from '../errors.js';
import {
	assertCatalogRole,
	visibleProductFilter,
} from '../policies/product.policy.js';

type InSpace = { spaceId: string };

/// Whoever edits the products of the catalog manages its fields.
async function managed(ctx: Context, spaceId: string) {
	const { id: userId } = await requireUser(ctx);
	return {
		by: { userId, spaceId },
		ownerKey: await assertCatalogRole(ctx, spaceId, 'manager'),
	};
}

export const customFieldResolvers = {
	CustomFieldDefinition: {
		choices: (f: { choices: unknown }) =>
			choicesOf(f).map((c) => ({ ...c, removed: !!c.removed })),
	},
	Query: {
		customFields: async (
			_: unknown,
			{ spaceId }: InSpace,
			ctx: Context
		) => {
			await requireUser(ctx);
			return CustomFieldService.listFields(
				await assertCatalogRole(ctx, spaceId, 'viewer')
			);
		},
		customFieldUsage: async (
			_: unknown,
			{ spaceId, id }: InSpace & { id: string },
			ctx: Context
		) => {
			await requireUser(ctx);
			const ownerKey = await assertCatalogRole(
				ctx,
				spaceId,
				'manager',
				true
			);
			return withHttpErrors(CustomFieldService.fieldUsage(ownerKey, id));
		},
		productCategories: async (
			_: unknown,
			{ spaceId }: InSpace,
			ctx: Context
		) => {
			await requireUser(ctx);
			const ownerKey = await assertCatalogRole(ctx, spaceId, 'viewer');
			return categoriesOf(await visibleProductFilter(ctx, ownerKey));
		},
	},
	Mutation: {
		createCustomField: async (
			_: unknown,
			{
				spaceId,
				input,
			}: InSpace & {
				input: Parameters<typeof CustomFieldService.createField>[2];
			},
			ctx: Context
		) => {
			const { by, ownerKey } = await managed(ctx, spaceId);
			return withHttpErrors(
				CustomFieldService.createField(by, ownerKey, input)
			);
		},
		updateCustomField: async (
			_: unknown,
			{
				spaceId,
				id,
				input,
			}: InSpace & {
				id: string;
				input: Parameters<typeof CustomFieldService.updateField>[3];
			},
			ctx: Context
		) => {
			const { by, ownerKey } = await managed(ctx, spaceId);
			return withHttpErrors(
				CustomFieldService.updateField(by, ownerKey, id, input)
			);
		},
		deleteCustomField: async (
			_: unknown,
			{
				spaceId,
				id,
				revision,
			}: InSpace & { id: string; revision: number },
			ctx: Context
		) => {
			const { by, ownerKey } = await managed(ctx, spaceId);
			return withHttpErrors(
				CustomFieldService.deleteField(by, ownerKey, id, revision)
			);
		},
		moveCustomField: async (
			_: unknown,
			{ spaceId, id, down }: InSpace & { id: string; down: boolean },
			ctx: Context
		) => {
			const { ownerKey } = await managed(ctx, spaceId);
			return withHttpErrors(
				CustomFieldService.moveField(ownerKey, id, down)
			);
		},
	},
};
