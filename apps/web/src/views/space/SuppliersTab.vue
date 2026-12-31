<script setup lang="ts">
	import { computed, inject, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { keepPreviousData, useInfiniteQuery } from '@tanstack/vue-query';
	import { Plus, Search, Truck } from '@lucide/vue';
	import {
		Alert,
		Button,
		confirm,
		EmptyState,
		Input,
	} from '@wirecore/wirelayer-vue';
	import OrdersNav from '../../components/orders/OrdersNav.vue';
	import SupplierForm from '../../components/suppliers/SupplierForm.vue';
	import { useDebounced } from '../../lib/debounced';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import { useLeaveGuard } from '../../lib/leaveGuard';
	import { suppliersQuery, type SupplierRow } from '../../lib/suppliers';
	import { spaceKey } from './context';

	const { t } = useI18n();
	const space = inject(spaceKey)!;
	const canEdit = computed(() => space.role.value === 'manager');
	const enabled = computed(() => space.modules.value.includes('orders'));

	const search = ref('');
	const term = useDebounced(search);
	const TAKE = 50;
	const { data, error, hasNextPage, isFetchingNextPage, fetchNextPage } =
		useInfiniteQuery({
			queryKey: computed(() => ['suppliers', space.id, term.value]),
			queryFn: ({ pageParam }) =>
				gql(suppliersQuery, {
					spaceId: space.id,
					search: term.value || null,
					take: TAKE,
					skip: pageParam,
				}),
			initialPageParam: 0,
			getNextPageParam: (page, _, skip) =>
				page.suppliers.hasMore ? skip + TAKE : null,
			placeholderData: keepPreviousData,
			enabled,
		});
	const suppliers = computed(() =>
		(data.value?.pages ?? []).flatMap((p) => p.suppliers.suppliers)
	);

	/// `supplier` missing: a new one.
	const open = ref<{ supplier?: SupplierRow }>();
	const form = ref<{ dirty: () => boolean }>();
	const losing = () => !!form.value?.dirty();
	const question = () => ({
		title: t('catalog.unsavedTitle'),
		description: t('suppliers.leaveText'),
		status: 'warn' as const,
		confirmLabel: t('catalog.discard'),
		cancelLabel: t('suppliers.stay'),
	});
	useLeaveGuard(losing, question);
	async function show(supplier?: SupplierRow) {
		if (open.value && open.value.supplier?.id === supplier?.id) return;
		if (losing() && !(await confirm(question()))) return;
		open.value = { supplier };
	}
</script>

<template>
	<Alert v-if="!enabled" status="info">{{
		t('errors.reasons.MODULE_OFF')
	}}</Alert>
	<div v-else class="flex min-w-0 flex-col gap-5">
		<OrdersNav :space-id="space.id" />
		<h2 class="sr-only">{{ t('suppliers.title') }}</h2>
		<EmptyState
			v-if="data && !term && !suppliers.length && !open"
			variant="dashed"
			:icon="Truck"
			:heading-level="3"
			:title="t('suppliers.empty')"
			:description="t('suppliers.emptyText')"
		>
			<template v-if="canEdit" #actions>
				<Button
					:leading-icon="Plus"
					data-testid="supplier-new"
					@click="show()"
					>{{ t('suppliers.new') }}</Button
				>
			</template>
		</EmptyState>
		<div
			v-else
			class="grid grid-cols-1 gap-7 lg:grid-cols-[18rem_minmax(0,1fr)]"
		>
			<div class="ws-touch flex min-w-0 flex-col gap-3">
				<Input
					v-model="search"
					type="search"
					:leading-icon="Search"
					:placeholder="t('suppliers.search')"
					:aria-label="t('suppliers.search')"
					data-testid="supplier-search"
				/>
				<Alert v-if="error" status="danger">{{
					errorText(error)
				}}</Alert>
				<p
					v-else-if="data && term && !suppliers.length"
					class="text-muted"
				>
					{{ t('stock.noMatch') }}
				</p>
				<ul
					:aria-label="t('suppliers.title')"
					class="flex flex-col gap-1"
				>
					<li v-for="s in suppliers" :key="s.id">
						<button
							type="button"
							class="flex min-h-14 w-full flex-col justify-center rounded-lg px-3 py-2 text-left wrap-anywhere hover:bg-bg-2"
							:class="{
								'bg-bg-2': s.id === open?.supplier?.id,
							}"
							:aria-pressed="s.id === open?.supplier?.id"
							data-testid="supplier-row"
							@click="show(s)"
						>
							<span class="font-semibold">{{ s.name }}</span>
							<span class="text-sm text-muted">{{
								t('suppliers.count', s.productCount)
							}}</span>
						</button>
					</li>
				</ul>
				<Button
					v-if="hasNextPage"
					variant="outline"
					class="self-center"
					:loading="isFetchingNextPage"
					data-testid="suppliers-more"
					@click="fetchNextPage()"
					>{{ t('suppliers.more') }}</Button
				>
				<Button
					v-if="canEdit"
					variant="outline"
					size="sm"
					class="self-start"
					:leading-icon="Plus"
					data-testid="supplier-new"
					@click="show()"
					>{{ t('suppliers.new') }}</Button
				>
			</div>
			<SupplierForm
				v-if="open"
				ref="form"
				:key="open.supplier?.id ?? 'new'"
				:space-id="space.id"
				:supplier="open.supplier"
				:can-edit="canEdit"
				:prices="space.prices.value"
				@saved="(supplier) => (open = { supplier })"
				@done="open = undefined"
			/>
		</div>
	</div>
</template>
