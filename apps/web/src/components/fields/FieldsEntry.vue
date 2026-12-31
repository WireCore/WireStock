<script setup lang="ts">
	import { useI18n } from 'vue-i18n';
	import { RouterLink } from 'vue-router';
	import { ListPlus } from '@lucide/vue';
	import { Button } from '@wirecore/wirelayer-vue';

	/// The way to the custom fields, through a space of their catalog.
	defineProps<{ spaceId: string }>();
	const { t } = useI18n();
</script>

<template>
	<section class="ws-touch flex flex-col items-start gap-3">
		<h2 class="text-base font-semibold">{{ t('customFields.title') }}</h2>
		<p class="text-sm text-muted">{{ t('customFields.entryText') }}</p>
		<Button as-child variant="outline" :leading-icon="ListPlus"
			><RouterLink
				:to="{ name: 'space-fields', params: { id: spaceId } }"
				data-testid="custom-fields"
				>{{ t('customFields.manage') }}</RouterLink
			></Button
		>
	</section>
</template>
