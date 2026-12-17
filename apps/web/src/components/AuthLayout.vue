<script setup lang="ts">
	import { Card } from '@wirecore/wirelayer-vue';

	defineProps<{ title: string; subtitle: string }>();
</script>

<template>
	<main class="mx-auto flex min-h-screen max-w-md items-center p-6">
		<Card :title="title" :subtitle="subtitle" title-tag="h2" class="w-full">
			<slot />
			<template #footer><slot name="footer" /></template>
		</Card>
	</main>
</template>
