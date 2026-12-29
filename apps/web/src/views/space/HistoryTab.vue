<script setup lang="ts">
	import { inject } from 'vue';
	import { useQuery } from '@tanstack/vue-query';
	import HistoryList from '../../components/stock/HistoryList.vue';
	import { gql } from '../../lib/graphql';
	import { meDocument } from '../../lib/me';
	import { spaceKey } from './context';

	const space = inject(spaceKey)!;
	const { data: me } = useQuery({
		queryKey: ['me'],
		queryFn: () => gql(meDocument),
	});
</script>

<template>
	<HistoryList
		:space-id="space.id"
		:locations="space.locations.value"
		:me-id="me?.me.id"
		:units="space.modules.value.includes('units')"
	/>
</template>
