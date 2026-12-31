<script setup lang="ts">
	import { computed, inject, ref, watch } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { keepPreviousData, useInfiniteQuery } from '@tanstack/vue-query';
	import { Download, FileText } from '@lucide/vue';
	import { formatQuantity, todayIso } from '@wirestock/client';
	import {
		Alert,
		Button,
		DatePicker,
		Field,
		NativeSelect,
	} from '@wirecore/wirelayer-vue';
	import {
		DataTable,
		type DataTableColumn,
	} from '@wirecore/wirelayer-vue/data-table';
	import TabularNum from '../../components/TabularNum.vue';
	import PriceDialog from '../../components/valuation/PriceDialog.vue';
	import { cards } from '../../lib/counts';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import { moneyText } from '../../lib/orders';
	import { priceText } from '../../lib/prices';
	import { locationLabel } from '../../lib/stock';
	import { vTableRoles } from '../../lib/tableRoles';
	import {
		stockValueQuery,
		type ValueCategory,
		type ValueLine,
	} from '../../lib/valuation';
	import { spaceKey } from './context';

	const { t, locale } = useI18n();
	const space = inject(spaceKey)!;
	const allowed = computed(
		() => space.manager.value && space.modules.value.includes('valuation')
	);

	/// Null: today, also after midnight.
	const day = ref<string | null>(null);
	const locationId = ref('');
	/// The values of a select are texts: "" are all, "=" those without one.
	const category = ref('');
	const unpriced = ref(false);
	const filter = computed(() => ({
		day: day.value,
		locationId: locationId.value || null,
		category: category.value ? category.value.slice(1) : null,
		unpriced: unpriced.value,
	}));
	const TAKE = 50;
	const { data, error, hasNextPage, isFetchingNextPage, fetchNextPage } =
		useInfiniteQuery({
			// Under the bookings, so one refreshes it.
			queryKey: computed(() => [
				'movements',
				space.id,
				'value',
				filter.value,
			]),
			queryFn: ({ pageParam }) =>
				gql(stockValueQuery, {
					spaceId: space.id,
					...filter.value,
					take: TAKE,
					skip: pageParam,
				}),
			initialPageParam: 0,
			getNextPageParam: (page, _, skip) =>
				page.stockValue.hasMore ? skip + TAKE : null,
			placeholderData: keepPreviousData,
			enabled: allowed,
		});
	const value = computed(() => data.value?.pages[0]?.stockValue);
	/// What can be chosen stays when an answer fails.
	const today = ref(todayIso(new Date()));
	const known = ref<(string | null)[]>([]);
	// Immediate: opened again, the answer is there from the cache.
	watch(
		value,
		(v) => {
			if (!v) return;
			today.value = v.today;
			known.value = v.categories;
		},
		{ immediate: true }
	);
	/// Also the chosen one, where the day or the location has none of it.
	const categories = computed(() => {
		const chosen = filter.value.category;
		return chosen === null || known.value.includes(chosen || null)
			? known.value
			: [chosen || null, ...known.value];
	});
	const lines = computed(() =>
		(data.value?.pages ?? []).flatMap((p) => p.stockValue.lines)
	);
	const categoryName = (name: string | null | undefined) =>
		name ?? t('valuation.noCategory');

	const files = [
		{ type: 'csv', icon: Download },
		{ type: 'pdf', icon: FileText },
	] as const;
	const query = computed(() => {
		const { day, locationId, category, unpriced } = filter.value;
		return new URLSearchParams({
			...(day && { day }),
			...(locationId && { locationId }),
			...(category !== null && { category }),
			...(unpriced && { unpriced: 'true' }),
			locale: locale.value,
		});
	});

	const opened = ref<ValueLine>();
	const lineId = (l: ValueLine) => l.productId;
	const columns = computed<DataTableColumn<ValueLine>[]>(() => [
		{
			id: 'name',
			header: t('history.product'),
			cellClass: 'max-sm:row-start-1 wrap-anywhere',
		},
		{
			id: 'stock',
			header: t('valuation.stock'),
			align: 'end',
			cellClass:
				'max-sm:row-start-2 max-sm:text-start sm:whitespace-nowrap',
		},
		{
			id: 'price',
			header: t('valuation.averagePrice'),
			align: 'end',
			cellClass:
				'max-sm:row-start-2 max-sm:col-start-2 max-sm:text-end max-sm:text-muted sm:whitespace-nowrap',
		},
		{
			id: 'value',
			header: t('valuation.value'),
			align: 'end',
			cellClass:
				'max-sm:row-start-1 max-sm:col-start-2 max-sm:self-center max-sm:text-end font-semibold sm:whitespace-nowrap',
		},
	]);
	const categoryId = (c: ValueCategory) => `=${c.category ?? ''}`;
	const categoryColumns = computed<DataTableColumn<ValueCategory>[]>(() => [
		{
			id: 'category',
			header: t('valuation.category'),
			accessor: (c) => categoryName(c.category),
			cellClass: 'wrap-anywhere',
		},
		{ id: 'articles', header: t('valuation.articles'), align: 'end' },
		{
			id: 'value',
			header: t('valuation.value'),
			align: 'end',
			cellClass: 'font-semibold whitespace-nowrap',
		},
	]);
