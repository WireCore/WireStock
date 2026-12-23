<script setup lang="ts">
	import { computed, ref, useId, watch } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { Check, Package, Search } from '@lucide/vue';
	import {
		formatQuantity,
		newMovementId,
		parseQuantity,
		todayIso,
	} from '@wirestock/client';
	import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
	import {
		Alert,
		Button,
		DatePicker,
		Drawer,
		DrawerContent,
		Field,
		Input,
		NativeSelect,
		SegmentedControl,
		SegmentedControlItem,
	} from '@wirecore/wirelayer-vue';
	import BarcodeScanner from '../scan/BarcodeScanner.vue';
	import TabularNum from '../TabularNum.vue';
	import { lookupCodeQuery } from '../../lib/catalog';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import {
		bookMutation,
		locationLabel,
		productsQuery,
		stockTotalsQuery,
		type LocationRow,
	} from '../../lib/stock';

	const props = defineProps<{
		spaceId: string;
		locations: LocationRow[];
		/// Preselected location.
		locationId?: string | null;
		/// How it starts: product search (default) or by code with the camera.
		initialMode?: 'search' | 'code';
	}>();
	const emit = defineEmits<{ done: []; cancel: [] }>();
	const { t, locale } = useI18n();
	const queryClient = useQueryClient();
	const formId = useId();

	// Created once per opened drawer and reused on retry, so a double click
	// or a retry books once.
	const movementId = newMovementId();

	const mode = ref<'search' | 'code' | 'name'>(props.initialMode ?? 'search');
	const search = ref('');
	const productId = ref('');
	const code = ref('');
	const productName = ref('');
	const location = ref(props.locationId ?? '');
	const quantity = ref('');
	const expiresOn = ref<string | null>(null);
	// The date came from the product's shelf life (helper text).
	const suggested = ref(false);
	const note = ref('');
	const error = ref('');
	const quantityError = ref(false);
	// What the looked-up code is: own product, WCPD suggestion, hidden or unknown.
	const scanned = ref<{
		name: string;
		baseUnit: string;
		shelfLifeDays?: number | null;
	} | null>(null);
	const lookup = ref<'found' | 'exists' | 'unknown' | null>(null);
	// The code the lookup result belongs to.
	let looked = '';

	async function lookUp(value: string) {
		code.value = value;
		looked = value;
		scanned.value = null;
		lookup.value = null;
		productName.value = '';
		error.value = '';
		try {
			const { lookupCode } = await gql(lookupCodeQuery, {
				spaceId: props.spaceId,
				code: value,
			});
			if (lookupCode.product) {
				// Booking by the code resolves it, so the code stays.
				scanned.value = lookupCode.product;
				applyShelfLife(lookupCode.product.shelfLifeDays);
			} else if (lookupCode.existsInCatalog) {
				// The server resolves the code; never create it again.
				lookup.value = 'exists';
			} else if (lookupCode.suggestion) {
				productName.value = lookupCode.suggestion.name;
				lookup.value = 'found';
			} else {
				lookup.value = 'unknown';
			}
		} catch (e) {
			error.value = errorText(e);
		}
	}
	// An edited code no longer matches the shown result: forget it.
	watch(code, (value) => {
		if (value === looked) return;
		looked = '';
		scanned.value = null;
		lookup.value = null;
		productName.value = '';
		clearSuggestion();
	});

	const searching = computed(() => mode.value === 'search' && !!search.value);
	const { data: found } = useQuery({
		queryKey: computed(() => ['products', props.spaceId, search.value]),
		queryFn: () =>
			gql(productsQuery, {
				spaceId: props.spaceId,
				search: search.value,
			}),
		enabled: searching,
	});
	const { data: totals } = useQuery({
		queryKey: computed(() => [
			'stock',
			props.spaceId,
			'totals',
			search.value,
		]),
		queryFn: () =>
			gql(stockTotalsQuery, {
				spaceId: props.spaceId,
				search: search.value,
			}),
		enabled: searching,
	});
	const products = computed(() => found.value?.products ?? []);
	// Nothing in the own catalog; a barcode can still be looked up.
	const noMatch = computed(
		() => searching.value && !!found.value && !products.value.length
	);
	const searchCode = computed(() => {
		const clean = search.value.replace(/\s+/g, '');
		return /^\d{8,14}$/.test(clean) ? clean : '';
	});
	function lookUpSearch() {
		mode.value = 'code';
		void lookUp(searchCode.value);
	}
	const productLine = (p: (typeof products.value)[number]) => {
		const total = totals.value?.stockTotals.find(
			(s) => s.product.id === p.id
		);
		// Nothing while the totals load or failed, never a wrong "not in stock".
		const stock = !totals.value
			? undefined
			: total
				? t('stock.onHand', {
						quantity: formatQuantity(
							Number(total.quantity),
							p.baseUnit,
							locale.value
						),
					})
				: t('stock.notInStock');
		return [p.category, stock].filter(Boolean).join(', ');
	};

	function applyShelfLife(days: number | null | undefined) {
		if (days == null || (expiresOn.value && !suggested.value)) return;
		const d = new Date();
		d.setDate(d.getDate() + days);
		expiresOn.value = todayIso(d);
		suggested.value = true;
	}
	// Best-before default from the product's shelf life, unless typed.
	watch(productId, (id) =>
		applyShelfLife(products.value.find((p) => p.id === id)?.shelfLifeDays)
	);
	function clearSuggestion() {
		if (suggested.value) expiresOn.value = null;
		suggested.value = false;
	}
	// A new search hides the chosen product: choose again.
	watch(search, () => {
		productId.value = '';
		clearSuggestion();
	});
	function setExpiresOn(value: string | null) {
		expiresOn.value = value;
		suggested.value = false;
	}

	const unit = computed(() =>
		mode.value === 'search'
			? products.value.find((p) => p.id === productId.value)?.baseUnit
			: mode.value === 'code'
				? scanned.value?.baseUnit
				: undefined
	);

	// Comma or dot, more than 0. A typed code is looked up first; an unknown
	// one waits for its name.
	async function submit() {
		quantityError.value = false;
		const q = parseQuantity(quantity.value);
		if (q === null || Number(q) === 0) {
			quantityError.value = true;
			return;
		}
		if (mode.value === 'code' && code.value && code.value !== looked) {
			await lookUp(code.value);
			if (error.value || lookup.value === 'unknown') return;
		}
		book.mutate(q);
	}

	const book = useMutation({
		mutationFn: (q: string) => {
			const product =
				mode.value === 'search'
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
					type: 'receive',
					...product,
					locationId: location.value,
					quantity: q,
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
	<Drawer :open="true" @update:open="(open) => !open && emit('cancel')">
		<DrawerContent :title="t('stock.title.receive')" placement="right">
			<form
				:id="formId"
				class="flex flex-col gap-4"
				novalidate
				@submit.prevent="submit"
			>
				<Alert
					v-if="error"
					status="danger"
					:title="t('stock.bookFailed')"
					>{{ error }}</Alert
				>
				<SegmentedControl
					v-model="mode"
					required
					:label="t('stock.findBy')"
					class="w-full"
				>
					<SegmentedControlItem
						v-for="m in ['search', 'code', 'name'] as const"
						:key="m"
						:value="m"
						class="flex-1 justify-center"
						:data-testid="`mode-${m}`"
						>{{ t(`stock.mode.${m}`) }}</SegmentedControlItem
					>
				</SegmentedControl>

				<template v-if="mode === 'search'">
					<Field :label="t('stock.productSearch')"
						><Input
							v-model="search"
							type="search"
							:leading-icon="Search"
							data-testid="product-search"
							data-autofocus
					/></Field>
					<ul v-if="products.length" class="flex flex-col gap-0.5">
						<li v-for="p in products" :key="p.id">
							<button
								type="button"
								class="flex min-h-14 w-full items-center gap-3 rounded-lg px-2.5 py-1.5 text-left text-sm hover:bg-line"
								:class="{ 'bg-line': productId === p.id }"
								:aria-pressed="productId === p.id"
								data-testid="product-option"
								@click="productId = p.id"
							>
								<span class="ws-tile"
									><Package
										class="size-5 text-muted"
										aria-hidden="true"
								/></span>
								<span class="flex flex-1 flex-col">
									<span class="font-semibold">{{
										p.name
									}}</span>
									<TabularNum
										class="text-[13px] text-muted"
										:text="productLine(p)"
									/>
								</span>
								<Check
									v-if="productId === p.id"
									class="size-5"
									aria-hidden="true"
								/>
							</button>
						</li>
					</ul>
					<Alert
						v-else-if="noMatch"
						status="info"
						:title="t('stock.noMatchTitle')"
						data-testid="search-none"
						>{{
							searchCode
								? t('stock.noMatchCode')
								: t('stock.noMatch')
						}}
						<template v-if="searchCode" #actions>
							<Button
								type="button"
								variant="outline"
								size="sm"
								data-testid="search-lookup"
								@click="lookUpSearch"
								>{{ t('stock.lookUpCode') }}</Button
							>
						</template>
					</Alert>
				</template>

				<template v-else-if="mode === 'code'">
					<BarcodeScanner @detected="lookUp" />
					<div class="flex items-end gap-2">
						<Field :label="t('stock.code')" class="min-w-0 flex-1"
							><Input
								v-model="code"
								mono
								data-testid="code"
								data-autofocus
								@keydown.enter.prevent="code && lookUp(code)"
						/></Field>
						<Button
							type="button"
							variant="outline"
							:disabled="!code"
							data-testid="code-use"
							@click="lookUp(code)"
							>{{ t('scan.use') }}</Button
						>
					</div>
					<div
						v-if="scanned"
						class="flex min-h-14 items-center gap-3 rounded-lg bg-line px-2.5 py-1.5 text-sm"
						data-testid="scanned-product"
					>
						<span class="ws-tile"
							><Package
								class="size-5 text-muted"
								aria-hidden="true"
						/></span>
						<span class="flex flex-1 flex-col">
							<span class="font-semibold">{{
								scanned.name
							}}</span>
							<span class="text-[13px] text-muted">{{
								t('stock.fromCatalog')
							}}</span>
						</span>
						<Check class="size-5" aria-hidden="true" />
					</div>
					<Alert
						v-else-if="lookup"
						status="info"
						:title="t(`scan.${lookup}Title`)"
						:data-testid="`code-${lookup}`"
						>{{
							lookup === 'found'
								? t('scan.suggestion', { name: productName })
								: t(`scan.${lookup}`)
						}}</Alert
					>
					<Field
						v-if="lookup === 'found' || lookup === 'unknown'"
						:label="t('stock.name')"
						><Input v-model="productName" data-testid="code-name"
					/></Field>
				</template>

				<Field
					v-else
					:label="t('stock.name')"
					:helper-text="t('stock.createdOnBook')"
					><Input
						v-model="productName"
						required
						data-testid="product-name"
						data-autofocus
				/></Field>

				<div class="grid grid-cols-2 gap-3">
					<Field :label="t('stock.location')">
						<NativeSelect
							v-model="location"
							data-testid="location"
							:items="locationItems"
						/>
					</Field>
					<Field
						:label="t('stock.quantity')"
						:error="
							quantityError
								? t('stock.quantityInvalid')
								: undefined
						"
					>
						<Input
							v-model="quantity"
							inputmode="decimal"
							required
							:suffix="unit"
							data-testid="quantity"
						/>
					</Field>
				</div>
				<Field
					:label="t('stock.bestBefore')"
					:helper-text="
						suggested && expiresOn
							? t('stock.shelfLifeHint')
							: undefined
					"
				>
					<DatePicker
						:model-value="expiresOn"
						:locale="locale"
						clearable
						@update:model-value="setExpiresOn"
					/>
				</Field>
				<Field :label="t('stock.note')" optional
					><Input v-model="note" data-testid="note"
				/></Field>
			</form>
			<template #footer>
				<Button variant="outline" @click="emit('cancel')">{{
					t('common.cancel')
				}}</Button>
				<Button
					type="submit"
					:form="formId"
					:disabled="book.isPending.value"
					data-testid="book-submit"
					>{{ t('stock.book') }}</Button
				>
			</template>
		</DrawerContent>
	</Drawer>
</template>
