<script setup lang="ts">
	import { computed, nextTick, onMounted, ref, useId, watch } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { newMovementId, parseQuantity } from '@wirestock/client';
	import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
	import {
		Alert,
		Button,
		Field,
		Input,
		NativeSelect,
	} from '@wirecore/wirelayer-vue';
	import BarcodeScanner from '../scan/BarcodeScanner.vue';
	import { lookupCodeQuery } from '../../lib/catalog';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import {
		bookMutation,
		locationLabel,
		productsQuery,
		type LocationRow,
	} from '../../lib/stock';
	import type { BookingKind, StockRow } from './types';

	const props = defineProps<{
		spaceId: string;
		type: BookingKind;
		locations: LocationRow[];
		/// The row a consume/move/adjust/empty acts on.
		item?: StockRow;
		/// Preselected location of a receive.
		locationId?: string | null;
		/// How a receive starts: product search (default) or by code.
		initialMode?: 'search' | 'code';
	}>();
	const emit = defineEmits<{ done: []; cancel: [] }>();
	const { t } = useI18n();
	const queryClient = useQueryClient();

	// Created once per opened dialog and reused on retry, so a double click
	// or a retry books once.
	const movementId = newMovementId();

	const mode = ref<'search' | 'code' | 'name'>(props.initialMode ?? 'search');
	const search = ref('');
	const productId = ref('');
	const code = ref('');
	const productName = ref('');
	const location = ref(props.item?.location.id ?? props.locationId ?? '');
	const toLocation = ref('');
	const quantity = ref(
		props.type === 'adjust' ? (props.item?.quantity ?? '') : ''
	);
	const expiresOn = ref(props.item?.expiresOn ?? '');
	const note = ref('');
	const error = ref('');
	const quantityError = ref(false);
	const scanning = ref(false);
	const scanned = ref<{
		name: string;
		baseUnit: string;
		shelfLifeDays?: number | null;
	} | null>(null);
	const suggestion = ref(false);
	const hidden = ref(false);
	const nameField = ref<HTMLElement>();
	const root = ref<HTMLElement>();
	const titleId = useId();

	// Opened above the grid or below the list: bring it into view.
	onMounted(() => {
		root.value?.scrollIntoView({ block: 'nearest' });
		root.value
			?.querySelector<HTMLElement>(
				'input:not(:disabled), select:not(:disabled)'
			)
			?.focus();
	});

	// What a scanned code is: own product, WCPD suggestion, or unknown.
	async function onScanned(scannedCode: string) {
		scanning.value = false;
		code.value = scannedCode;
		scanned.value = null;
		suggestion.value = false;
		hidden.value = false;
		productName.value = '';
		try {
			const { lookupCode } = await gql(lookupCodeQuery, {
				spaceId: props.spaceId,
				code: scannedCode,
			});
			if (lookupCode.product) {
				// Booking by the code resolves it, so the code stays.
				scanned.value = lookupCode.product;
				if (props.type === 'receive' && !expiresOn.value)
					applyShelfLife(lookupCode.product.shelfLifeDays);
			} else if (lookupCode.existsInCatalog) {
				// The server resolves the code; never create it again.
				hidden.value = true;
			} else {
				if (lookupCode.suggestion) {
					productName.value = lookupCode.suggestion.name;
					suggestion.value = true;
				} else {
					await nextTick();
					nameField.value?.querySelector('input')?.focus();
				}
			}
		} catch (e) {
			error.value = errorText(e);
		}
	}

	const { data: found } = useQuery({
		queryKey: computed(() => ['products', props.spaceId, search.value]),
		queryFn: () =>
			gql(productsQuery, {
				spaceId: props.spaceId,
				search: search.value,
			}),
		enabled: computed(() => mode.value === 'search' && !!search.value),
	});
	const products = computed(() => found.value?.products ?? []);

	function today(plusDays: number): string {
		const d = new Date();
		d.setDate(d.getDate() + plusDays);
		const p = (n: number) => String(n).padStart(2, '0');
		return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
	}
	function applyShelfLife(days: number | null | undefined) {
		if (days != null) expiresOn.value = today(days);
	}
	// Best-before default from the product's shelf life, unless typed.
	watch(productId, (id) => {
		if (props.type === 'receive' && !expiresOn.value)
			applyShelfLife(
				products.value.find((p) => p.id === id)?.shelfLifeDays
			);
	});

	const needsQuantity = computed(() => props.type !== 'empty');
	const unit = computed(
		() =>
			props.item?.product.baseUnit ??
			scanned.value?.baseUnit ??
			products.value.find((p) => p.id === productId.value)?.baseUnit
	);

	// Comma or dot; adjust may count 0, the other bookings need more than 0.
	function submit() {
		quantityError.value = false;
		if (needsQuantity.value) {
			const q = parseQuantity(quantity.value);
			if (q === null || (props.type !== 'adjust' && Number(q) === 0)) {
				quantityError.value = true;
				return;
			}
		}
		book.mutate();
	}

	const book = useMutation({
		mutationFn: () => {
			const product =
				props.type !== 'receive'
					? { productId: props.item!.product.id }
					: mode.value === 'search'
						? { productId: productId.value }
						: mode.value === 'code'
							? {
									code: code.value,
									...(productName.value && {
										productName: productName.value,
									}),
								}
							: { productName: productName.value };
			return gql(bookMutation, {
				input: {
					movementId,
					spaceId: props.spaceId,
					type: props.type,
					...product,
					locationId: location.value,
					// Exactly this row, not every row of the product there.
					...(props.item && { stockItemId: props.item.id }),
					...(props.type === 'move' && {
						toLocationId: toLocation.value,
					}),
					...(needsQuantity.value && {
						quantity: parseQuantity(quantity.value)!,
					}),
					...(expiresOn.value && { expiresOn: expiresOn.value }),
					...(note.value && { note: note.value }),
				},
			});
		},
		onSuccess: async () => {
			await queryClient.invalidateQueries({ queryKey: ['stock'] });
			await queryClient.invalidateQueries({ queryKey: ['movements'] });
			emit('done');
		},
		onError: (e) => (error.value = errorText(e)),
	});

	const locationItems = computed(() => [
		{ value: '', label: '–' },
		...props.locations.map((l) => ({
			value: l.id,
			label: locationLabel(l),
		})),
	]);
