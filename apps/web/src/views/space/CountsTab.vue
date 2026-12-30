<script setup lang="ts">
	import { computed, inject } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { RouterLink } from 'vue-router';
	import { useQuery } from '@tanstack/vue-query';
	import { ClipboardCheck } from '@lucide/vue';
	import {
		Alert,
		Avatar,
		Badge,
		EmptyState,
		Progress,
	} from '@wirecore/wirelayer-vue';
	import {
		DataTable,
		type DataTableColumn,
	} from '@wirecore/wirelayer-vue/data-table';
	import TabularNum from '../../components/TabularNum.vue';
	import {
		cards,
		countSessionsQuery,
		statusBadge,
		whenText,
	} from '../../lib/counts';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import { vTableRoles } from '../../lib/tableRoles';
	import { spaceKey } from './context';

	const { t } = useI18n();
	const space = inject(spaceKey)!;
	const { data, error } = useQuery({
		queryKey: ['counts', space.id],
		queryFn: () => gql(countSessionsQuery, { spaceId: space.id }),
	});
	// Nobody needs the cancelled ones.
	const counts = computed(() =>
		(data.value?.countSessions ?? []).filter(
			(c) => c.status !== 'cancelled'
		)
	);
	type Row = (typeof counts.value)[number];
	const rowId = (c: Row) => c.id;

	const columns = computed<DataTableColumn<Row>[]>(() => [
		{
			id: 'name',
			header: t('locations.places'),
			cellClass: 'max-sm:row-start-1 max-sm:wrap-anywhere',
		},
		{
			id: 'progress',
			header: t('counts.progress'),
			cellClass: 'max-sm:row-start-2 max-sm:col-span-2',
		},
		{
			id: 'people',
			header: t('counts.people'),
			cellClass: 'max-sm:row-start-3',
		},
		{
			id: 'started',
			header: t('counts.started'),
			cellClass:
				'max-sm:row-start-3 max-sm:justify-self-end max-sm:text-muted',
		},
		{
			id: 'status',
			header: t('counts.status'),
			cellClass: 'max-sm:row-start-1 max-sm:justify-self-end',
		},
	]);
	const progress = (c: Row) =>
		t('counts.of', { n: c.countedLines, all: c.totalLines });
</script>

<template>
	<Alert v-if="error" status="danger">{{ errorText(error) }}</Alert>
	<EmptyState
		v-else-if="data && !counts.length"
		variant="dashed"
		:icon="ClipboardCheck"
		:heading-level="2"
		:title="t('counts.empty')"
		:description="t('counts.emptyText')"
	/>
	<div v-else-if="counts.length" v-table-roles data-testid="counts">
		<DataTable
			:data="counts"
			:columns="columns"
			:caption="t('counts.tab')"
			:get-row-id="rowId"
			:classes="cards"
		>
			<template #cell-name="{ row }">
				<RouterLink
					:to="{
						name: 'space-count',
						params: { id: space.id, countId: row.id },
					}"
					class="font-semibold hover:underline max-sm:inline-flex max-sm:min-h-11 max-sm:items-center"
					>{{ row.name }}</RouterLink
				>
			</template>
			<template #cell-progress="{ row }">
				<div class="flex flex-col gap-1.5 sm:min-w-44">
					<TabularNum class="text-muted" :text="progress(row)" />
					<Progress
						size="xs"
						hide-label
						:show-value="false"
						:label="t('counts.progress')"
						:value="
							row.totalLines
								? (row.countedLines / row.totalLines) * 100
								: 0
						"
					/>
				</div>
			</template>
			<template #cell-people="{ row }">
				<div
					v-if="row.countedBy.length"
					class="flex items-center gap-2"
				>
					<Avatar
						:name="row.countedBy[0]!.name"
						size="sm"
						aria-hidden="true"
					/>
					<span class="wrap-anywhere">{{
						row.countedBy.map((p) => p.name).join(', ')
					}}</span>
				</div>
				<span v-else class="text-muted">{{ t('counts.nobody') }}</span>
			</template>
			<template #cell-started="{ row }">
				<TabularNum :text="whenText(row.startedAt)" />
			</template>
			<template #cell-status="{ row }">
				<Badge :variant="statusBadge[row.status]">{{
					t(`counts.statuses.${row.status}`)
				}}</Badge>
			</template>
		</DataTable>
	</div>
</template>
