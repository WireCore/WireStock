<script setup lang="ts">
	import { useI18n } from 'vue-i18n';
	import { RouterLink, useRoute } from 'vue-router';
	import { segmentedControl } from '@wirecore/wirelayer-recipes';

	/// Between the orders and the suppliers: links in the look of a
	/// SegmentedControl, whose items are radio buttons.
	defineProps<{ spaceId: string }>();
	const { t } = useI18n();
	const route = useRoute();
	const ui = segmentedControl();
	const pages = ['space-orders', 'space-suppliers'] as const;
</script>

<template>
	<nav :aria-label="t('orders.pages')" :class="ui.base()">
		<RouterLink
			v-for="name in pages"
			:key="name"
			:to="{ name, params: { id: spaceId } }"
			:class="
				ui.item({
					class: 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fg max-sm:h-11',
				})
			"
			:data-state="route.name === name ? 'checked' : undefined"
			:aria-current="route.name === name ? 'page' : undefined"
			>{{
				t(name === 'space-orders' ? 'orders.tab' : 'suppliers.title')
			}}</RouterLink
		>
	</nav>
</template>