</script>

<template>
	<form
		ref="root"
		class="flex flex-col gap-3 rounded border p-3"
		role="dialog"
		:aria-labelledby="titleId"
		@submit.prevent="submit"
	>
		<h2 :id="titleId" class="text-lg font-semibold">
			{{ t(`stock.title.${type}`) }}
			<template v-if="item"> – {{ item.product.name }}</template>
		</h2>
		<Alert v-if="error" status="danger">{{ error }}</Alert>

		<template v-if="type === 'receive'">
			<div class="flex gap-2">
				<Button
					v-for="m in ['search', 'code', 'name'] as const"
					:key="m"
					type="button"
					size="sm"
					:variant="mode === m ? 'primary' : 'secondary'"
					:data-testid="`mode-${m}`"
					@click="mode = m"
					>{{ t(`stock.mode.${m}`) }}</Button
				>
			</div>
			<template v-if="mode === 'search'">
				<Field :label="t('stock.productSearch')"
					><Input v-model="search" data-testid="product-search"
				/></Field>
				<NativeSelect
					v-model="productId"
					data-testid="product"
					:items="[
						{ value: '', label: '–' },
						...products.map((p) => ({
							value: p.id,
							label: p.name,
						})),
					]"
				/>
			</template>
			<template v-else-if="mode === 'code'">
				<Field :label="t('stock.code')"
					><Input v-model="code" required data-testid="code"
				/></Field>
				<Button
					type="button"
					size="sm"
					variant="secondary"
					data-testid="scan"
					@click="scanning = true"
					>{{ t('scan.open') }}</Button
				>
				<BarcodeScanner
					v-if="scanning"
					@detected="onScanned"
					@close="scanning = false"
				/>
				<p v-if="scanned" data-testid="scanned-product">
					{{ scanned.name }}
				</p>
				<p v-if="suggestion">
					{{ t('scan.suggestion', { name: productName }) }}
				</p>
				<p v-if="hidden" data-testid="code-exists">
					{{ t('scan.exists') }}
				</p>
				<div v-if="!hidden" ref="nameField">
					<Field :label="t('stock.nameIfNew')"
						><Input
							v-model="productName"
							data-testid="code-name"
							:disabled="!!scanned"
					/></Field>
				</div>
			</template>
			<Field v-else :label="t('stock.name')"
				><Input
					v-model="productName"
					required
					data-testid="product-name"
			/></Field>
		</template>

		<Field :label="t('stock.location')">
			<NativeSelect
				v-model="location"
				data-testid="location"
				:disabled="type !== 'receive'"
				:items="locationItems"
			/>
		</Field>
		<Field v-if="type === 'move'" :label="t('stock.toLocation')">
			<NativeSelect
				v-model="toLocation"
				data-testid="to-location"
				:items="locationItems"
			/>
		</Field>
		<Field
			v-if="needsQuantity"
			:label="
				unit ? `${t('stock.quantity')} (${unit})` : t('stock.quantity')
			"
		>
			<Input
				v-model="quantity"
				inputmode="decimal"
				required
				data-testid="quantity"
			/>
			<p v-if="quantityError" role="alert" class="text-danger">
				{{ t('stock.quantityInvalid') }}
			</p>
		</Field>
		<Field v-if="type === 'receive'" :label="t('stock.bestBefore')">
			<Input v-model="expiresOn" type="date" data-testid="expires-on" />
		</Field>
		<Field :label="t('stock.note')"><Input v-model="note" /></Field>

		<div class="flex gap-2">
			<Button type="submit" :disabled="book.isPending.value">{{
				t('stock.book')
			}}</Button>
			<Button type="button" variant="secondary" @click="emit('cancel')">{{
				t('common.cancel')
			}}</Button>
		</div>
	</form>
</template>
