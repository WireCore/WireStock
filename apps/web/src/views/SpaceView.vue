<script setup lang="ts">
	import { computed, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { RouterLink, useRoute } from 'vue-router';
	import { useQuery } from '@tanstack/vue-query';
	import { Alert, Button } from '@wirecore/wirelayer-vue';
	import LocationTree from '../components/locations/LocationTree.vue';
	import BookingDialog from '../components/stock/BookingDialog.vue';
	import HistoryList from '../components/stock/HistoryList.vue';
	import StockList from '../components/stock/StockList.vue';
	import type { BookingKind, StockRow } from '../components/stock/types';
	import { gql } from '../lib/graphql';
	import { meDocument } from '../lib/me';
	import { spaceQuery } from '../lib/spaces';
	import { canBook, locationsQuery } from '../lib/stock';

	const { t } = useI18n();
	const id = String(useRoute().params.id);

	const { data, error } = useQuery({
		queryKey: ['space', id],
		queryFn: () => gql(spaceQuery, { id }),
	});
	const { data: locationData } = useQuery({
		queryKey: ['locations', id],
		queryFn: () => gql(locationsQuery, { spaceId: id }),
	});
	const { data: me } = useQuery({
		queryKey: ['me'],
		queryFn: () => gql(meDocument),
	});
	const space = computed(() => data.value?.space);
	const role = computed(() => space.value?.myRole ?? 'viewer');
	const locations = computed(() => locationData.value?.locations ?? []);

	const selected = ref<string | null>(null);
	const tab = ref<'stock' | 'history'>('stock');
	const booking = ref<{ type: BookingKind; item?: StockRow } | null>(null);

	function open(type: BookingKind, item?: StockRow) {
		booking.value = { type, item };
	}
</script>

<template>
	<section class="flex flex-col gap-4 p-4 md:p-6">
		<Alert v-if="error || (data && !space)" status="danger">{{
			t('errors.NOT_FOUND')
		}}</Alert>
		<template v-else-if="space">
			<div class="flex flex-wrap items-center justify-between gap-2">
				<h1 class="text-2xl font-semibold">{{ space.name }}</h1>
				<div class="flex flex-wrap gap-2">
					<Button
						v-if="canBook(role)"
						data-testid="book-receive"
						@click="open('receive')"
						>{{ t('stock.title.receive') }}</Button
					>
					<RouterLink
						:to="{ name: 'catalog', params: { id } }"
						class="self-center text-primary underline"
						data-testid="catalog-link"
						>{{ t('catalog.open') }}</RouterLink
					>
					<RouterLink
						v-if="role === 'manager'"
						:to="{ name: 'space-settings', params: { id } }"
						class="self-center text-primary underline"
						>{{ t('spaces.settings') }}</RouterLink
					>
				</div>
			</div>
			<BookingDialog
				v-if="booking"
				:key="`${booking.type}:${booking.item?.id ?? 'new'}`"
				:space-id="id"
				:type="booking.type"
				:item="booking.item"
				:location-id="selected"
				:locations="locations"
				@done="booking = null"
				@cancel="booking = null"
			/>
			<div class="grid gap-4 md:grid-cols-[16rem_1fr]">
				<LocationTree
					:space-id="id"
					:locations="locations"
					:role="role"
					:selected="selected"
					@select="selected = $event"
				/>
				<div class="flex flex-col gap-3">
					<div class="flex gap-2">
						<Button
							size="sm"
							:variant="tab === 'stock' ? 'primary' : 'secondary'"
							@click="tab = 'stock'"
							>{{ t('stock.tab') }}</Button
						>
						<Button
							size="sm"
							:variant="
								tab === 'history' ? 'primary' : 'secondary'
							"
							@click="tab = 'history'"
							>{{ t('history.tab') }}</Button
						>
					</div>
					<StockList
						v-if="tab === 'stock'"
						:space-id="id"
						:location-id="selected"
						:role="role"
						@book="open"
					/>
					<HistoryList
						v-else
						:space-id="id"
						:locations="locations"
						:me-id="me?.me.id"
					/>
				</div>
			</div>
		</template>
	</section>
</template>
