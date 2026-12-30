<script setup lang="ts">
	import { computed } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { formatQuantity } from '@wirestock/client';
	import {
		Alert,
		Button,
		Checkbox,
		Field,
		NativeSelect,
	} from '@wirecore/wirelayer-vue';
	import {
		DataTable,
		type DataTableColumn,
	} from '@wirecore/wirelayer-vue/data-table';
	import type { CsvFile, ImportField } from '../../lib/csvImport';
	import { locationLabel, type LocationRow } from '../../lib/stock';
	import { vTableRoles } from '../../lib/tableRoles';

	const props = defineProps<{
		file: CsvFile;
		/// What the modules of the space offer.
		fields: readonly ImportField[];
		locations: LocationRow[];
		/// Only managers create locations.
		manager: boolean;
		busy: boolean;
	}>();
	const emit = defineEmits<{ back: []; next: [] }>();
	/// A field per column, '' for none.
	const mapping = defineModel<(ImportField | '')[]>('mapping', {
		required: true,
	});
	const createLocations = defineModel<boolean>('createLocations', {
		required: true,
	});
	const locationId = defineModel<string>('locationId', { required: true });
	const { t, locale } = useI18n();

	const rows = computed(() =>
		props.file.header.map((title, i) => ({
			i,
			name: title || t('import.unnamed', { n: i + 1 }),
			example:
				props.file.lines
					.find(({ cells }) => cells.at(i)?.trim())
					?.cells.at(i) ?? '',
		}))
	);
	type Row = (typeof rows.value)[number];
	const rowId = (r: Row) => String(r.i);
	const columns = computed<DataTableColumn<Row>[]>(() => [
		{
			id: 'column',
			header: t('import.column'),
			cellClass: 'font-semibold max-sm:pt-3',
		},
		{
			id: 'example',
			header: t('import.example'),
			cellClass: (r) =>
				r.example ? 'text-muted wrap-anywhere' : 'max-sm:hidden!',
		},
		{ id: 'field', header: t('import.field') },
	]);
	const stacked = {
		table: 'max-sm:block max-sm:[&>tbody]:block',
		head: 'max-sm:sr-only',
		row: 'max-sm:block max-sm:pb-3 max-sm:border-b max-sm:border-line max-sm:*:border-b-0',
		td: 'max-sm:block max-sm:py-1',
	};
	/// Each field once: those of other columns are not offered.
	const items = (i: number) => [
		{ value: '', label: t('import.ignore') },
		...props.fields
			.filter((f) => f === mapping.value.at(i) || !has(f))
			.map((f) => ({ value: f, label: t(`import.fields.${f}`) })),
	];
	const has = (field: ImportField) => mapping.value.includes(field);
	const named = computed(() => has('name') || has('code'));
	function choose(i: number, field: string) {
		mapping.value = mapping.value.map((f, at) =>
			at === i ? (field as ImportField | '') : f
		);
	}
</script>

<template>
	<form
		v-table-roles
		class="flex min-w-0 flex-col gap-6"
		@submit.prevent="named && emit('next')"
	>
		<div class="flex flex-wrap items-center justify-between gap-3">
			<h2 class="text-base font-semibold">{{ t('import.map') }}</h2>
			<span class="text-[13px] text-muted wrap-anywhere">{{
				t(
					'import.lines',
					{
						name: file.name,
						n: formatQuantity(file.lines.length, '', locale).trim(),
					},
					file.lines.length
				)
			}}</span>
		</div>
		<DataTable
			:data="rows"
			:columns="columns"
			:caption="t('import.map')"
			:get-row-id="rowId"
			:classes="stacked"
		>
			<template #cell-column="{ row }"
				><span class="font-mono wrap-anywhere">{{
					row.name
				}}</span></template
			>
			<template #cell-example="{ row }">
				<span class="line-clamp-2">{{ row.example }}</span>
			</template>
			<template #cell-field="{ row }">
				<NativeSelect
					:model-value="mapping.at(row.i) ?? ''"
					:items="items(row.i)"
					:aria-label="t('import.fieldOf', { name: row.name })"
					data-testid="import-field"
					@update:model-value="(v) => choose(row.i, String(v ?? ''))"
				/>
			</template>
		</DataTable>
		<Alert v-if="!named" status="warn">{{ t('import.needName') }}</Alert>
		<Alert v-else-if="!has('quantity')" status="info">{{
			t('import.noQuantity')
		}}</Alert>
		<div v-if="manager">
			<Checkbox
				v-model:checked="createLocations"
				:classes="{ base: 'max-sm:min-h-11' }"
				data-testid="import-create-locations"
				>{{ t('import.createLocations') }}</Checkbox
			>
			<p class="text-[13px] text-muted">{{ t('import.createHint') }}</p>
		</div>
		<Field
			v-if="has('quantity')"
			:label="t('import.fallback')"
			:helper-text="t('import.fallbackHint')"
			class="max-w-md"
		>
			<NativeSelect
				v-model="locationId"
				data-testid="import-fallback"
				:items="[
					{ value: '', label: t('import.noFallback') },
					...locations.map((l) => ({
						value: l.id,
						label: locationLabel(l),
					})),
				]"
			/>
		</Field>
		<div class="flex flex-wrap items-center gap-2">
			<Button
				type="submit"
				:disabled="!named || busy"
				data-testid="import-next"
				>{{ busy ? t('import.checking') : t('import.next') }}</Button
			>
			<Button variant="outline" :disabled="busy" @click="emit('back')">{{
				t('import.back')
			}}</Button>
		</div>
	</form>
</template>
