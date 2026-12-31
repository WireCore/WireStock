import { graphql } from '@wirestock/api-types';
import type { LocationQuery, LocationQueryRaw } from 'vue-router';
import type { DataSource } from '@wirecore/wirelayer-recipes';
import { i18n } from '../i18n';
import { gql } from './graphql';

export const KINDS = [
	'receive',
	'consume',
	'move',
	'adjust',
	'count',
	'open',
	'empty',
	'issue',
	'return',
	'identify',
	'container_move',
	'migration',
] as const;
export type Kind = (typeof KINDS)[number];

/// What a booking is called; one this version does not know yet has no name of
/// its own.
export const kindText = (kind: string) => {
	const key = `history.types.${kind}`;
	return i18n.global.t(i18n.global.te(key) ? key : 'history.types.other');
};

const TEXTS = {
	productId: 'product',
	locationId: 'location',
	userId: 'person',
	projectId: 'project',
	reference: 'reference',
	from: 'from',
	to: 'to',
} as const;
type Field = keyof typeof TEXTS;
export type HistoryFilter = Partial<Record<Field, string>> & { kinds?: Kind[] };

const isDay = (value: string) =>
	/^\d{4}-\d{2}-\d{2}$/.test(value) &&
	new Date(value).toJSON()?.slice(0, 10) === value;

/// The filters an address has. What it has wrongly is none.
export function filterOf(query: LocationQuery): HistoryFilter {
	const text = (name: string) => {
		// eslint-disable-next-line security/detect-object-injection -- our own names
		const value = query[name];
		return typeof value === 'string' ? value : '';
	};
	const kinds = KINDS.filter((k) => text('kind').split(',').includes(k));
	return {
		...Object.fromEntries(
			Object.entries(TEXTS).flatMap(([field, name]) => {
				const value = text(name);
				return value && (!['from', 'to'].includes(name) || isDay(value))
					? [[field, value]]
					: [];
			})
		),
		...(kinds.length && { kinds }),
	};
}

/// The address with these filters; whatever else it says stays.
export function withFilter(
	query: LocationQuery,
	filter: HistoryFilter
): LocationQueryRaw {
	return {
		...query,
		kind: filter.kinds?.length ? filter.kinds.join(',') : undefined,
		...Object.fromEntries(
			Object.entries(TEXTS).map(([field, name]) => [
				name,
				filter[field as Field] || undefined,
			])
		),
	};
}

export const historyCsv = (
	spaceId: string,
	{ kinds, ...rest }: HistoryFilter,
	locale: string
) =>
	`/api/v1/spaces/${spaceId}/export/movements.csv?${new URLSearchParams({
		locale,
		...rest,
		...(kinds && { kinds: kinds.join(',') }),
	}).toString()}`;

const movementProductsQuery = graphql(`
	query MovementProducts(
		$spaceId: ID!
		$search: String
		$ids: [ID!]
		$take: Int!
		$skip: Int!
	) {
		movementProducts(
			spaceId: $spaceId
			search: $search
			ids: $ids
			take: $take
			skip: $skip
		) {
			items {
				id
				name
			}
			hasMore
		}
	}
`);
const movementProjectsQuery = graphql(`
	query MovementProjects(
		$spaceId: ID!
		$search: String
		$ids: [ID!]
		$take: Int!
		$skip: Int!
	) {
		movementProjects(
			spaceId: $spaceId
			search: $search
			ids: $ids
			take: $take
			skip: $skip
		) {
			items {
				id
				name
			}
			hasMore
		}
	}
`);

type Option = { value: string; label: string };
type Asked = {
	search?: string | null;
	ids?: string[];
	take: number;
	skip: number;
};
type Page = { items: { id: string; name: string }[]; hasMore: boolean };

/// The choices of a filter, and the name of one that came with the address.
function choices(ask: (args: Asked) => Promise<Page>): DataSource<Option> {
	const options = ({ items }: Page) =>
		items.map((i) => ({ value: i.id, label: i.name }));
	return {
		getItems: async ({ search, page = 1, pageSize = 50 }) => {
			const found = await ask({
				search: search || null,
				take: pageSize,
				skip: (page - 1) * pageSize,
			});
			return { items: options(found), hasMore: found.hasMore };
		},
		getItemsByKeys: async (ids) => {
			const known = options(
				await ask({ ids, take: ids.length, skip: 0 })
			);
			return ids.map(
				(value) =>
					known.find((o) => o.value === value) ?? {
						value,
						label: i18n.global.t('history.unknown'),
					}
			);
		},
	};
}
export const productChoices = (spaceId: string) =>
	choices(
		async (args) =>
			(await gql(movementProductsQuery, { spaceId, ...args }))
				.movementProducts
	);
export const projectChoices = (spaceId: string) =>
	choices(
		async (args) =>
			(await gql(movementProjectsQuery, { spaceId, ...args }))
				.movementProjects
	);
