<script setup lang="ts">
	import { computed, inject, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { RouterLink } from 'vue-router';
	import { keepPreviousData, useInfiniteQuery } from '@tanstack/vue-query';
	import { FolderKanban, Search } from '@lucide/vue';
	import {
		Alert,
		Badge,
		Button,
		EmptyState,
		Input,
		SegmentedControl,
		SegmentedControlItem,
	} from '@wirecore/wirelayer-vue';
	import {
		DataTable,
		type DataTableColumn,
	} from '@wirecore/wirelayer-vue/data-table';
	import TabularNum from '../../components/TabularNum.vue';
	import { cards } from '../../lib/counts';
	import { useDebounced } from '../../lib/debounced';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import { moneyText } from '../../lib/orders';
	import {
		projectBadge,
		projectRoute,
		projectsQuery,
		type ListedProject,
		type ProjectRow,
	} from '../../lib/projects';
	import { localDayText } from '../../lib/stock';
	import { vTableRoles } from '../../lib/tableRoles';
	import { spaceKey } from './context';

	const { t, locale } = useI18n();
	const space = inject(spaceKey)!;

	const search = ref('');
	const term = useDebounced(search);
	/// A planned one waits for its first withdrawal: it belongs to the running.
	const STATUS = {
		running: ['planned', 'running'],
		all: null,
		closed: ['closed'],
	} satisfies Record<string, ProjectRow['status'][] | null>;
	const filter = ref<keyof typeof STATUS>('running');
	const TAKE = 50;
	const { data, error, hasNextPage, isFetchingNextPage, fetchNextPage } =
		useInfiniteQuery({
			// Under the bookings, so one refreshes it.
			queryKey: computed(() => [
				'movements',
				space.id,
				'projects',
				term.value,
				filter.value,
			]),
			queryFn: ({ pageParam }) =>
				gql(projectsQuery, {
					spaceId: space.id,
					search: term.value || null,
					status: STATUS[filter.value],
					take: TAKE,
					skip: pageParam,
				}),
			initialPageParam: 0,
			getNextPageParam: (page, _, skip) =>
				page.projects.hasMore ? skip + TAKE : null,
			placeholderData: keepPreviousData,
		});
	const projects = computed(() =>
		(data.value?.pages ?? []).flatMap((p) => p.projects.projects)
	);

	const values = computed(
		() => space.prices.value && space.modules.value.includes('valuation')
	);
	const rowId = (p: ListedProject) => p.id;
	const columns = computed<DataTableColumn<ListedProject>[]>(() => [
		{
			id: 'name',
			header: t('projects.one'),
			cellClass: 'max-sm:row-start-1 wrap-anywhere',
		},
		{
			id: 'customer',
			header: t('projects.customer'),
			accessor: (p) => p.customer ?? '–',
			cellClass: (p) =>
				p.customer
					? 'max-sm:row-start-2 max-sm:col-span-2 wrap-anywhere'
					: 'max-sm:hidden!',
		},
		{
			id: 'last',
			header: t('projects.last'),
			cellClass: (p) =>
				p.lastWithdrawalAt
					? 'max-sm:row-start-3 max-sm:col-span-2 max-sm:text-muted'
					: 'max-sm:hidden!',
		},
		...(values.value
			? [
					{
						id: 'material',
						header: t('projects.material'),
						align: 'end' as const,
						cellClass:
							'max-sm:row-start-4 max-sm:col-span-2 max-sm:text-start sm:whitespace-nowrap',
					},
				]
			: []),
		{
			id: 'status',
			header: t('projects.status'),
			cellClass:
				'max-sm:row-start-1 max-sm:col-start-2 max-sm:self-center',
		},
	]);
</script>

<template>
	<div class="flex min-w-0 flex-col gap-5">
		<h2 class="sr-only">{{ t('projects.tab') }}</h2>
		<EmptyState
			v-if="data && !term && filter === 'all' && !projects.length"
			variant="dashed"
			:icon="FolderKanban"
			:heading-level="3"
			:title="t('projects.empty')"
			:description="t('projects.emptyText')"
		/>
		<section
			v-else
			v-table-roles
			:aria-label="t('projects.tab')"
			class="ws-touch flex min-w-0 flex-col gap-4"
		>
			<div class="flex flex-wrap items-center gap-3">
				<SegmentedControl
					v-model="filter"
					required
					:label="t('projects.filter')"
				>
					<SegmentedControlItem
						v-for="(_, value) in STATUS"
						:key="value"
						:value="value"
						:label="t(`projects.filters.${value}`)"
						class="max-sm:min-h-11"
						:data-testid="`projects-${value}`"
					/>
				</SegmentedControl>
				<Input
					v-model="search"
					type="search"
					class="min-w-40 flex-[1_1_15rem]"
					:leading-icon="Search"
					:placeholder="t('projects.search')"
					:aria-label="t('projects.search')"
					data-testid="project-search"
				/>
			</div>
			<Alert v-if="error" status="danger">{{ errorText(error) }}</Alert>
			<p
				v-else-if="data && !projects.length"
				class="text-muted"
				data-testid="projects-none"
			>
				{{
					t(
						!term && filter === 'running'
							? 'projects.none'
							: 'stock.noMatch'
					)
				}}
			</p>
			<DataTable
				v-if="projects.length"
				:data="projects"
				:columns="columns"
				:caption="t('projects.tab')"
				:get-row-id="rowId"
				:classes="cards"
			>
				<template #cell-name="{ row }">
					<RouterLink
						:to="projectRoute(space.id, row.id)"
						class="font-semibold underline max-sm:inline-flex max-sm:min-h-11 max-sm:items-center"
						data-testid="project-link"
						>{{ row.name }}</RouterLink
					>
					<span
						v-if="row.number"
						class="block text-[13px] text-muted"
						>{{ row.number }}</span
					>
				</template>
				<template #cell-last="{ row }">
					<span class="text-muted sm:hidden" aria-hidden="true"
						>{{ t('projects.last') }}{{ ' ' }}</span
					><TabularNum
						:text="
							row.lastWithdrawalAt
								? localDayText(row.lastWithdrawalAt, locale)
								: '–'
						"
					/>
				</template>
				<template #cell-material="{ row }">
					<span class="text-muted sm:hidden" aria-hidden="true"
						>{{ t('projects.material') }}{{ ' ' }}</span
					><TabularNum
						:text="
							row.materialValue?.value == null
								? '–'
								: moneyText(row.materialValue.value)
						"
					/><span
						v-if="row.materialValue?.incomplete"
						class="block text-[13px] text-muted"
						>{{
							t(
								row.materialValue.value == null
									? 'valuation.without'
									: 'valuation.incomplete'
							)
						}}</span
					>
				</template>
				<template #cell-status="{ row }">
					<Badge :variant="projectBadge[row.status]">{{
						t(`projects.statuses.${row.status}`)
					}}</Badge>
				</template>
			</DataTable>
			<Button
				v-if="hasNextPage"
				variant="outline"
				class="self-center"
				:loading="isFetchingNextPage"
				data-testid="projects-more"
				@click="fetchNextPage()"
				>{{ t('projects.more') }}</Button
			>
		</section>
	</div>
</template>
