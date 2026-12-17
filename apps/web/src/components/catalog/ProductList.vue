<script setup lang="ts">
	import { computed, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useQuery } from '@tanstack/vue-query';
	import { Alert, Field, Input } from '@wirecore/wirelayer-vue';
	import { catalogQuery, type ProductRow } from '../../lib/catalog';
	import { gql } from '../../lib/graphql';

	const props = defineProps<{ spaceId: string; selected: string | null }>();
	defineEmits<{ select: [product: ProductRow] }>();
	const { t } = useI18n();

	const search = ref('');
	const { data, error } = useQuery({
		queryKey: computed(() => ['catalog', props.spaceId, search.value]),
		queryFn: () =>
			gql(catalogQuery, {
				spaceId: props.spaceId,
				search: search.value || null,
			}),
	});
	const products = computed(() => data.value?.products ?? []);
</script>

<template>
	<div class="flex flex-col gap-2">
		<Field :label="t('catalog.search')"
			><Input v-model="search" data-testid="catalog-search"
		/></Field>
		<Alert v-if="error" status="danger">{{ t('errors.generic') }}</Alert>
		<p v-else-if="data && !products.length">{{ t('catalog.none') }}</p>
		<ul class="flex flex-col gap-1">
			<li v-for="p in products" :key="p.id">
				<button
					type="button"
					class="flex w-full items-center gap-2 rounded border p-2 text-left"
					:class="{ 'border-primary': p.id === selected }"
					@click="$emit('select', p)"
				>
					<img
						v-if="p.imageUrl"
						:src="p.imageUrl"
						alt=""
						class="size-10 rounded object-cover"
					/>
					<span>{{ p.name }}</span>
					<span class="text-sm opacity-70">{{
						p.manufacturer ?? ''
					}}</span>
				</button>
			</li>
		</ul>
	</div>
</template>
