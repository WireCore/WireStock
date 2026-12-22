<script setup lang="ts">
	import { inject } from 'vue';
	import ShoppingList from '../../components/shopping/ShoppingList.vue';
	import { spaceKey } from './context';

	const space = inject(spaceKey)!;
</script>

<template>
	<ShoppingList
		:space-id="space.id"
		:role="space.role.value"
		:locations="space.locations.value"
	/>
</template>
