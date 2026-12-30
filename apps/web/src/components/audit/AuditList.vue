<script setup lang="ts">
	import { computed, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useInfiniteQuery } from '@tanstack/vue-query';
	import { Download } from '@lucide/vue';
	import {
		Alert,
		Avatar,
		Button,
		Field,
		NativeSelect,
	} from '@wirecore/wirelayer-vue';
	import {
		DataTable,
		type DataTableColumn,
	} from '@wirecore/wirelayer-vue/data-table';
	import { auditLogQuery } from '../../lib/audit';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import { dateTimeText } from '../../lib/stock';
	import { vTableRoles } from '../../lib/tableRoles';
	import TabularNum from '../TabularNum.vue';

	const props = defineProps<{
		spaceId: string;
		/// The signed-in user, to label their own changes.
		meId?: string;
	}>();
	const { t, locale } = useI18n();

	const AREAS = ['catalog', 'locations', 'access', 'settings'] as const;
	const area = ref<(typeof AREAS)[number] | ''>('');
	const personId = ref('');
	/// Days back; empty: everything.
	const period = ref('30');
	const filter = computed(() => ({
		...(area.value && { area: area.value }),
		...(personId.value && { personId: personId.value }),
		...(period.value && {
			from: new Date(
				Date.now() - Number(period.value) * 86_400_000
			).toISOString(),
		}),
	}));

	const { data, error, hasNextPage, isFetchingNextPage, fetchNextPage } =
		useInfiniteQuery({
			queryKey: computed(() => [
				'audit',
				props.spaceId,
				filter.value,
				// The server writes the words.
				locale.value,
			]),
			queryFn: ({ pageParam }) =>
				gql(auditLogQuery, {
					spaceId: props.spaceId,
					filter: filter.value,
					cursor: pageParam,
				}),
			initialPageParam: null as string | null,
			getNextPageParam: (page) => page.auditLog.cursor,
			// The filters keep their people while other entries load.
			placeholderData: (previous) => previous,
		});
	const pages = computed(() =>
		(data.value?.pages ?? []).map((p) => p.auditLog)
	);
	const entries = computed(() => pages.value.flatMap((p) => p.entries));
	type Row = (typeof entries.value)[number];
	const rowId = (e: Row) => e.id;
	const who = (e: Row) =>
		e.personId && e.personId === props.meId ? t('history.you') : e.person;

	const csv = computed(
		() =>
			`/api/v1/spaces/${props.spaceId}/changes.csv?${new URLSearchParams({
				locale: locale.value,
				...filter.value,
			}).toString()}`
	);
	const since = computed(
		() =>
			pages.value[0] &&
			new Intl.DateTimeFormat(locale.value, {
				day: '2-digit',
				month: '2-digit',
				year: 'numeric',
			}).format(new Date(pages.value[0].since))
	);

	const areas = computed(() => [
		{ value: '', label: t('audit.anyArea') },
		...AREAS.map((value) => ({ value, label: t(`audit.areas.${value}`) })),
	]);
	const people = computed(() => [
		{ value: '', label: t('history.any') },
		...(pages.value[0]?.people ?? []).map((p) => ({
			value: p.id,
			label: p.id === props.meId ? t('history.you') : p.name,
		})),
	]);
	const periods = computed(() => [
		...['7', '30', '90', '365'].map((n) => ({
			value: n,
			label: t('audit.lastDays', { n }),
		})),
		{ value: '', label: t('audit.always') },
	]);

	const columns = computed<DataTableColumn<Row>[]>(() => [
		{
			id: 'person',
			header: t('history.person'),
			cellClass:
				'sm:w-[18%] sm:font-semibold max-sm:row-start-3 max-sm:wrap-anywhere',
		},
		{
			id: 'changed',
			header: t('audit.changed'),
			accessor: (e) => e.changed,
			cellClass:
				'sm:w-[24%] wrap-anywhere max-sm:row-start-1 max-sm:col-span-2 max-sm:font-semibold',
		},
		{
			id: 'what',
			header: t('audit.what'),
			cellClass:
				'sm:w-[42%] wrap-anywhere max-sm:row-start-2 max-sm:col-span-2',
		},
		{
			id: 'time',
			header: t('history.time'),
			cellClass:
				'sm:w-[16%] whitespace-nowrap max-sm:row-start-3 max-sm:self-center max-sm:text-end max-sm:text-muted',
		},
	]);
	// On phones a row is a card: changed, what, then person and time.
	const cards = {
		table: 'max-sm:block max-sm:min-w-0 max-sm:[&>tbody]:block',
		head: 'max-sm:sr-only',
		row: 'max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:py-2 max-sm:border-b max-sm:border-line max-sm:*:border-b-0',
		td: 'max-sm:block max-sm:py-1',
	};
</script>

<template>
	<div v-table-roles class="flex flex-col gap-5">
		<!-- In the header of the space, in place of its other actions. -->
		<Teleport defer to="#space-actions">
			<Button as-child variant="outline" class="max-sm:min-h-11"
				><a :href="csv" download data-testid="audit-csv"
					><Download class="size-4" aria-hidden="true" />{{
						t('audit.csv')
					}}</a
				></Button
			>
		</Teleport>
		<div class="flex flex-wrap gap-3">
			<Field :label="t('audit.area')" class="w-full sm:w-56">
				<NativeSelect
					v-model="area"
					data-testid="audit-area"
					:items="areas"
					:classes="{ select: 'max-sm:min-h-11' }"
				/>
			</Field>
			<Field :label="t('history.person')" class="w-full sm:w-52">
				<NativeSelect
					v-model="personId"
					data-testid="audit-person"
					:items="people"
					:classes="{ select: 'max-sm:min-h-11' }"
				/>
			</Field>
			<Field :label="t('audit.period')" class="w-full sm:w-52">
				<NativeSelect
					v-model="period"
					data-testid="audit-period"
					:items="periods"
					:classes="{ select: 'max-sm:min-h-11' }"
				/>
			</Field>
		</div>
		<Alert v-if="error" status="danger">{{ errorText(error) }}</Alert>
		<p v-else-if="data && !entries.length" class="text-muted">
			{{ t('audit.none') }}
		</p>
		<DataTable
			v-else-if="entries.length"
			:data="entries"
			:columns="columns"
			:caption="t('audit.tab')"
			:get-row-id="rowId"
			:classes="cards"
		>
			<template #cell-person="{ row }">
				<div class="flex items-center gap-2">
					<Avatar :name="row.person" size="sm" aria-hidden="true" />
					{{ who(row) }}
				</div>
			</template>
			<template #cell-what="{ row }">
				<div v-for="(line, i) in row.what" :key="i">{{ line }}</div>
			</template>
			<template #cell-time="{ row }">
				<TabularNum :text="dateTimeText(row.at, locale)" />
			</template>
		</DataTable>
		<Button
			v-if="hasNextPage"
			variant="outline"
			class="self-center max-sm:min-h-11"
			:loading="isFetchingNextPage"
			data-testid="audit-more"
			@click="fetchNextPage()"
			>{{ t('audit.more') }}</Button
		>
		<p v-if="since" class="text-sm text-muted" data-testid="audit-since">
			{{ t('audit.since', { date: since }) }}
		</p>
	</div>
</template>
