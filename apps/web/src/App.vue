<template>
	<!-- WireLayer's own texts (Close, date fields …) in the app language. -->
	<LocaleProvider :locale="locale">
		<RouterView />
		<Toaster />
		<ConfirmDialog />
	</LocaleProvider>
</template>

<script setup lang="ts">
	import { useI18n } from 'vue-i18n';
	import { RouterView } from 'vue-router';
	import {
		ConfirmDialog,
		LocaleProvider,
		Toaster,
	} from '@wirecore/wirelayer-vue';

	const { locale } = useI18n();
</script>
