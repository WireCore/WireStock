<script setup lang="ts">
	import { computed, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useQuery } from '@tanstack/vue-query';
	import { ChartLine } from '@lucide/vue';
	import { Alert, Button } from '@wirecore/wirelayer-vue';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import { priceText } from '../../lib/prices';
	import { localDayText } from '../../lib/stock';
	import { pricesKey, productPricesQuery } from '../../lib/valuation';
	import TabularNum from '../TabularNum.vue';
	import PriceDialog from '../valuation/PriceDialog.vue';

	/// What the product cost, in this space.
	const props = defineProps<{
		spaceId: string;
		product: { id: string; name: string; baseUnit: string };
		canEdit: boolean;
	}>();
	const { t, locale } = useI18n();
	const { data, error } = useQuery({
		queryKey: [...pricesKey(props.spaceId, props.product.id), 'last'],
		queryFn: () =>
			gql(productPricesQuery, {
				spaceId: props.spaceId,
				productId: props.product.id,
				take: 1,
			}),
	});
	const prices = computed(() => data.value?.productPrices);
	const last = computed(() => prices.value?.lastPurchase);
	const priceOf = (price: string | null | undefined) =>
		price == null ? '–' : priceText(price, props.product.baseUnit);
	const open = ref(false);
</script>

<template>
	<section
		class="flex min-w-0 flex-col gap-3.5"
		:aria-label="t('valuation.tab')"
		data-testid="product-prices"
	>
		<h3 class="text-base font-semibold">{{ t('valuation.tab') }}</h3>
		<Alert v-if="error" status="danger">{{ errorText(error) }}</Alert>
		<dl v-if="prices" class="grid gap-4 sm:grid-cols-2">
			<div class="flex min-w-0 flex-col">
				<dt class="text-sm text-muted">
					{{ t('valuation.lastPurchase') }}
				</dt>
				<dd class="font-semibold">
					<TabularNum
						:text="priceOf(last?.price)"
						data-testid="last-purchase"
					/>
				</dd>
				<dd class="text-[13px] text-muted">
					{{
						last
							? t('valuation.lastPurchaseText', {
									date: localDayText(last.at, locale),
								})
							: t('valuation.lastPurchaseNone')
					}}
				</dd>
			</div>
			<div class="flex min-w-0 flex-col">
				<dt class="text-sm text-muted">{{ t('valuation.average') }}</dt>
				<dd class="font-semibold">
					<TabularNum :text="priceOf(prices.averagePrice)" />
				</dd>
			</div>
		</dl>
		<Button
			type="button"
			variant="outline"
			size="sm"
			class="self-start"
			:leading-icon="ChartLine"
			data-testid="price-history"
			@click="open = true"
			>{{ t('valuation.history') }}</Button
		>
	</section>
	<PriceDialog
		v-if="open"
		:space-id="spaceId"
		:product="product"
		:can-edit="canEdit"
		@close="open = false"
	/>
</template>
