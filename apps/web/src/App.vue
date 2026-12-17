<script setup lang="ts">
	import { ref } from 'vue';
	import { Button, Card } from '@wirecore/wirelayer-vue';
	import { formatQuantity } from '@wirestock/client';

	const quantity = ref(2);
</script>

<template>
	<main class="mx-auto max-w-md p-6">
		<h1 class="mb-4 text-2xl font-semibold">WireStock</h1>
		<Card title="Stock" title-tag="h2">
			<p>{{ formatQuantity(quantity, 'Stück', 'de-DE') }}</p>
			<Button @click="quantity += 1">Add one</Button>
		</Card>
	</main>
</template>
