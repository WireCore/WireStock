<script setup lang="ts">
	import { computed, ref, watch } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useQuery, useQueryClient } from '@tanstack/vue-query';
	import { Package, PackagePlus, Search } from '@lucide/vue';
	import { Alert, Button, EmptyState, Input } from '@wirecore/wirelayer-vue';
	import FieldFilterBar from './FieldFilter.vue';
	import {
		catalogQuery,
		type FieldFilter,
		type ProductRow,
	} from '../../lib/catalog';
	import { customFieldsQuery } from '../../lib/customFields';
	import { errorText } from '../../lib/errorText';
	import { gql, type GqlError } from '../../lib/graphql';

	const props = defineProps<{
		spaceId: string;
		selected: string | null;
		/// Offers "receive" in the empty state.
		canReceive: boolean;
	}>();
	defineEmits<{ select: [product: ProductRow]; receive: [] }>();
	const { t } = useI18n();

	const queryClient = useQueryClient();

	const { data: defined } = useQuery({
		queryKey: computed(() => ['customFields', props.spaceId]),
		queryFn: () => gql(customFieldsQuery, { spaceId: props.spaceId }),
	});
	const fields = computed(() => defined.value?.customFields ?? []);
	const filter = ref<FieldFilter>();

	/// One more is asked for, to know whether there are more.
	const SHOWN = 50;
	const search = ref('');
	const { data, error } = useQuery({
		queryKey: computed(() => [
			'catalog',
			props.spaceId,
			search.value,
			filter.value ?? null,
			SHOWN + 1,
		]),
		queryFn: () =>
			gql(catalogQuery, {
				spaceId: props.spaceId,
				search: search.value || null,
				take: SHOWN + 1,
				...(filter.value && { customField: filter.value }),
			}),
	});
	// The field was deleted meanwhile: without it the filter is off.
	watch(error, (e) => {
		if ((e as GqlError | null)?.reason === 'FIELD_GONE')
			void queryClient.invalidateQueries({ queryKey: ['customFields'] });
	});
	const products = computed(() => data.value?.products.slice(0, SHOWN) ?? []);
	const more = computed(() => (data.value?.products.length ?? 0) > SHOWN);
</script>

<template>
	<EmptyState
		v-if="data && !products.length && !search && !filter"
		variant="dashed"
		:icon="Package"
		:heading-level="2"
		:title="t('catalog.none')"
		:description="t('catalog.emptyText')"
		class="lg:col-span-2"
	>
		<template v-if="canReceive" #actions>
			<Button
				:leading-icon="PackagePlus"
				data-testid="empty-receive"
				@click="$emit('receive')"
				>{{ t('stock.title.receive') }}</Button
			>
		</template>
	</EmptyState>
	<div v-else class="flex min-w-0 flex-col gap-3">
		<Input
			v-model="search"
			type="search"
			:leading-icon="Search"
			:placeholder="t('catalog.search')"
			:aria-label="t('catalog.search')"
			data-testid="catalog-search"
		/>
		<FieldFilterBar
			v-if="fields.length"
			v-model="filter"
			:fields="fields"
		/>
		<Alert v-if="error" status="danger">{{ errorText(error) }}</Alert>
		<p v-else-if="data && !products.length" class="text-muted">
			{{ t('stock.noMatch') }}
		</p>
		<p v-if="more" class="text-sm text-muted" data-testid="catalog-more">
			{{ t('catalog.more', { n: SHOWN }) }}
		</p>
		<ul class="flex flex-col gap-1">
			<li v-for="p in products" :key="p.id">
				<button
					type="button"
					class="flex w-full items-center gap-3 rounded-lg p-2 text-left hover:bg-bg-2"
					:class="{ 'bg-bg-2': p.id === selected }"
					:aria-pressed="p.id === selected"
					@click="$emit('select', p)"
				>
					<img
						v-if="p.imageUrl"
						:src="p.imageUrl"
						alt=""
						class="size-10 rounded-lg object-cover"
					/>
					<span v-else class="ws-tile" aria-hidden="true"
						><Package class="size-5"
					/></span>
					<span class="flex min-w-0 flex-col">
						<span class="truncate font-semibold">{{ p.name }}</span>
						<span v-if="p.category" class="text-sm text-muted">{{
							p.category
						}}</span>
					</span>
				</button>
			</li>
		</ul>
	</div>
</template>
