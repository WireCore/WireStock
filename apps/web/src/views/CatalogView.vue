<script setup lang="ts">
	import { computed, inject, ref } from 'vue';
	import ProductEditor from '../components/catalog/ProductEditor.vue';
	import ProductList from '../components/catalog/ProductList.vue';
	import type { ProductRow } from '../lib/catalog';
	import { canBook } from '../lib/stock';
	import { spaceKey } from './space/context';

	// The role is the effective one: a read-only space counts as viewer.
	const space = inject(spaceKey)!;
	const selected = ref<ProductRow | null>(null);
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
		/>
	</div>
</template>