</script>

<template>
	<Alert v-if="!allowed" status="info" data-testid="value-off">{{
		t(
			space.manager.value
				? 'errors.reasons.MODULE_OFF'
				: 'errors.A-FORBIDDEN'
		)
	}}</Alert>
	<div v-else v-table-roles class="ws-touch flex min-w-0 flex-col gap-6">
		<h2 class="sr-only">{{ t('valuation.tab') }}</h2>
		<div class="flex flex-wrap items-end gap-3">
			<Field :label="t('valuation.day')" class="w-full sm:w-48">
				<DatePicker
					:model-value="day ?? today"
					:max="today"
					:clearable="false"
					:locale="locale"
					data-testid="value-day"
					@update:model-value="(d) => (day = d === today ? null : d)"
				/>
			</Field>
			<Field :label="t('stock.location')" class="w-full sm:w-56">
				<NativeSelect
					v-model="locationId"
					data-testid="value-location"
					:items="[
						{ value: '', label: t('valuation.allLocations') },
						...space.locations.value.map((l) => ({
							value: l.id,
							label: locationLabel(l),
						})),
					]"
				/>
			</Field>
			<Field :label="t('valuation.category')" class="w-full sm:w-56">
				<NativeSelect
					v-model="category"
					data-testid="value-category"
					:items="[
						{ value: '', label: t('valuation.allCategories') },
						...categories.map((c) => ({
							value: `=${c ?? ''}`,
							label: categoryName(c),
						})),
					]"
				/>
			</Field>
			<div class="flex gap-2 sm:ms-auto">
				<!-- Downloads by the browser itself, so no error to show. -->
				<Button
					v-for="f in files"
					:key="f.type"
					as-child
					variant="outline"
					><a
						:href="`/api/v1/spaces/${space.id}/value.${f.type}?${query}`"
						download
						:data-testid="`value-${f.type}`"
						><component
							:is="f.icon"
							class="size-4"
							aria-hidden="true"
						/>{{ t(`projects.${f.type}`) }}</a
					></Button
				>
			</div>
		</div>
		<Alert v-if="error" status="danger">{{ errorText(error) }}</Alert>
		<template v-if="value">
			<dl
				class="grid grid-cols-2 gap-x-6 gap-y-4 border-y border-line py-4 sm:flex sm:gap-x-12"
			>
				<div class="flex flex-col max-sm:col-span-2">
					<dt class="text-sm text-muted">
						{{ t('valuation.total') }}
					</dt>
					<dd class="text-2xl font-semibold">
						<TabularNum
							:text="moneyText(value.total)"
							data-testid="value-total"
						/>
					</dd>
				</div>
				<div class="flex flex-col">
					<dt class="text-sm text-muted">
						{{ t('valuation.articles') }}
					</dt>
					<dd
						class="text-2xl font-semibold"
						data-testid="value-articles"
					>
						{{ value.articles }}
					</dd>
				</div>
				<div class="flex flex-col items-start">
					<dt class="text-sm text-muted">
						{{ t('valuation.unpriced') }}
					</dt>
					<dd class="text-2xl font-semibold">
						<button
							v-if="value.unpriced || unpriced"
							type="button"
							class="min-w-11 text-start underline max-sm:min-h-11"
							:aria-pressed="unpriced"
							:aria-label="
								t('valuation.unpricedShow', value.unpriced)
							"
							data-testid="value-unpriced"
							@click="unpriced = !unpriced"
						>
							{{ value.unpriced }}</button><span
							v-else
							data-testid="value-unpriced"
							>0</span
						>
					</dd>
				</div>
			</dl>
			<Alert v-if="unpriced" status="info" data-testid="value-only"
				>{{ t('valuation.unpricedOnly') }}
				<template #actions
					><Button
						variant="outline"
						size="sm"
						data-testid="value-all"
						@click="unpriced = false"
						>{{ t('valuation.showAll') }}</Button
					></template
				></Alert
			>
			<p v-if="!lines.length" class="text-muted" data-testid="value-none">
				{{
					t(unpriced ? 'valuation.unpricedNone' : 'valuation.nothing')
				}}
			</p>
			<DataTable
				v-else
				:data="lines"
				:columns="columns"
				:caption="t('valuation.tab')"
				:get-row-id="lineId"
				:classes="cards"
				data-testid="value-lines"
			>
				<template #cell-name="{ row }"
					><button
						type="button"
						class="text-start font-semibold underline max-sm:min-h-11"
						data-testid="value-product"
						@click="opened = row"
					>
						{{ row.name }}
					</button></template
				>
				<template #cell-stock="{ row }"
					><TabularNum
						:text="
							formatQuantity(
								Number(row.quantity),
								row.baseUnit,
								locale
							)
						"
				/></template>
				<template #cell-price="{ row }"
					><TabularNum
						:text="
							row.averagePrice == null
								? '–'
								: priceText(row.averagePrice, row.baseUnit)
						"
				/></template>
				<template #cell-value="{ row }"
					><TabularNum
						:text="row.value == null ? '–' : moneyText(row.value)"
				/></template>
			</DataTable>
			<Button
				v-if="hasNextPage"
				variant="outline"
				class="self-center"
				:loading="isFetchingNextPage"
				data-testid="value-more"
				@click="fetchNextPage()"
				>{{ t('projects.more') }}</Button
			>
			<p class="text-sm text-muted">
				{{
					[
						t('valuation.hint'),
						locationId && t('valuation.locationHint'),
						day && t('valuation.dayHint'),
					]
						.filter(Boolean)
						.join(' ')
				}}
			</p>
			<section
				v-if="!category && !unpriced && value.byCategory.length"
				class="flex min-w-0 flex-col gap-3"
			>
				<h3 class="text-base font-semibold">
					{{ t('valuation.byCategory') }}
				</h3>
				<DataTable
					:data="value.byCategory"
					:columns="categoryColumns"
					:caption="t('valuation.byCategory')"
					:get-row-id="categoryId"
					data-testid="value-categories"
				>
					<template #cell-articles="{ row }"
						><TabularNum :text="String(row.articles)"
					/></template>
					<template #cell-value="{ row }"
						><TabularNum
							:text="
								row.value == null ? '–' : moneyText(row.value)
							"
					/></template>
				</DataTable>
			</section>
		</template>
		<PriceDialog
			v-if="opened"
			:space-id="space.id"
			:product="{
				id: opened.productId,
				name: opened.name,
				baseUnit: opened.baseUnit,
			}"
			:can-edit="space.role.value === 'manager'"
			@close="opened = undefined"
		/>
	</div>
</template>
