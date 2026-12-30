<template>
	<!-- WireLayer's own texts (Close, date fields …) in the app language. -->
	<LocaleProvider :locale="locale">
		<RecipesProvider :recipes="recipes">
			<RouterView />
			<Toaster />
			<ConfirmDialog :classes="{ content: 'ws-touch' }" />
		</RecipesProvider>
	</LocaleProvider>
</template>

<script setup lang="ts">
	import { useI18n } from 'vue-i18n';
	import { RouterView } from 'vue-router';
	import {
		ConfirmDialog,
		LocaleProvider,
		RecipesProvider,
		Toaster,
	} from '@wirecore/wirelayer-vue';

	const { locale } = useI18n();
	// Every dialog has its title in the row of the close button, like the drawer.
	const recipes = { dialog: { defaultVariants: { titleInHeader: true } } };
</script>
