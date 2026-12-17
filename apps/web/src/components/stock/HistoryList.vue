<script setup lang="ts">
	import { computed, ref, watch } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useQuery } from '@tanstack/vue-query';
	import { formatQuantity } from '@wirestock/client';
	import { Alert, NativeSelect } from '@wirecore/wirelayer-vue';
	import { gql } from '../../lib/graphql';
	import {
		locationLabel,
		movementsQuery,
		type LocationRow,
	} from '../../lib/stock';

	const props = defineProps<{
		spaceId: string;
		locations: LocationRow[];
		/// The signed-in user, to label their own bookings.
		meId?: string;
	}>();
	const { t, locale } = useI18n();

	const productId = ref('');
	const locationId = ref('');
	const userId = ref('');

	const { data, error } = useQuery({
		queryKey: computed(() => [
			'movements',
			props.spaceId,
			productId.value,
			locationId.value,
			userId.value,
		]),
		queryFn: () =>
			gql(movementsQuery, {
				spaceId: props.spaceId,
				productId: productId.value || undefined,
				locationId: locationId.value || undefined,
				userId: userId.value || undefined,
			}),
	});
	const movements = computed(() => data.value?.movements ?? []);

	// The filter options come from what the unfiltered history showed so far.
	const seen = ref(new Map<string, string>());
	const users = ref(new Set<string>());
	watch(movements, (list) => {
		for (const m of list) {
			if (m.product) seen.value.set(m.product.id, m.product.name);
			users.value.add(m.userId);
		}
	});
	const person = (id: string) =>
		id === props.meId ? t('history.you') : id.slice(0, 8);
	const withAll = (items: { value: string; label: string }[]) => [
		{ value: '', label: t('history.any') },
		...items,
	];
</script>

<template>
	<div class="flex flex-col gap-3">
		<div class="flex flex-wrap gap-2">
			<NativeSelect
				v-model="productId"
				data-testid="filter-product"
				:items="
					withAll(
						[...seen].map(([value, label]) => ({ value, label }))
					)
				"
			/>
			<NativeSelect
				v-model="locationId"
				data-testid="filter-location"
				:items="
					withAll(
						locations.map((l) => ({
							value: l.id,
							label: locationLabel(l),
						}))
					)
				"
			/>
			<NativeSelect
				v-model="userId"
				data-testid="filter-user"
				:items="
					withAll(
						[...users].map((v) => ({ value: v, label: person(v) }))
					)
				"
			/>
		</div>
		<Alert v-if="error" status="danger">{{ t('errors.generic') }}</Alert>
		<p v-else-if="data && !movements.length">{{ t('history.empty') }}</p>
		<ul class="flex flex-col divide-y">
			<li v-for="m in movements" :key="m.id" class="py-2">
				<p>
					<span class="font-semibold">{{
						t(`history.types.${m.type}`)
					}}</span>
					<template v-if="m.product">
						· {{ m.product.name }}</template
					>
					<template v-if="m.movedLocation">
						· {{ m.movedLocation.name }}
					</template>
					<template v-if="m.quantity && m.product">
						·
						{{
							formatQuantity(
								Number(m.quantity),
								m.product.baseUnit,
								locale
							)
						}}
					</template>
				</p>
				<p class="text-sm opacity-70">
					<template v-if="m.fromLocation">{{
						m.fromLocation.name
					}}</template>
					<template v-if="m.fromLocation && m.toLocation">
						→
					</template>
					<template v-if="m.toLocation">{{
						m.toLocation.name
					}}</template>
					· {{ new Date(m.occurredAt).toLocaleString(locale) }} ·
					{{ person(m.userId) }}
					<template v-if="m.note"> · {{ m.note }}</template>
				</p>
			</li>
		</ul>
	</div>
</template>
