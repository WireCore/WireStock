<script setup lang="ts">
	import { computed, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useRoute } from 'vue-router';
	import { useQuery } from '@tanstack/vue-query';
	import { Alert } from '@wirecore/wirelayer-vue';
	import ProductEditor from '../components/catalog/ProductEditor.vue';
	import ProductList from '../components/catalog/ProductList.vue';
	import type { ProductRow } from '../lib/catalog';
	import { gql } from '../lib/graphql';
	import { effectiveRole, spaceQuery } from '../lib/spaces';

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
	<section class="flex flex-col gap-4">
		<Alert v-if="error || (data && !space)" status="danger">{{
			t('errors.NOT_FOUND')
		}}</Alert>
		<template v-else-if="space">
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
					:can-edit="effectiveRole(space) === 'manager'"
					@done="selected = null"
				/>
			</div>
		</template>
	</section>
</template>
