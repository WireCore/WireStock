<script setup lang="ts">
	import { computed, inject, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { RouterLink } from 'vue-router';
	import { keepPreviousData, useQuery } from '@tanstack/vue-query';
	import { Layers, Search } from '@lucide/vue';
	import { formatQuantity, todayIso } from '@wirestock/client';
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
	import ExpiryDate from '../../components/stock/ExpiryDate.vue';
	import type { StockRow } from '../../components/stock/types';
	import TabularNum from '../../components/TabularNum.vue';
	import { useDebounced } from '../../lib/debounced';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import { bestBefore, lotText } from '../../lib/lots';
	import { mySettingsQuery } from '../../lib/settings';
	import { canBook, locationLabel, stockQuery } from '../../lib/stock';
	import { vTableRoles } from '../../lib/tableRoles';
	import { spaceKey } from './context';

	const { t, locale } = useI18n();
	const space = inject(spaceKey)!;
	const search = ref('');
	const term = useDebounced(search);
	const sort = ref<'expires' | 'product'>('expires');
	const booking = computed(() => canBook(space.role.value));

	const { data, error } = useQuery({
		queryKey: computed(() => ['stock', space.id, 'batches', term.value]),
		queryFn: () =>
			gql(stockQuery, {
				spaceId: space.id,
				lotKind: 'batch',
				search: term.value || undefined,
			}),
		placeholderData: keepPreviousData,
	});
	const { data: settings } = useQuery({
		queryKey: ['mySettings'],
		queryFn: () => gql(mySettingsQuery),
	});
	const warnDays = computed(() => settings.value?.mySettings.expiryDays ?? 3);
	// With each answer, e.g. past midnight.
	const today = computed(() => {
		void data.value;
		return todayIso(new Date());
	});

	type Line = {
		id: string;
		/// One of its rows, for the booking.
		row: StockRow;
		place: string;
		expiresOn: string | null;
		quantity: number;
		opened: boolean;
	};
	const placeOf = (row: StockRow) => {
		const known = space.locations.value.find(
			(l) => l.id === row.location.id
		);
		return known ? locationLabel(known) : row.location.name;
	};
	/// Unopened and opened packs of a batch at a place in one line, with the
	/// date that comes first.
	const lines = computed(() => {
		const found = new Map<string, Line>();
		for (const row of (data.value?.stock ?? []) as StockRow[]) {
			const id = `${row.lot!.id}:${row.location.id}`;
			const expiresOn = bestBefore(row);
			const line = found.get(id);
			if (!line) {
				found.set(id, {
					id,
					row,
					place: placeOf(row),
					expiresOn,
					quantity: Number(row.quantity),
					opened: !!row.openedOn,
				});
				continue;
			}
			line.quantity += Number(row.quantity);
			line.opened ||= !!row.openedOn;
			if (expiresOn && !(line.expiresOn && line.expiresOn < expiresOn))
				line.expiresOn = expiresOn;
		}
		// Those without a date last.
		const byDate = (a: Line, b: Line) =>
			(a.expiresOn ?? '9999').localeCompare(b.expiresOn ?? '9999');
		const byName = (a: Line, b: Line) =>
			a.row.product.name.localeCompare(b.row.product.name, locale.value);
		return [...found.values()].sort((a, b) =>
			sort.value === 'expires'
				? byDate(a, b) || byName(a, b)
				: byName(a, b) || byDate(a, b)
		);
	});

	/// Also with the module off where a batch has one.
	const suppliers = computed(
		() =>
			space.modules.value.includes('orders') ||
			lines.value.some((l) => l.row.lot!.supplier)
	);

	const lineId = (line: Line) => line.id;
	const columns = computed<DataTableColumn<Line>[]>(() => [
		{
			id: 'product',
			header: t('stock.product'),
			accessor: (l) => l.row.product.name,
			cellClass: 'font-semibold max-sm:row-start-1 max-sm:wrap-anywhere',
		},
		{
			id: 'code',
			header: t('lots.code'),
			cellClass: 'max-sm:row-start-2 max-sm:wrap-anywhere',
		},
		{
			id: 'place',
			header: t('stock.location'),
			accessor: (l) => l.place,
			cellClass:
				'max-sm:row-start-3 max-sm:text-muted max-sm:wrap-anywhere',
		},
		{
			id: 'expiresOn',
			header: t('stock.bestBefore'),
			cellClass: 'max-sm:row-start-4',
		},
		...(suppliers.value
			? [
					{
						id: 'supplier',
						header: t('suppliers.one'),
						cellClass: (l: Line) =>
							l.row.lot!.supplier
								? 'max-sm:row-start-5 max-sm:col-span-2 wrap-anywhere'
								: 'max-sm:hidden',
					},
				]
			: []),
		{
			id: 'quantity',
			header: t('stock.quantity'),
			align: 'end' as const,
			cellClass: 'max-sm:row-start-1 sm:whitespace-nowrap',
		},
		...(booking.value
			? [
					{
						id: 'take',
						header: t('stock.book'),
						align: 'end' as const,
						cellClass:
							'max-sm:row-start-3 max-sm:row-span-2 max-sm:self-end',
					},
				]
			: []),
	]);
	// On phones a line is a card.
	const cards = {
		table: 'max-sm:block max-sm:min-w-0 max-sm:[&>tbody]:block',
		head: 'max-sm:sr-only',
		row: 'max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:py-2 max-sm:border-b max-sm:border-line max-sm:*:border-b-0',
		td: 'max-sm:block max-sm:py-1',
	};
</script>

<template>
	<EmptyState
		v-if="data && !term && !lines.length"
		variant="dashed"
		:icon="Layers"
		:heading-level="2"
		:title="t('lots.empty')"
		:description="t('lots.emptyText')"
	/>
	<section
		v-else
		v-table-roles
		:aria-label="t('lots.tab')"
		class="ws-touch flex min-w-0 flex-col gap-4"
	>
		<div class="flex flex-wrap items-center gap-3">
			<Input
				v-model="search"
				type="search"
				class="min-w-40 flex-[1_1_15rem]"
				:leading-icon="Search"
				:placeholder="t('lots.search')"
				:aria-label="t('lots.search')"
				data-testid="batch-search"
			/>
			<SegmentedControl
				v-model="sort"
				required
				:label="t('stock.sortBy')"
			>
				<SegmentedControlItem
					value="expires"
					:label="t('stock.sortExpires')"
					class="max-sm:min-h-11"
					data-testid="batch-sort-expires"
				/>
				<SegmentedControlItem
					value="product"
					:label="t('stock.product')"
					class="max-sm:min-h-11"
					data-testid="batch-sort-product"
				/>
			</SegmentedControl>
		</div>
		<Alert v-if="error" status="danger">{{ errorText(error) }}</Alert>
		<p v-else-if="data && !lines.length" class="text-muted">
			{{ t('stock.noMatch') }}
		</p>
		<DataTable
			v-if="lines.length"
			:data="lines"
			:columns="columns"
			:caption="t('lots.tab')"
			:get-row-id="lineId"
			:classes="cards"
		>
			<template #cell-code="{ row }">
				<RouterLink
					:to="{
						name: 'space-batch',
						params: { id: space.id, lotId: row.row.lot!.id },
					}"
					class="underline max-sm:inline-flex max-sm:min-h-11 max-sm:items-center"
					:aria-label="
						t('lots.trace', { lot: lotText(row.row.lot!) })
					"
					data-testid="batch-link"
					>{{ row.row.lot!.code }}</RouterLink
				>
			</template>
			<template #cell-expiresOn="{ row }">
				<div class="flex flex-wrap items-center gap-1.5">
					<template v-if="row.expiresOn">
						<!-- On phones the header is not visible. -->
						<span class="text-muted sm:hidden" aria-hidden="true">{{
							t('stock.bestBefore')
						}}</span>
						<ExpiryDate
							:date="row.expiresOn"
							:today="today"
							:warn-days="warnDays"
						/>
					</template>
					<Badge v-if="row.opened" variant="info">{{
						t('lots.hasOpened')
					}}</Badge>
				</div>
			</template>
			<template #cell-supplier="{ row }">
				<span class="text-muted sm:hidden" aria-hidden="true"
					>{{ t('suppliers.one') }}{{ ' ' }}</span
				>{{ row.row.lot!.supplier?.name ?? '–' }}
			</template>
			<template #cell-quantity="{ row }">
				<TabularNum
					:text="
						formatQuantity(
							row.quantity,
							row.row.product.baseUnit,
							locale
						)
					"
				/>
			</template>
			<template #cell-take="{ row }">
				<Button
					size="sm"
					variant="outline"
					:aria-label="
						t('lots.withdrawOf', {
							name: row.row.product.name,
							lot: lotText(row.row.lot!),
						})
					"
					data-testid="batch-take"
					@click="space.book('consume', row.row, 'lot')"
					>{{ t('lots.withdraw') }}</Button
				>
			</template>
		</DataTable>
	</section>
</template>
