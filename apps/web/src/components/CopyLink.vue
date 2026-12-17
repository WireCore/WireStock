<script setup lang="ts">
	import { CopyButton, Input } from '@wirecore/wirelayer-vue';

	// The readonly field is the fallback where the Clipboard API is missing.
	defineProps<{ link: string; testid?: string; label?: string }>();
</script>

<template>
	<div class="flex items-center gap-2">
		<Input
			readonly
			:model-value="link"
			:aria-label="label"
			:data-testid="testid"
			class="w-full"
			@focus="($event.target as HTMLInputElement).select()"
		/>
		<CopyButton :value="link" :label="label" />
	</div>
</template>
