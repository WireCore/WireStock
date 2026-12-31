<script setup lang="ts">
	import { computed } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { Pencil } from '@lucide/vue';
	import { Badge, Button, IconButton } from '@wirecore/wirelayer-vue';
	import {
		DataTable,
		type DataTableColumn,
	} from '@wirecore/wirelayer-vue/data-table';
	import { cards } from '../../lib/counts';
	import { priceText } from '../../lib/prices';
	import { leadTimeText, type SupplierEntry } from '../../lib/suppliers';
	import { vTableRoles } from '../../lib/tableRoles';
	import TabularNum from '../TabularNum.vue';

	/// The products of a supplier, or the suppliers of a product.
	const props = defineProps<{
		entries: SupplierEntry[];
		of: 'supplier' | 'product';
		caption: string;
		canEdit: boolean;
		prices: boolean;
		busy?: boolean;
	}>();
	defineEmits<{
		edit: [entry: SupplierEntry];
		prefer: [entry: SupplierEntry];
	}>();
	const { t } = useI18n();

	const nameOf = (e: SupplierEntry) =>
		props.of === 'supplier' ? e.product.name : e.supplier.name;
	const rowId = (e: SupplierEntry) => `${e.supplier.id}:${e.product.id}`;
	const columns = computed<DataTableColumn<SupplierEntry>[]>(() => [
		{
			id: 'name',
			header: t(
				props.of === 'supplier' ? 'stock.product' : 'suppliers.one'
			),
			cellClass: 'max-sm:row-start-1 max-sm:self-center wrap-anywhere',
		},
		{
			id: 'orderNumber',
			header: t('suppliers.orderNumber'),
			cellClass: 'max-sm:row-start-2 max-sm:col-span-2 wrap-anywhere',
		},
		...(props.prices
			? [
					{
						id: 'price',
						header: t('suppliers.price'),
						cellClass:
							'max-sm:row-start-3 max-sm:col-span-2 sm:whitespace-nowrap',
					},
				]
			: []),
		{
			id: 'leadTime',
			header: t('suppliers.leadTime'),
			cellClass:
				'max-sm:row-start-4 max-sm:col-span-2 sm:whitespace-nowrap',
		},
		...(props.canEdit
			? [
					{
						id: 'actions',
						header: '',
						align: 'end' as const,
						cellClass: 'max-sm:row-start-1 max-sm:col-start-2',
					},
				]
			: []),
	]);
</script>

<template>
	<div v-table-roles class="min-w-0">
		<DataTable
			:data="entries"
			:columns="columns"
			:caption="caption"
			:get-row-id="rowId"
			:classes="cards"
		>
			<template #cell-name="{ row }">
				<span class="flex flex-wrap items-center gap-2">
					<span class="font-semibold">{{ nameOf(row) }}</span>
					<Badge
						v-if="of === 'product' && row.preferred"
						variant="success"
						data-testid="preferred"
						>{{ t('suppliers.preferred') }}</Badge
					>
				</span>
			</template>
			<!-- On phones the headers are not visible. -->
			<template #cell-orderNumber="{ row }">
				<span class="text-muted sm:hidden" aria-hidden="true"
					>{{ t('suppliers.orderNumber') }}{{ ' ' }}</span
				>{{ row.orderNumber ?? '–' }}
			</template>
			<template #cell-price="{ row }">
				<span class="text-muted sm:hidden" aria-hidden="true"
					>{{ t('suppliers.price') }}{{ ' ' }}</span
				>
				<TabularNum
					:text="
						row.price == null
							? '–'
							: priceText(row.price, row.product.baseUnit)
					"
				/>
			</template>
			<template #cell-leadTime="{ row }">
				<span class="text-muted sm:hidden" aria-hidden="true"
					>{{ t('suppliers.leadTime') }}{{ ' ' }}</span
				>
				<TabularNum :text="leadTimeText(row)" />
			</template>
			<template #cell-actions="{ row }">
				<span class="flex items-center justify-end gap-1">
					<Button
						v-if="of === 'product' && !row.preferred"
						type="button"
						variant="outline"
						size="sm"
						:disabled="busy"
						:aria-label="
							t('suppliers.preferOf', { name: row.supplier.name })
						"
						data-testid="prefer"
						@click="$emit('prefer', row)"
						>{{ t('suppliers.prefer') }}</Button
					>
					<IconButton
						type="button"
						variant="text"
						size="sm"
						:icon="Pencil"
						:label="t('catalog.edit', { name: nameOf(row) })"
						data-testid="entry-edit"
						@click="$emit('edit', row)"
					/>
				</span>
			</template>
		</DataTable>
	</div>
</template>
