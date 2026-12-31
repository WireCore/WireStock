<script setup lang="ts">
	import { computed, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { keepPreviousData, useQuery } from '@tanstack/vue-query';
	import { PackageMinus, Search } from '@lucide/vue';
	import { formatQuantity } from '@wirestock/client';
	import {
		Alert,
		Button,
		Dialog,
		DialogContent,
		Field,
		Input,
	} from '@wirecore/wirelayer-vue';
	import { useDebounced } from '../../lib/debounced';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import { bestBefore, dayText, lotLabel } from '../../lib/lots';
	import {
		locationLabel,
		stockQuery,
		type LocationRow,
	} from '../../lib/stock';
	import PickList from '../catalog/PickList.vue';
	import type { StockRow } from '../stock/types';

	/// Finds what to withdraw; the dialog of the withdrawal follows.
	const props = defineProps<{
		spaceId: string;
		spaceName: string;
		locations: LocationRow[];
	}>();
	const emit = defineEmits<{ pick: [row: StockRow]; cancel: [] }>();
	const { t, locale } = useI18n();

	const SHOWN = 50;
	const search = ref('');
	const term = useDebounced(search);
	const { data, error } = useQuery({
		queryKey: computed(() => ['stock', props.spaceId, 'take', term.value]),
		queryFn: () =>
			gql(stockQuery, {
				spaceId: props.spaceId,
				search: term.value || null,
			}),
		placeholderData: keepPreviousData,
	});
	const rows = computed(() =>
		(data.value?.stock ?? []).filter((r) => Number(r.quantity) > 0)
	);
	function detail(row: StockRow) {
		const place = props.locations.find((l) => l.id === row.location.id);
		const until = bestBefore(row);
		return [
			place ? locationLabel(place) : row.location.name,
			lotLabel(row),
			until && t('stock.bestBeforeDate', { date: dayText(until) }),
			row.openedOn && t('stock.opened', { date: dayText(row.openedOn) }),
			formatQuantity(
				Number(row.quantity),
				row.product.baseUnit,
				locale.value
			),
		]
			.filter(Boolean)
			.join(', ');
	}
</script>

<template>
	<Dialog :open="true" @update:open="(open) => !open && emit('cancel')">
		<DialogContent
			:title="t('projects.take')"
			:description="t('projects.takeFrom', { name: spaceName })"
			:icon="PackageMinus"
			size="lg"
			class="ws-touch"
			scroll-behavior="inside"
		>
			<div class="flex flex-col gap-3">
				<Alert v-if="error" status="danger">{{
					errorText(error)
				}}</Alert>
				<Field :label="t('projects.takeSearch')"
					><Input
						v-model="search"
						type="search"
						:leading-icon="Search"
						autocomplete="off"
						data-autofocus
						data-testid="take-search"
				/></Field>
				<PickList
					v-if="rows.length"
					class="-mx-2"
					:label="t('stock.tab')"
					:items="
						rows.slice(0, SHOWN).map((r) => ({
							key: r.id,
							name: r.product.name,
							detail: detail(r),
						}))
					"
					@pick="
						(key) =>
							emit(
								'pick',
								rows.find((r) => r.id === key)!
							)
					"
				/>
				<p v-if="rows.length > SHOWN" class="text-[13px] text-muted">
					{{ t('projects.takeFirst', { n: SHOWN }) }}
				</p>
				<p
					v-else-if="data && !rows.length"
					class="text-sm text-muted"
					data-testid="take-none"
				>
					{{ t(term ? 'projects.takeNone' : 'projects.takeEmpty') }}
				</p>
			</div>
			<template #footer>
				<Button variant="outline" @click="emit('cancel')">{{
					t('common.cancel')
				}}</Button>
			</template>
		</DialogContent>
	</Dialog>
</template>
