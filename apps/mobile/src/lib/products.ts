import { useMutation, useQuery } from '@tanstack/react-query';
import { graphql } from '@wirestock/api-types';
import { useMemo } from 'react';
import { t } from '../i18n';
import { gql, gqlWithin } from './api';
import { productKey, settingKey } from './context';
import {
	copyDb,
	copyProduct,
	copySetting,
	useCopy,
	writeRows,
	type CopyProduct,
	type CustomField,
} from './copy';
import {
	definitionOf,
	productDocument,
	sameValue,
	settingDocument,
	valueOf,
	type Field,
	type ProductEdit,
	type ServerValues,
	type Value,
} from './productEdit';
import { enqueueEdit, flush, useQueue, withEdits } from './queue';

export const lookupCodeDocument = graphql(`
	query AppLookupCode($spaceId: ID!, $code: String!) {
		lookupCode(spaceId: $spaceId, code: $code) {
			existsInCatalog
			product {
				...CopyProduct
			}
			unit {
				id
				name
				factor
			}
			suggestion {
				name
				manufacturer
				gtin
				wcpdProductId
			}
			device {
				status
				lot {
					id
					code
				}
				product {
					...CopyProduct
				}
			}
		}
	}
`);

export const createProductDocument = graphql(`
	mutation AppCreateProduct($spaceId: ID!, $input: CreateProductInput!) {
		createProduct(spaceId: $spaceId, input: $input) {
			...CopyProduct
		}
	}
`);

/// The units offered when creating a product; the server takes any text up to
/// 32 characters, these are the common ones (default Stück). The shopping
/// units of the server (`KNOWN_UNITS` in ShoppingService.ts) are the same list.
export const UNITS = ['Stück', 'Packung', 'kg', 'g', 'l', 'ml', 'm'] as const;

/// Puts a product of an answer into the copy that was open when it was asked
/// for (`file`), not into one of another account.
function store(
	file: ReturnType<typeof copyDb>,
	spaceId: string,
	product: CopyProduct
) {
	if (copyDb() !== file) return;
	try {
		writeRows(spaceId, { products: [product] });
	} catch {
		// E.g. a full disk: the next sync brings it.
	}
}

/// How long a scan waits for the server before it counts as offline.
export const LOOKUP_MS = 15_000;

/// Asks the server for a code. The product goes into the copy: with a new pack
/// the product page has to know its unit at once.
export async function lookupCode(spaceId: string, code: string) {
	const file = copyDb();
	const answer = await gqlWithin(LOOKUP_MS, lookupCodeDocument, {
		spaceId,
		code,
	});
	const { product } = answer.lookupCode;
	if (product) store(file, spaceId, product);
	return answer;
}

/// A product from the copy; one it does not have (yet) from the server, which
/// then goes into the copy. With the edits that wait.
export function useProduct(spaceId: string, id: string) {
	const version = useCopy(spaceId)?.version;
	const queue = useQueue();
	const local = useMemo(
		() => (version === undefined ? null : copyProduct(spaceId, id)),
		[version, spaceId, id]
	);
	const query = useQuery({
		queryKey: productKey(spaceId, id),
		queryFn: async () => {
			const file = copyDb();
			const { product } = await gql(productDocument, { spaceId, id });
			store(file, spaceId, product);
			return product;
		},
		enabled: !local,
	});
	const data = local ?? query.data;
	return {
		data: data && withEdits(data, 'updateProduct', spaceId, id, queue),
		isPending: !local && query.isPending,
		isError: !local && query.isError,
	};
}

/// What the space keeps of a product, like `useProduct`; undefined while it is
/// not known.
export function useSetting(spaceId: string, id: string, enabled: boolean) {
	const version = useCopy(spaceId)?.version;
	const queue = useQueue();
	const local = useMemo(
		() => (version === undefined ? null : copySetting(spaceId, id)),
		[version, spaceId, id]
	);
	const query = useQuery({
		queryKey: settingKey(spaceId, id),
		queryFn: async () =>
			(await gql(settingDocument, { spaceId, id })).productSetting,
		enabled: enabled && !local,
	});
	const data = local ?? query.data;
	return {
		data: data && withEdits(data, 'setSetting', spaceId, id, queue),
		isError: !local && query.isError,
	};
}

/// Queues what `next` changes of the values that were `shown`: the product's
/// own fields and the space's in an edit each, as each has its revision.
/// Nothing for a part without a change.
export function saveProduct(
	spaceId: string,
	shown: {
		product: CopyProduct;
		setting?: ServerValues;
		/// For the custom ones in `next`.
		fields?: CustomField[];
	},
	next: Partial<Record<Field, Value>>
): void {
	const part = (row: ServerValues, fields: Field[]) =>
		fields
			.filter((f) => f in next)
			.map((field) => ({
				field,
				before: valueOf(row, field),
				// eslint-disable-next-line security/detect-object-injection -- a key of it
				mine: next[field] ?? null,
				custom: definitionOf(field, shown.fields),
			}))
			.filter((f) => !sameValue(f.field, f.before, f.mine));
	const { product, setting } = shown;
	const { id, name, baseUnit } = product;
	const queue = (
		mutation: 'updateProduct' | 'setSetting',
		revision: number,
		fields: ProductEdit['fields']
	) =>
		fields.length &&
		enqueueEdit({
			spaceId,
			mutation,
			label: `${t('product.edited')} · ${name}`,
			edit: { product: { id, name, baseUnit }, revision, fields },
		});
	queue(
		'updateProduct',
		product.revision,
		part(product, [
			'name',
			'category',
			'shelfLifeDays',
			'openedLifeDays',
			...(Object.keys(next) as Field[]).filter((f) =>
				f.startsWith('custom:')
			),
		])
	);
	if (setting)
		queue('setSetting', setting.revision, part(setting, ['minQuantity']));
	void flush();
}

/// Editing a product and its setting in the space needs the manager role for
/// both, and a writable space (the server's policies).
export const canEdit = (
	space: { readOnlyReason?: string | null; myRole: string } | null | undefined
) => !!space && !space.readOnlyReason && space.myRole === 'manager';

/// `onCreated` also runs when the form was closed meanwhile.
export const useCreateProduct = (
	spaceId: string,
	onCreated?: (product: CopyProduct) => void
) =>
	useMutation({
		onSuccess: onCreated,
		mutationFn: async (input: {
			name: string;
			baseUnit: string;
			code: string;
			tracking: 'none' | 'batch';
			wcpdProductId: string | null;
		}) => {
			const file = copyDb();
			const { createProduct } = await gql(createProductDocument, {
				spaceId,
				input: {
					name: input.name,
					baseUnit: input.baseUnit,
					codes: input.code ? [input.code] : [],
					wcpdProductId: input.wcpdProductId,
					// Nothing for a server before 0.4.
					...(input.tracking !== 'none' && {
						tracking: input.tracking,
					}),
				},
			});
			store(file, spaceId, createProduct);
			return createProduct;
		},
	});

/// Creating needs a writable space and at least the member role.
export const canCreate = (
	space: { readOnlyReason?: string | null; myRole: string } | null | undefined
) => !!space && !space.readOnlyReason && space.myRole !== 'viewer';
