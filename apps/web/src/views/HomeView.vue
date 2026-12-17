<script setup lang="ts">
	import { useI18n } from 'vue-i18n';

	const { t } = useI18n();
</script>

<template>
	<section class="p-6">
		<h1 class="mb-2 text-2xl font-semibold">{{ t('home.title') }}</h1>
		<p>{{ t('home.text') }}</p>
	</section>
</template>
