<script setup lang="ts">
	import { inject } from 'vue';
	import ShoppingList from '../../components/shopping/ShoppingList.vue';
	import { spaceKey } from './context';

	const space = inject(spaceKey)!;
</script>

<template>
	<ShoppingList
		:space-id="space.id"
		:space-name="space.name.value"
		:role="space.role.value"
		:units="space.modules.value.includes('units')"
		:min-stock="space.modules.value.includes('minStock')"
		:locations="space.locations.value"
	/>
</template>
