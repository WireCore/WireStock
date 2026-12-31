<script setup lang="ts">
	import { computed, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { RouterLink } from 'vue-router';
	import { Download } from '@lucide/vue';
	import { formatQuantity } from '@wirestock/client';
	import { Alert, Badge, Button, Pagination } from '@wirecore/wirelayer-vue';
	import {
		DataTable,
		type DataTableColumn,
	} from '@wirecore/wirelayer-vue/data-table';
	import TabularNum from '../TabularNum.vue';
	import type { ImportDraft } from '../../lib/importDraft';
	import { PAGE, problemText, type ImportResult } from '../../lib/imports';
	import { vTableRoles } from '../../lib/tableRoles';

	const props = defineProps<{
		spaceId: string;
		draft: ImportDraft;
		/// One per line of the draft, in its order.
		results: ImportResult[];
		/// The names of custom fields by `custom:<id>`.
		names: ReadonlyMap<string, string>;
	}>();
	const emit = defineEmits<{ again: []; errors: [] }>();
	const { t, locale } = useI18n();

	const page = ref(1);
	type Row = ImportResult & { sent: ImportDraft['rows'][number] };
	// What failed comes first.
	const rows = computed<Row[]>(() => {
		const all = props.results
			.map((r, i) => ({ ...r, sent: props.draft.rows.at(i)! }))
			.sort((a, b) => a.line - b.line);
		return [
			...all.filter((r) => r.outcome === 'failed'),
			...all.filter((r) => r.outcome !== 'failed'),
		];
	});
	const n = (outcome: string) =>
		props.results.filter((r) => r.outcome === outcome).length;
	const counts = computed(() => ({
		created: n('created'),
		added: n('added'),
		set: n('set'),
		skipped: n('skipped') + props.draft.skipped,
		failed: n('failed'),
	}));

	const columns = computed<DataTableColumn<Row>[]>(() => [
		{
			id: 'line',
			header: t('import.line'),
			cellClass: 'text-muted max-sm:hidden!',
		},
		{
			id: 'item',
			header: t('import.item'),
			cellClass: 'max-sm:col-span-2 wrap-anywhere',
		},
		{
			id: 'outcome',
			header: t('import.outcome'),
			cellClass: (r) => (r.reason ? 'max-sm:col-span-2' : ''),
		},
		{
			id: 'booked',
			header: t('import.booked'),
			align: 'end',
			cellClass: (r) => (r.booked ? '' : 'max-sm:hidden!'),
		},
	]);
	const cards = {
		table: 'max-sm:block max-sm:[&>tbody]:block',
		head: 'max-sm:sr-only',
		row: 'max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:py-2 max-sm:border-b max-sm:border-line max-sm:*:border-b-0',
		td: 'max-sm:block max-sm:py-1',
	};
	const rowId = (r: Row) => String(r.line);
	/// With its sign: for a line that was set this is the difference.
	const booked = (r: Row) => {
		const { seen, row } = r.sent;
		const text = formatQuantity(
			Number(r.booked),
			seen.baseUnit ?? row.unit ?? '',
			locale.value
		).trim();
		return Number(r.booked) > 0 ? `+${text}` : text;
	};
</script>

<template>
	<section v-table-roles class="flex min-w-0 flex-col gap-6">
		<Alert
			v-if="counts.failed"
			status="warn"
			:title="t('import.doneErrors')"
			data-testid="import-done"
			>{{ t('import.failedLines', counts.failed) }}
			{{ t('import.errorsText') }}
			<template #actions>
				<Button
					variant="outline"
					size="sm"
					:leading-icon="Download"
					@click="emit('errors')"
					>{{ t('import.errorsCsv') }}</Button
				>
			</template>
		</Alert>
		<Alert
			v-else
			status="success"
			:title="t('import.doneTitle')"
			data-testid="import-done"
		/>
		<dl class="flex flex-wrap gap-x-12 gap-y-3" data-testid="import-counts">
			<div v-for="(count, outcome) in counts" :key="outcome">
				<dt class="text-[13px] text-muted">
					{{ t(`import.outcomes.${outcome}`) }}
				</dt>
				<dd class="text-[28px]/9 font-semibold tracking-[-0.03em]">
					{{ formatQuantity(count, '', locale).trim() }}
				</dd>
			</div>
		</dl>
		<DataTable
			:data="rows.slice((page - 1) * PAGE, page * PAGE)"
			:columns="columns"
			:caption="t('import.caption')"
			:get-row-id="rowId"
			:classes="cards"
		>
			<template #cell-line="{ row }"
				><span class="ws-num">{{ row.line }}</span></template
			>
			<template #cell-item="{ row }">
				<span class="flex flex-col">
					<span class="font-semibold">{{
						row.sent.seen.productName ??
						row.sent.row.name ??
						row.sent.row.code
					}}</span>
					<span class="text-[13px] text-muted">{{
						row.sent.seen.locationPath
					}}</span>
				</span>
			</template>
			<template #cell-outcome="{ row }">
				<span v-if="row.reason" class="text-danger wrap-anywhere">{{
					problemText(row, row.sent.row, names)
				}}</span>
				<Badge v-else variant="outline">{{
					t(`import.outcomes.${row.outcome}`)
				}}</Badge>
			</template>
			<template #cell-booked="{ row }">
				<TabularNum v-if="row.booked" :text="booked(row)" />
				<template v-else>–</template>
			</template>
		</DataTable>
		<Pagination
			v-model:page="page"
			:count="rows.length"
			:page-size="PAGE"
			variant="auto"
			show-summary
			hide-single-page
			:classes="{ trigger: 'max-sm:size-11' }"
		/>
		<div class="flex flex-wrap items-center gap-2">
			<Button as-child
				><RouterLink :to="{ name: 'space', params: { id: spaceId } }">{{
					t('import.toStock')
				}}</RouterLink></Button
			>
			<Button
				variant="outline"
				data-testid="import-again"
				@click="emit('again')"
				>{{ t('import.another') }}</Button
			>
		</div>
	</section>
</template>
