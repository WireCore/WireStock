<script setup lang="ts">
	import { computed, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useQuery } from '@tanstack/vue-query';
	import { formatQuantity } from '@wirestock/client';
	import {
		Alert,
		Badge,
		Button,
		Input,
		NativeSelect,
	} from '@wirecore/wirelayer-vue';
	import { gql } from '../../lib/graphql';
	import { canBook, stockQuery } from '../../lib/stock';
	import type { BookingKind, StockRow } from './types';

	const props = defineProps<{
		spaceId: string;
		locationId: string | null;
		role: string;
	}>();
	const emit = defineEmits<{ book: [type: BookingKind, item: StockRow] }>();
	const { t, locale } = useI18n();

	const search = ref('');
	const expiring = ref(false);
	const sort = ref<'name' | 'expires' | 'changed'>('name');

	const { data, error } = useQuery({
		queryKey: computed(() => [
			'stock',
			props.spaceId,
			props.locationId,
			search.value,
			expiring.value,
			sort.value === 'expires',
		]),
		queryFn: () =>
			gql(stockQuery, {
				spaceId: props.spaceId,
				locationId: props.locationId,
				search: search.value || undefined,
				// "Expiring soon" means within a week.
				expiringWithinDays: expiring.value ? 7 : undefined,
				sort: sort.value === 'expires' ? 'EXPIRES_ON' : 'NAME',
			}),
	});

	const rows = computed(() => {
		const list = [...(data.value?.stock ?? [])];
		// The server has no "changed" order; newest first here.
		if (sort.value === 'changed')
			list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
		return list;
	});
	const quantityText = (r: StockRow) =>
		formatQuantity(Number(r.quantity), r.product.baseUnit, locale.value);
	// A calendar date: UTC, so it never shifts a day.
	const dateText = (iso: string) =>
		new Intl.DateTimeFormat(locale.value, { timeZone: 'UTC' }).format(
			new Date(iso)
		);
</script>

<template>
	<div class="flex flex-col gap-3">
		<div class="flex flex-wrap items-center gap-2">
			<Input
				v-model="search"
				type="search"
				class="min-w-40 flex-1"
				:placeholder="t('stock.search')"
				data-testid="search"
			/>
			<label class="flex items-center gap-1">
				<input
					v-model="expiring"
					type="checkbox"
					data-testid="expiring"
				/>
				{{ t('stock.expiring') }}
			</label>
			<NativeSelect
				v-model="sort"
				:items="[
					{ value: 'name', label: t('stock.sortName') },
					{ value: 'expires', label: t('stock.sortExpires') },
					{ value: 'changed', label: t('stock.sortChanged') },
				]"
			/>
		</div>
		<Alert v-if="error" status="danger">{{ t('errors.generic') }}</Alert>
		<p v-else-if="data && !rows.length">{{ t('stock.none') }}</p>
		<ul class="flex flex-col divide-y">
			<li
				v-for="row in rows"
				:key="row.id"
				class="flex flex-wrap items-center gap-2 py-2"
			>
				<div class="min-w-40 flex-1">
					<p class="font-semibold">{{ row.product.name }}</p>
					<p class="text-sm opacity-70">
						{{ row.location.name }}
						<template v-if="row.expiresOn">
							· {{ t('stock.bestBefore') }}
							{{ dateText(row.expiresOn) }}
						</template>
					</p>
				</div>
				<Badge v-if="row.needsReview" status="warning">{{
					t('stock.needsReview')
				}}</Badge>
				<span class="tabular-nums">{{ quantityText(row) }}</span>
				<div v-if="canBook(role)" class="flex flex-wrap gap-1">
					<Button
						v-for="kind in [
							'consume',
							'move',
							'adjust',
							'empty',
						] as const"
						:key="kind"
						size="sm"
						variant="secondary"
						:data-testid="kind"
						@click="emit('book', kind, row)"
						>{{ t(`stock.${kind}`) }}</Button
					>
				</div>
			</li>
		</ul>
	</div>
</template>
