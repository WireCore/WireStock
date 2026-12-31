<script setup lang="ts">
	import { computed, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { keepPreviousData, useQuery } from '@tanstack/vue-query';
	import { PackagePlus, Search } from '@lucide/vue';
	import {
		Alert,
		Button,
		Dialog,
		DialogContent,
		Input,
	} from '@wirecore/wirelayer-vue';
	import { catalogQuery } from '../../lib/catalog';
	import { useDebounced } from '../../lib/debounced';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import type { DraftLine } from '../../lib/orders';
	import PickList from '../catalog/PickList.vue';

	/// An article of the catalog for an order.
	const props = defineProps<{
		spaceId: string;
		/// The products the order has already.
		listed: string[];
	}>();
	const emit = defineEmits<{ pick: [line: DraftLine]; cancel: [] }>();
	const { t } = useI18n();

	const search = ref('');
	const term = useDebounced(search);
	const { data, error } = useQuery({
		queryKey: computed(() => ['catalog', props.spaceId, term.value]),
		queryFn: () =>
			gql(catalogQuery, {
				spaceId: props.spaceId,
				search: term.value || null,
			}),
		placeholderData: keepPreviousData,
	});
	const products = computed(() =>
		(data.value?.products ?? []).filter((p) => !props.listed.includes(p.id))
	);
	function pick(id: string) {
		const p = products.value.find((p) => p.id === id);
		if (p)
			emit('pick', {
				productId: p.id,
				name: p.name,
				baseUnit: p.baseUnit,
				units: p.units,
				gone: false,
				on: true,
				text: '',
				unitId: '',
			});
	}
</script>

<template>
	<Dialog :open="true" @update:open="(open) => !open && emit('cancel')">
		<DialogContent
			:title="t('orders.addArticle')"
			:icon="PackagePlus"
			class="ws-touch"
			scroll-behavior="inside"
		>
			<div class="flex flex-col gap-4">
				<Input
					v-model="search"
					type="search"
					:leading-icon="Search"
					:placeholder="t('catalog.search')"
					:aria-label="t('catalog.search')"
					data-testid="article-search"
					data-autofocus
				/>
				<Alert v-if="error" status="danger">{{
					errorText(error)
				}}</Alert>
				<p v-else-if="data && !products.length" class="text-muted">
					{{ t('stock.noMatch') }}
				</p>
				<PickList
					:items="
						products.map((p) => ({
							key: p.id,
							name: p.name,
							detail: [p.category, p.baseUnit]
								.filter(Boolean)
								.join(', '),
							imageUrl: p.imageUrl,
						}))
					"
					:label="t('stock.results')"
					@pick="pick"
				/>
			</div>
			<template #footer>
				<Button variant="outline" @click="emit('cancel')">{{
					t('common.cancel')
				}}</Button>
			</template>
		</DialogContent>
	</Dialog>
</template>
