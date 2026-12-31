<script setup lang="ts">
	import { computed } from 'vue';
	import { useQuery, useQueryClient } from '@tanstack/vue-query';
	import type { CountLine } from '../../lib/counts';
	import { devicesQuery, isText, MAX_SERIALS } from '../../lib/devices';
	import { gql } from '../../lib/graphql';
	import ReturnButton from '../stock/ReturnButton.vue';

	/// The devices of a counted line that somebody still has on paper, with
	/// their return.
	const props = defineProps<{
		spaceId: string;
		line: CountLine;
		/// The count still takes in what happened before it.
		open: boolean;
	}>();
	const queryClient = useQueryClient();
	const codes = computed(() =>
		props.line.rows.flatMap((r) =>
			r.lot?.kind === 'serial' && Number(r.counted) > 0
				? [r.lot.code]
				: []
		)
	);
	const { data } = useQuery({
		// Under the stock, so a booking refreshes it.
		queryKey: computed(() => [
			'stock',
			props.spaceId,
			'devices',
			'counted',
			props.line.product.id,
			codes.value,
		]),
		queryFn: () =>
			gql(devicesQuery, {
				spaceId: props.spaceId,
				productId: props.line.product.id,
				codes: codes.value.slice(0, MAX_SERIALS),
				take: MAX_SERIALS,
			}),
		enabled: () => codes.value.length > 0,
	});
	const issued = computed(() =>
		(data.value?.devices.devices ?? []).filter((d) => d.status === 'issued')
	);
	const reload = () =>
		queryClient.invalidateQueries({ queryKey: ['counts'] });
</script>

<template>
	<div
		v-if="issued.length"
		class="flex max-w-60 flex-col items-end gap-1 text-end text-[13px]"
		data-testid="count-issued"
	>
		<span v-for="d in issued" :key="d.lot.id" class="wrap-anywhere">{{
			isText(d, spaceId, data!.devices.spaces)
		}}</span>
		<!-- It was back when it was counted, so the count has it. -->
		<ReturnButton
			:issued="issued.flatMap((d) => d.assignment ?? [])"
			:location-id="line.location.id"
			:occurred-at="open ? line.entries[0]?.countedAt : undefined"
			@returned="reload"
		/>
	</div>
</template>
