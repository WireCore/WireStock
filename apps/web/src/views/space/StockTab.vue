<script setup lang="ts">
	import { inject } from 'vue';
	import StockList from '../../components/stock/StockList.vue';
	import { spaceKey } from './context';

	const space = inject(spaceKey)!;
</script>

<template>
	<StockList
		:space-id="space.id"
		:location-id="null"
		:role="space.role.value"
		:expiry="space.modules.value.includes('expiry')"
		:shopping="space.modules.value.includes('shopping')"
		:serials="space.modules.value.includes('serials')"
		:locations="space.locations.value"
		:space-name="space.name.value"
		@book="space.book"
		@labels="(ids) => space.printLabels('product', ids)"
	/>
</template>
