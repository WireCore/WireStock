<script setup lang="ts">
	import { computed, nextTick, ref, useId } from 'vue';
	import { useI18n } from 'vue-i18n';
	import {
		useInfiniteQuery,
		useMutation,
		useQueryClient,
	} from '@tanstack/vue-query';
	import { ChartLine, Pencil } from '@lucide/vue';
	import { formatQuantity } from '@wirestock/client';
	import {
		Alert,
		Button,
		Dialog,
		DialogContent,
		Field,
		Input,
		toast,
	} from '@wirecore/wirelayer-vue';
	import {
		DataTable,
		type DataTableColumn,
	} from '@wirecore/wirelayer-vue/data-table';
	import { cards } from '../../lib/counts';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import { parsePrice, priceText } from '../../lib/prices';
	import { projectText } from '../../lib/projects';
	import { localDayText } from '../../lib/stock';
	import { vTableRoles } from '../../lib/tableRoles';
	import {
		correctPriceMutation,
		pricesKey,
		productPricesQuery,
		setStartingPriceMutation,
		type PriceStep,
	} from '../../lib/valuation';
	import PriceField from '../suppliers/PriceField.vue';
	import TabularNum from '../TabularNum.vue';

	/// How the average price of a product came about, and where it is set.
	const props = defineProps<{
		spaceId: string;
		product: { id: string; name: string; baseUnit: string };
		canEdit: boolean;
	}>();
	const emit = defineEmits<{ close: [] }>();
	const { t, locale } = useI18n();
	const queryClient = useQueryClient();
	const formId = useId();

	const TAKE = 50;
	const of = { spaceId: props.spaceId, productId: props.product.id };
	const { data, error, hasNextPage, isFetchingNextPage, fetchNextPage } =
		useInfiniteQuery({
			queryKey: pricesKey(props.spaceId, props.product.id),
			queryFn: ({ pageParam }) =>
				gql(productPricesQuery, { ...of, take: TAKE, skip: pageParam }),
			initialPageParam: 0,
			getNextPageParam: (page, _, skip) =>
				page.productPrices.hasMore ? skip + TAKE : null,
		});
	const now = computed(() => data.value?.pages[0]?.productPrices);
	const steps = computed(() =>
		(data.value?.pages ?? []).flatMap((p) => p.productPrices.steps)
	);
	const unit = computed(() => props.product.baseUnit);
	const amount = (quantity: string) =>
		formatQuantity(Number(quantity), unit.value, locale.value);
	const priceOf = (price: string | null | undefined) =>
		price == null ? '–' : priceText(price, unit.value);
	/// Nothing can be set any more.
	const gone = computed(() => {
		const { gone, keptName } = now.value ?? {};
		if (!gone) return '';
		if (gone === 'deleted') return t('valuation.goneDeleted');
		return keptName
			? t('valuation.goneMerged', { name: keptName })
			: t('valuation.goneMergedUnseen');
	});
	const inStock = computed(() => Number(now.value?.stock ?? 0) > 0);

	/// Correcting is asked for; a starting price stands there by itself.
	const correcting = ref(false);
	const starting = computed(
		() =>
			props.canEdit &&
			!gone.value &&
			!!now.value &&
			now.value.averagePrice == null &&
			inStock.value
	);
	const price = ref('');
	const note = ref('');
	const priceInvalid = ref(false);
	const noteMissing = ref(false);
	const form = ref<HTMLFormElement>();
	async function correct() {
		correcting.value = true;
		await nextTick();
		form.value?.querySelector('input')?.focus();
	}
	const save = useMutation({
		mutationFn: async (value: string) => {
			const averagePrice = now.value!.averagePrice;
			if (averagePrice == null)
				await gql(setStartingPriceMutation, { ...of, price: value });
			else
				await gql(correctPriceMutation, {
					...of,
					price: value,
					averagePrice,
					note: note.value.trim(),
				});
		},
		onSuccess: () => {
			toast({
				type: 'success',
				title: t('valuation.priceSaved', { name: props.product.name }),
			});
			correcting.value = false;
			price.value = note.value = '';
		},
		// Also after a refusal: somebody else may have changed the average.
		onSettled: () =>
			queryClient.invalidateQueries({ queryKey: ['movements'] }),
	});
	function submit() {
		if (save.isPending.value) return;
		const value = parsePrice(price.value);
		priceInvalid.value = value === null;
		noteMissing.value = !starting.value && !note.value.trim();
		if (value !== null && !noteMissing.value) save.mutate(value);
	}

	function what(s: PriceStep) {
		if (s.kind === 'receive' && s.order)
			return t('valuation.receipt', { number: s.order.number ?? '' });
		if (s.kind === 'receive' && s.project)
			return t('projects.returnedFrom', { name: projectText(s.project) });
		if (s.kind === 'merge')
			return t('valuation.merged', { name: s.mergedName ?? '' });
		if (s.kind === 'start' || s.kind === 'correction')
			return t(`valuation.kinds.${s.kind}`);
		return t(`history.types.${s.kind}`);
	}
	/// What more there is to say of it.
	const detail = (s: PriceStep) =>
		[
			t('projects.takenBy', {
				date: localDayText(s.at, locale.value),
				name: s.user.name,
			}),
			s.kind === 'consume' &&
				s.project &&
				t('projects.named', { name: projectText(s.project) }),
			s.kind !== 'merge' &&
				s.mergedName &&
				t('valuation.bookedOn', { name: s.mergedName }),
			s.note,
		]
			.filter(Boolean)
			.join(', ');
	function quantityText(s: PriceStep) {
		if (s.quantity == null) return '–';
		return `${Number(s.quantity) > 0 ? '+' : ''}${amount(s.quantity)}`;
	}
	const rowId = (s: PriceStep) => s.id;
	const columns = computed<DataTableColumn<PriceStep>[]>(() => [
		{
			id: 'what',
			header: t('history.type'),
			cellClass: 'max-sm:row-start-1 max-sm:col-span-2 wrap-anywhere',
		},
		...(['quantity', 'price', 'average', 'stock'] as const).map((id) => ({
			id,
			header: t(`valuation.${id}`),
			align: 'end' as const,
			cellClass: `${id === 'quantity' || id === 'price' ? 'max-sm:row-start-2' : 'max-sm:row-start-3'} ${id === 'price' || id === 'stock' ? 'max-sm:col-start-2 max-sm:text-end' : 'max-sm:text-start'} sm:whitespace-nowrap`,
		})),
	]);
	const cell = {
		quantity: quantityText,
		price: (s: PriceStep) => priceOf(s.price),
		average: (s: PriceStep) => priceOf(s.averagePrice),
		stock: (s: PriceStep) => amount(s.stock),
	};
