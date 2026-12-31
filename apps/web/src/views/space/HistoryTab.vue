<script setup lang="ts">
	import { computed, inject } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useRoute, useRouter } from 'vue-router';
	import { useQuery } from '@tanstack/vue-query';
	import {
		SegmentedControl,
		SegmentedControlItem,
	} from '@wirecore/wirelayer-vue';
	import AuditList from '../../components/audit/AuditList.vue';
	import HistoryList from '../../components/stock/HistoryList.vue';
	import { gql } from '../../lib/graphql';
	import { meDocument } from '../../lib/me';
	import { spaceKey } from './context';

	const { t } = useI18n();
	const route = useRoute();
	const router = useRouter();
	const space = inject(spaceKey)!;
	const { data: me } = useQuery({
		queryKey: ['me'],
		queryFn: () => gql(meDocument),
	});
	const view = computed({
		get: () =>
			space.manager.value && route.query.view === 'changes'
				? 'changes'
				: 'bookings',
		set: (value) =>
			void router.replace({
				// The filters of the bookings are there again afterwards.
				query: {
					...route.query,
					view: value === 'changes' ? value : undefined,
				},
			}),
	});
</script>

<template>
	<div class="flex flex-col gap-5">
		<SegmentedControl
			v-if="space.manager.value"
			v-model="view"
			required
			class="self-start"
			:label="t('audit.view')"
		>
			<SegmentedControlItem
				value="bookings"
				:label="t('audit.bookings')"
				class="max-sm:min-h-11"
				data-testid="view-bookings"
			/>
			<SegmentedControlItem
				value="changes"
				:label="t('audit.tab')"
				class="max-sm:min-h-11"
				data-testid="view-changes"
			/>
		</SegmentedControl>
		<AuditList
			v-if="view === 'changes'"
			:space-id="space.id"
			:me-id="me?.me.id"
		/>
		<HistoryList
			v-else
			:space-id="space.id"
			:locations="space.locations.value"
			:me-id="me?.me.id"
			:units="space.modules.value.includes('units')"
			:projects="space.projects.value"
		/>
	</div>
</template>
