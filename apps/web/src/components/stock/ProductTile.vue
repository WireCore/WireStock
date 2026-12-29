<script setup lang="ts">
	import { ref, watch } from 'vue';
	import { Package } from '@lucide/vue';

	const props = defineProps<{ imageUrl?: string | null }>();
	// A picture that does not load gives way to the icon.
	const failed = ref(false);
	watch(
		() => props.imageUrl,
		() => (failed.value = false)
	);
</script>

<template>
	<img
		v-if="imageUrl && !failed"
		:src="imageUrl"
		alt=""
		class="size-10 shrink-0 rounded-lg border border-line bg-white object-contain"
		data-testid="product-image"
		@error="failed = true"
	/>
	<span v-else class="ws-tile" aria-hidden="true"
		><Package class="size-5 text-muted"
	/></span>
</template>