</script>

<template>
	<Dialog :open="true" @update:open="(open) => !open && emit('close')">
		<DialogContent
			:title="product.name"
			:description="t('valuation.historyTitle')"
			:icon="ChartLine"
			size="xl"
			class="ws-touch"
			scroll-behavior="inside"
		>
			<div v-table-roles class="flex min-w-0 flex-col gap-5">
				<Alert v-if="error" status="danger">{{
					errorText(error)
				}}</Alert>
				<template v-if="now">
					<Alert v-if="gone" status="info" data-testid="price-gone">{{
						gone
					}}</Alert>
					<dl
						v-if="now.gone !== 'merged'"
						class="flex flex-wrap gap-x-10 gap-y-3"
					>
						<div class="flex flex-col">
							<dt class="text-sm text-muted">
								{{ t('valuation.average') }}
							</dt>
							<dd class="text-lg font-semibold">
								<TabularNum
									:text="priceOf(now.averagePrice)"
									data-testid="average-price"
								/>
							</dd>
						</div>
						<div class="flex flex-col">
							<dt class="text-sm text-muted">
								{{ t('valuation.stock') }}
							</dt>
							<dd class="text-lg font-semibold">
								<TabularNum :text="amount(now.stock)" />
							</dd>
						</div>
					</dl>
					<Alert
						v-if="save.error.value"
						status="danger"
						data-testid="price-error"
						>{{ errorText(save.error.value) }}</Alert
					>
					<form
						v-if="starting || (correcting && !gone)"
						:id="formId"
						ref="form"
						class="flex flex-col gap-4 border-y border-line py-4"
						novalidate
						data-testid="price-form"
						@submit.prevent="submit"
					>
						<div class="flex flex-col gap-1">
							<h3 class="font-semibold">
								{{
									t(
										starting
											? 'valuation.start'
											: 'valuation.correct'
									)
								}}
							</h3>
							<p class="text-sm text-muted">
								{{
									t(
										starting
											? 'valuation.startText'
											: 'valuation.correctText',
										{ quantity: amount(now.stock) }
									)
								}}
							</p>
						</div>
						<div class="grid gap-4 sm:grid-cols-2">
							<PriceField
								v-model="price"
								:unit="unit"
								required
								:invalid="priceInvalid"
							/>
							<Field
								v-if="!starting"
								:label="t('valuation.reason')"
								:error="
									noteMissing
										? t('valuation.reasonMissing')
										: undefined
								"
								><Input
									v-model="note"
									required
									maxlength="1000"
									data-testid="price-note"
							/></Field>
						</div>
						<div class="flex flex-wrap gap-2">
							<Button
								type="submit"
								:disabled="save.isPending.value"
								data-testid="price-save"
								>{{ t('common.save') }}</Button
							>
							<Button
								v-if="!starting"
								type="button"
								variant="outline"
								@click="correcting = false"
								>{{ t('common.cancel') }}</Button
							>
						</div>
					</form>
					<Button
						v-else-if="canEdit && !gone && now.averagePrice != null"
						variant="outline"
						size="sm"
						class="self-start"
						:leading-icon="Pencil"
						data-testid="price-correct"
						@click="correct"
						>{{ t('valuation.correct') }}</Button
					>
					<p
						v-else-if="!gone && now.averagePrice == null"
						class="text-sm text-muted"
						data-testid="price-none"
					>
						{{ t('valuation.noPrice') }}
					</p>
					<DataTable
						v-if="steps.length"
						:data="steps"
						:columns="columns"
						:caption="t('valuation.historyTitle')"
						:get-row-id="rowId"
						:classes="cards"
						data-testid="price-steps"
					>
						<template #cell-what="{ row }"
							><span class="font-semibold">{{ what(row) }}</span>
							<TabularNum
								class="block text-[13px] text-muted"
								:text="detail(row)"
						/></template>
						<template
							v-for="(textOf, id) in cell"
							#[`cell-${id}`]="{ row }"
							:key="id"
							><span
								class="block text-[13px] text-muted sm:hidden"
								aria-hidden="true"
								>{{ t(`valuation.${id}`) }}</span
							><TabularNum :text="textOf(row)"
						/></template>
					</DataTable>
					<Button
						v-if="hasNextPage"
						variant="outline"
						class="self-center"
						:loading="isFetchingNextPage"
						data-testid="price-more"
						@click="fetchNextPage()"
						>{{ t('projects.more') }}</Button
					>
					<p v-if="steps.length" class="text-sm text-muted">
						{{ t('valuation.historyHint') }}
					</p>
				</template>
			</div>
			<template #footer>
				<Button
					variant="outline"
					data-testid="price-close"
					@click="emit('close')"
					>{{ t('common.close') }}</Button
				>
			</template>
		</DialogContent>
	</Dialog>
</template>
