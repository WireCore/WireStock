<script setup lang="ts">
	import { computed, inject, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { RouterLink } from 'vue-router';
	import { keepPreviousData, useInfiniteQuery } from '@tanstack/vue-query';
	import { Search, ShoppingCart } from '@lucide/vue';
	import {
		Alert,
		Badge,
		Button,
		EmptyState,
		Input,
		NativeSelect,
	} from '@wirecore/wirelayer-vue';
	import {
		DataTable,
		type DataTableColumn,
	} from '@wirecore/wirelayer-vue/data-table';
	import OrdersNav from '../../components/orders/OrdersNav.vue';
	import TabularNum from '../../components/TabularNum.vue';
	import { cards } from '../../lib/counts';
	import { useDebounced } from '../../lib/debounced';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import { dayText } from '../../lib/lots';
	import {
		moneyText,
		ORDER_STATUS,
		orderBadge,
		ordersQuery,
		type OrderRow,
	} from '../../lib/orders';
	import { vTableRoles } from '../../lib/tableRoles';
	import { spaceKey } from './context';

	const { t } = useI18n();
	const space = inject(spaceKey)!;
	const on = computed(() => space.modules.value.includes('orders'));

	const search = ref('');
	const term = useDebounced(search);
	const status = ref('');
	const TAKE = 50;
	const { data, error, hasNextPage, isFetchingNextPage, fetchNextPage } =
		useInfiniteQuery({
			queryKey: computed(() => [
				'orders',
				space.id,
				term.value,
				status.value,
			]),
			queryFn: ({ pageParam }) =>
				gql(ordersQuery, {
					spaceId: space.id,
					search: term.value || null,
					status: status.value
						? [status.value as OrderRow['status']]
						: null,
					take: TAKE,
					skip: pageParam,
				}),
			initialPageParam: 0,
			getNextPageParam: (page, _, skip) =>
				page.orders.hasMore ? skip + TAKE : null,
			placeholderData: keepPreviousData,
		});
	const orders = computed(() =>
		(data.value?.pages ?? []).flatMap((p) => p.orders.orders)
	);

	const rowId = (o: OrderRow) => o.id;
	const columns = computed<DataTableColumn<OrderRow>[]>(() => [
		{
			id: 'number',
			header: t('orders.one'),
			cellClass: 'max-sm:row-start-1 sm:whitespace-nowrap',
		},
		{
			id: 'supplier',
			header: t('suppliers.one'),
			accessor: (o) => o.supplier.name,
			cellClass: 'max-sm:row-start-2 max-sm:col-span-2 wrap-anywhere',
		},
		{
			id: 'deliveryOn',
			header: t('orders.deliveryOn'),
			cellClass: (o) =>
				o.deliveryOn
					? 'max-sm:row-start-3 max-sm:col-span-2'
					: 'max-sm:hidden!',
		},
		{
			id: 'received',
			header: t('orders.received'),
			cellClass: 'max-sm:row-start-4 max-sm:text-muted',
		},
		{
			id: 'status',
			header: t('orders.status'),
			cellClass:
				'max-sm:row-start-1 max-sm:col-start-2 max-sm:self-center',
		},
		...(space.prices.value
			? [
					{
						id: 'total',
						header: t('orders.value'),
						align: 'end' as const,
						cellClass:
							'max-sm:row-start-4 max-sm:col-start-2 whitespace-nowrap',
					},
				]
			: []),
	]);
</script>

<template>
	<div class="flex min-w-0 flex-col gap-5">
		<!-- Without the module there are no suppliers to go to. -->
		<OrdersNav v-if="on" :space-id="space.id" />
		<Alert v-else status="info">{{ t('orders.moduleOff') }}</Alert>
		<h2 class="sr-only">{{ t('orders.tab') }}</h2>
		<EmptyState
			v-if="data && !term && !status && !orders.length"
			variant="dashed"
			:icon="ShoppingCart"
			:heading-level="3"
			:title="t('orders.empty')"
			:description="t('orders.emptyText')"
		/>
		<section
			v-else
			v-table-roles
			:aria-label="t('orders.tab')"
			class="ws-touch flex min-w-0 flex-col gap-4"
		>
			<div class="flex flex-wrap items-center gap-3">
				<Input
					v-model="search"
					type="search"
					class="min-w-40 flex-[1_1_15rem]"
					:leading-icon="Search"
					:placeholder="t('orders.search')"
					:aria-label="t('orders.search')"
					data-testid="order-search"
				/>
				<NativeSelect
					v-model="status"
					class="w-44"
					:aria-label="t('orders.status')"
					:items="[
						{ value: '', label: t('orders.allStatus') },
						...ORDER_STATUS.map((value) => ({
							value,
							label: t(`orders.statuses.${value}`),
						})),
					]"
					data-testid="order-status"
				/>
			</div>
			<Alert v-if="error" status="danger">{{ errorText(error) }}</Alert>
			<p v-else-if="data && !orders.length" class="text-muted">
				{{ t('stock.noMatch') }}
			</p>
			<DataTable
				v-if="orders.length"
				:data="orders"
				:columns="columns"
				:caption="t('orders.tab')"
				:get-row-id="rowId"
				:classes="cards"
			>
				<template #cell-number="{ row }">
					<RouterLink
						:to="{
							name: 'space-order',
							params: { id: space.id, orderId: row.id },
						}"
						class="font-semibold underline max-sm:inline-flex max-sm:min-h-11 max-sm:items-center"
						data-testid="order-link"
						>{{
							row.number ??
							t('orders.draftFor', { name: row.supplier.name })
						}}</RouterLink
					>
				</template>
				<template #cell-deliveryOn="{ row }">
					<span class="flex flex-wrap items-center gap-2">
						<span
							><span
								class="text-muted sm:hidden"
								aria-hidden="true"
								>{{ t('orders.deliveryOn') }}{{ ' ' }}</span
							><TabularNum
								:text="
									row.deliveryOn
										? dayText(row.deliveryOn)
										: '–'
								"
						/></span>
						<Badge
							v-if="row.overdue"
							variant="danger"
							data-testid="order-overdue"
							>{{ t('orders.overdue') }}</Badge
						>
					</span>
				</template>
				<template #cell-received="{ row }">
					<TabularNum
						:text="
							row.status === 'draft'
								? t('orders.lines', row.lineCount)
								: t(
										'orders.receivedOf',
										{
											have: row.receivedCount,
											all: row.lineCount,
										},
										row.lineCount
									)
						"
					/>
				</template>
				<template #cell-status="{ row }">
					<Badge :variant="orderBadge[row.status]">{{
						t(`orders.statuses.${row.status}`)
					}}</Badge>
				</template>
				<template #cell-total="{ row }">
					<TabularNum
						:text="row.total == null ? '–' : moneyText(row.total)"
					/>
				</template>
			</DataTable>
			<Button
				v-if="hasNextPage"
				variant="outline"
				class="self-center"
				:loading="isFetchingNextPage"
				data-testid="orders-more"
				@click="fetchNextPage()"
				>{{ t('suppliers.more') }}</Button
			>
		</section>
	</div>
</template>
