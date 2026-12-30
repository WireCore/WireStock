<script setup lang="ts">
	import { computed, inject, onMounted, ref } from 'vue';
	import ProductEditor from '../components/catalog/ProductEditor.vue';
	import ProductList from '../components/catalog/ProductList.vue';
	import { catalogProductQuery, type ProductRow } from '../lib/catalog';
	import { gql } from '../lib/graphql';
	import { canBook } from '../lib/stock';
	import { spaceKey } from './space/context';

	const props = defineProps<{
		/// The product to open at first.
		productId?: string;
	}>();
	// The role is the effective one: a read-only space counts as viewer.
	const space = inject(spaceKey)!;
	const selected = ref<ProductRow | null>(null);
	onMounted(async () => {
		if (!props.productId) return;
		// Gone meanwhile: the list without it.
		const found = await gql(catalogProductQuery, {
			spaceId: space.id,
			id: props.productId,
		}).catch(() => null);
		if (found) selected.value ??= found.product;
	});
	const canEdit = computed(() => space.role.value === 'manager');
</script>

<template>
	<div class="grid grid-cols-1 gap-7 lg:grid-cols-[18rem_minmax(0,1fr)]">
		<ProductList
			:space-id="space.id"
			:selected="selected?.id ?? null"
			:can-receive="canBook(space.role.value)"
			@select="selected = $event"
			@receive="space.book('receive')"
		/>
		<ProductEditor
			v-if="selected"
			:key="selected.id"
			:space-id="space.id"
			:product="selected"
			:can-edit="canEdit"
			:space-name="space.name.value"
			:modules="space.modules.value"
			:locations="space.locations.value"
			@done="selected = null"
			@label="space.printLabels('product', [selected.id])"
		/>
	</div>
</template>
