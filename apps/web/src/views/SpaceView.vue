<script setup lang="ts">
	import { computed, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { RouterLink, useRoute } from 'vue-router';
	import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
	import { Alert, Button } from '@wirecore/wirelayer-vue';
	import ShoppingList from '../components/shopping/ShoppingList.vue';
	import LocationTree from '../components/locations/LocationTree.vue';
	import BookingDialog from '../components/stock/BookingDialog.vue';
	import HistoryList from '../components/stock/HistoryList.vue';
	import StockList from '../components/stock/StockList.vue';
	import type { BookingKind, StockRow } from '../components/stock/types';
	import { errorText } from '../lib/errorText';
	import { gql } from '../lib/graphql';
	import { newMovementId } from '@wirestock/client';
	import { addShoppingItemMutation } from '../lib/shopping';
	import { meDocument } from '../lib/me';
	import { spaceQuery } from '../lib/spaces';
	import { canBook, locationsQuery } from '../lib/stock';

	const { t } = useI18n();
	const id = String(useRoute().params.id);
	const queryClient = useQueryClient();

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
	const shopping = computed(
		() => space.value?.modules.includes('shopping') ?? false
	);

	const selected = ref<string | null>(null);
	const tab = ref<'stock' | 'history' | 'shopping'>('stock');
	const booking = ref<{ type: BookingKind; item?: StockRow } | null>(null);

	function open(type: BookingKind, item?: StockRow) {
		booking.value = { type, item };
	}

	// After "empty" succeeded: one tap puts the product on the shopping list.
	const emptied = ref<StockRow['product'] | null>(null);
	const offerError = ref('');
	function done() {
		const b = booking.value;
		emptied.value =
			shopping.value && b?.type === 'empty' && b.item
				? b.item.product
				: null;
		offerError.value = '';
		booking.value = null;
	}
	const addEmptied = useMutation({
		mutationFn: () =>
			gql(addShoppingItemMutation, {
				input: {
					id: newMovementId(),
					spaceId: id,
					productId: emptied.value!.id,
				},
			}),
		onSuccess: async () => {
			emptied.value = null;
			tab.value = 'shopping';
			await queryClient.invalidateQueries({ queryKey: ['shopping', id] });
		},
		onError: (e) => (offerError.value = errorText(e)),
	});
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
						v-if="canBook(role) && !space.readOnlyReason"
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
					<a
						:href="`/api/v1/spaces/${id}/export/stock.csv`"
						class="self-center text-primary underline"
						data-testid="export-stock"
						>{{ t('export.stock') }}</a
					>
					<a
						:href="`/api/v1/spaces/${id}/export/movements.csv`"
						class="self-center text-primary underline"
						data-testid="export-movements"
						>{{ t('export.movements') }}</a
					>
					<RouterLink
						v-if="role === 'manager'"
						:to="{ name: 'space-settings', params: { id } }"
						class="self-center text-primary underline"
						>{{ t('spaces.settings') }}</RouterLink
					>
				</div>
			</div>
			<Alert v-if="space.readOnlyReason" status="warn">{{
				t(
					space.readOnlyReason === 'SUSPENDED'
						? 'wirecloud.readOnlySuspended'
						: 'wirecloud.readOnlyPrivate'
				)
			}}</Alert>
			<BookingDialog
				v-if="booking"
				:key="`${booking.type}:${booking.item?.id ?? 'new'}`"
				:space-id="id"
				:type="booking.type"
				:item="booking.item"
				:location-id="selected"
				:locations="locations"
				@done="done"
				@cancel="booking = null"
			/>
			<Alert v-if="offerError" status="danger">{{ offerError }}</Alert>
			<div
				v-if="emptied"
				class="flex flex-wrap items-center gap-2 rounded border p-3"
			>
				<span>{{ emptied.name }}</span>
				<Button
					data-testid="add-emptied"
					:disabled="addEmptied.isPending.value"
					@click="addEmptied.mutate()"
					>{{ t('shopping.addEmptied') }}</Button
				>
				<Button variant="secondary" @click="emptied = null">{{
					t('common.cancel')
				}}</Button>
			</div>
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
						<Button
							v-if="shopping"
							size="sm"
							:variant="
								tab === 'shopping' ? 'primary' : 'secondary'
							"
							data-testid="tab-shopping"
							@click="tab = 'shopping'"
							>{{ t('shopping.tab') }}</Button
						>
					</div>
					<StockList
						v-if="tab === 'stock'"
						:space-id="id"
						:location-id="selected"
						:role="role"
						@book="open"
					/>
					<ShoppingList
						v-else-if="tab === 'shopping'"
						:space-id="id"
						:role="role"
						:locations="locations"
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
