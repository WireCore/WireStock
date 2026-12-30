<script setup lang="ts">
	import { computed } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { expiryState } from '@wirestock/client';
	import { Badge } from '@wirecore/wirelayer-vue';
	import { dayText } from '../../lib/lots';
	import TabularNum from '../TabularNum.vue';

	/// A best-before date, marked when it is past or within `warnDays`.
	const props = defineProps<{
		date: string;
		today: string;
		warnDays: number;
	}>();
	const { t } = useI18n();
	const state = computed(() =>
		expiryState(props.date, props.today, props.warnDays)
	);
</script>

<template>
	<Badge
		v-if="state === 'expired' || state === 'soon'"
		:variant="state === 'expired' ? 'danger' : 'warn'"
		><TabularNum :text="dayText(date)" />
		<span class="sr-only"
			>({{ t(`stock.expiryState.${state}`) }})</span
		></Badge
	>
	<TabularNum v-else :text="dayText(date)" />
</template>
