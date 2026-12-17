<script setup lang="ts">
	import { computed, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { RouterLink, useRoute } from 'vue-router';
	import { useQuery } from '@tanstack/vue-query';
	import { Alert } from '@wirecore/wirelayer-vue';
	import ProductEditor from '../components/catalog/ProductEditor.vue';
	import ProductList from '../components/catalog/ProductList.vue';
	import type { ProductRow } from '../lib/catalog';
	import { gql } from '../lib/graphql';
	import { spaceQuery } from '../lib/spaces';

	const { t } = useI18n();
	const id = String(useRoute().params.id);
	const { data, error } = useQuery({
		queryKey: ['space', id],
		queryFn: () => gql(spaceQuery, { id }),
	});
	const space = computed(() => data.value?.space);
	const selected = ref<ProductRow | null>(null);
</script>

<template>
	<section class="flex flex-col gap-4 p-4 md:p-6">
		<Alert v-if="error || (data && !space)" status="danger">{{
			t('errors.NOT_FOUND')
		}}</Alert>
		<template v-else-if="space">
			<div class="flex flex-wrap items-center justify-between gap-2">
				<h1 class="text-2xl font-semibold">{{ t('catalog.title') }}</h1>
				<div class="flex flex-wrap gap-4">
					<a
						:href="`/api/v1/spaces/${id}/export/products.csv`"
						class="self-center text-primary underline"
						data-testid="export-products"
						>{{ t('export.products') }}</a
					>
					<RouterLink
						:to="{ name: 'space', params: { id } }"
						class="text-primary underline"
						>{{ space.name }}</RouterLink
					>
				</div>
			</div>
			<div class="grid gap-4 md:grid-cols-2">
				<ProductList
					:space-id="id"
					:selected="selected?.id ?? null"
					@select="selected = $event"
				/>
				<ProductEditor
					v-if="selected"
					:key="selected.id"
					:space-id="id"
					:product="selected"
					:can-edit="space.myRole === 'manager'"
					@done="selected = null"
				/>
			</div>
		</template>
	</section>
</template>
