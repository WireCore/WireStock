<script setup lang="ts">
	// Tabular digits only: Schibsted Grotesk's tnum also gives , . : figure
	// width, so "1,5" would read "1 , 5". normal-nums undoes an inherited tnum
	// (e.g. a DataTable end column).
	defineProps<{ text: string }>();
</script>

<template>
	<span class="normal-nums"
		><template v-for="(part, i) in text.split(/(\d+)/)" :key="i"
			><span v-if="i % 2" class="ws-num">{{ part }}</span
			><template v-else>{{ part }}</template></template
		></span
	>
</template>
