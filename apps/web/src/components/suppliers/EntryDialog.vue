<script setup lang="ts">
	import { computed, ref, useId } from 'vue';
	import { useI18n } from 'vue-i18n';
	import {
		keepPreviousData,
		useMutation,
		useQuery,
		useQueryClient,
	} from '@tanstack/vue-query';
	import { Search, Truck } from '@lucide/vue';
	import {
		Alert,
		Button,
		confirm,
		Dialog,
		DialogContent,
		Field,
		Input,
		NumberInput,
		toast,
	} from '@wirecore/wirelayer-vue';
	import { catalogQuery } from '../../lib/catalog';
	import { useDebounced } from '../../lib/debounced';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import { parsePrice, typedPrice } from '../../lib/prices';
	import {
		removeSupplierProductMutation,
		setSupplierProductMutation,
		SUPPLIER_KEYS,
		supplierProductsQuery,
		suppliersQuery,
		type SupplierEntry,
	} from '../../lib/suppliers';
	import PickList from '../catalog/PickList.vue';
	import PriceField from './PriceField.vue';

	/// A product at a supplier: assigns it, or changes the entry there is. The one
	/// of the two that is not given is searched for.
	const props = defineProps<{
		spaceId: string;
		supplier?: SupplierEntry['supplier'];
		product?: SupplierEntry['product'];
		entry?: SupplierEntry;
		/// The person sees and sets prices.
		prices: boolean;
	}>();
	const emit = defineEmits<{ done: []; cancel: [] }>();
	const { t, locale } = useI18n();
	const queryClient = useQueryClient();
	const formId = useId();

	const supplier = ref(props.supplier);
	const product = ref(props.product);
	const both = computed(() => !!supplier.value && !!product.value);
	const entry = ref(props.entry);
	const orderNumber = ref('');
	const price = ref('');
	const leadTimeDays = ref<number | null>(null);
	const priceInvalid = ref(false);
	function show() {
		orderNumber.value = entry.value?.orderNumber ?? '';
		price.value = typedPrice(entry.value?.price);
		leadTimeDays.value = entry.value?.leadTimeDays ?? null;
	}
	show();

	const search = ref('');
	const term = useDebounced(search);
	const { data: products, error: productsError } = useQuery({
		queryKey: computed(() => ['catalog', props.spaceId, term.value]),
		queryFn: () =>
			gql(catalogQuery, {
				spaceId: props.spaceId,
				search: term.value || null,
			}),
		enabled: () => !product.value,
		placeholderData: keepPreviousData,
	});
	const { data: suppliers, error: suppliersError } = useQuery({
		queryKey: computed(() => [
			'suppliers',
			props.spaceId,
			'pick',
			term.value,
		]),
		queryFn: () =>
			gql(suppliersQuery, {
				spaceId: props.spaceId,
				search: term.value || null,
			}),
		enabled: () => !supplier.value,
		placeholderData: keepPreviousData,
	});
	const items = computed(() =>
		props.supplier
			? products.value?.products.map((p) => ({
					key: p.id,
					name: p.name,
					detail: [p.category, p.baseUnit].filter(Boolean).join(', '),
					imageUrl: p.imageUrl,
				}))
			: suppliers.value?.suppliers.suppliers.map((s) => ({
					key: s.id,
					name: s.name,
					detail: s.customerNumber,
				}))
	);
	const picking = ref(false);
	const pickError = ref('');
	/// Assigned already: its values are shown, never overwritten unseen.
	async function pick(key: string) {
		if (picking.value) return;
		const next = {
			supplier:
				supplier.value ??
				suppliers.value?.suppliers.suppliers.find((s) => s.id === key),
			product:
				product.value ??
				products.value?.products.find((p) => p.id === key),
		};
		if (!next.supplier || !next.product) return;
		picking.value = true;
		pickError.value = '';
		try {
			const { supplierProducts } = await gql(supplierProductsQuery, {
				spaceId: props.spaceId,
				productId: next.product.id,
				take: 200,
			});
			entry.value = supplierProducts.entries.find(
				(e) => e.supplier.id === next.supplier!.id
			);
			show();
			supplier.value = next.supplier;
			product.value = next.product;
		} catch (e) {
			pickError.value = errorText(e);
		} finally {
			picking.value = false;
		}
	}

	async function finish() {
		for (const key of SUPPLIER_KEYS)
			await queryClient.invalidateQueries({ queryKey: [key] });
		emit('done');
	}
	const pair = () => ({
		supplierId: supplier.value!.id,
		productId: product.value!.id,
	});
	const save = useMutation({
		mutationFn: () =>
			gql(setSupplierProductMutation, {
				spaceId: props.spaceId,
				input: {
					...pair(),
					orderNumber: orderNumber.value.trim() || null,
					leadTimeDays: leadTimeDays.value,
					...(props.prices && { price: parsePrice(price.value) }),
				},
			}),
		onSuccess: async () => {
			toast({
				type: 'success',
				title: t(
					entry.value ? 'suppliers.saved' : 'suppliers.assigned',
					{ name: product.value!.name }
				),
			});
			await finish();
		},
	});
	const remove = useMutation({
		mutationFn: () =>
			gql(removeSupplierProductMutation, {
				spaceId: props.spaceId,
				...pair(),
			}),
		onSuccess: finish,
	});
	async function confirmRemove() {
		const ok = await confirm({
			title: t('suppliers.unassignTitle', {
				product: product.value!.name,
				supplier: supplier.value!.name,
			}),
			description: t('suppliers.unassignText'),
			status: 'danger',
			confirmLabel: t('suppliers.unassign'),
			cancelLabel: t('common.cancel'),
		});
		if (ok) remove.mutate();
	}
	const busy = computed(() => save.isPending.value || remove.isPending.value);
	function submit() {
		if (!both.value || busy.value) return;
		priceInvalid.value =
			props.prices &&
			!!price.value.trim() &&
			parsePrice(price.value) === null;
		if (!priceInvalid.value) save.mutate();
	}
	const error = computed(() => {
		const e =
			save.error.value ??
			remove.error.value ??
			productsError.value ??
			suppliersError.value;
		return pickError.value || (e ? errorText(e) : '');
	});
	defineExpose({
		dirty: () =>
			orderNumber.value !== (entry.value?.orderNumber ?? '') ||
			price.value !== typedPrice(entry.value?.price) ||
			leadTimeDays.value !== (entry.value?.leadTimeDays ?? null),
	});
</script>

<template>
	<Dialog :open="true" @update:open="(open) => !open && emit('cancel')">
		<DialogContent
			:title="
				entry
					? t('suppliers.entryTitle')
					: t(
							props.supplier
								? 'suppliers.assign'
								: 'suppliers.assignSupplier'
						)
			"
			:icon="Truck"
			size="lg"
			class="ws-touch"
			scroll-behavior="inside"
		>
			<form
				:id="formId"
				class="flex flex-col gap-4"
				novalidate
				data-testid="entry-form"
				@submit.prevent="submit"
			>
				<Alert v-if="error" status="danger" data-testid="entry-error">{{
					error
				}}</Alert>
				<template v-if="!both">
					<Input
						v-model="search"
						type="search"
						:leading-icon="Search"
						:placeholder="
							t(
								props.supplier
									? 'catalog.search'
									: 'suppliers.search'
							)
						"
						:aria-label="
							t(
								props.supplier
									? 'catalog.search'
									: 'suppliers.search'
							)
						"
						autocomplete="off"
						data-autofocus
						data-testid="entry-search"
						@keydown.enter.prevent
					/>
					<p v-if="items && !items.length" class="text-sm text-muted">
						{{
							t(
								!props.supplier && !term
									? 'suppliers.noneYet'
									: 'stock.noMatch'
							)
						}}
					</p>
					<PickList
						:items="items ?? []"
						:label="t('stock.results')"
						@pick="pick"
					/>
				</template>
				<template v-else>
					<div
						class="flex flex-col rounded-lg border border-line px-3 py-2 wrap-anywhere"
						data-testid="entry-pair"
					>
						<span class="font-semibold">{{ product!.name }}</span>
						<span class="text-[13px] text-muted">{{
							supplier!.name
						}}</span>
					</div>
					<Field :label="t('suppliers.orderNumber')" optional
						><Input
							v-model="orderNumber"
							maxlength="255"
							autocomplete="off"
							data-autofocus
							data-testid="order-number"
					/></Field>
					<PriceField
						v-if="prices"
						v-model="price"
						:unit="product!.baseUnit"
						:invalid="priceInvalid"
						@update:model-value="priceInvalid = false"
					/>
					<Field
						:label="t('suppliers.leadTime')"
						optional
						:helper-text="
							supplier!.leadTimeDays == null
								? undefined
								: t('suppliers.leadTimeUsual', {
										days: t(
											'suppliers.days',
											supplier!.leadTimeDays
										),
									})
						"
						><NumberInput
							v-model="leadTimeDays"
							:min="0"
							:max="365"
							:allow-negative="false"
							:allow-decimal="false"
							:suffix="t('catalog.days')"
							:locale="locale"
							class="ws-num"
							:classes="{ button: 'max-sm:w-11' }"
							data-testid="entry-lead-time"
					/></Field>
				</template>
			</form>
			<template #footer>
				<Button
					v-if="entry"
					variant="text"
					color="danger"
					class="me-auto"
					:disabled="busy"
					data-testid="entry-remove"
					@click="confirmRemove"
					>{{ t('suppliers.unassign') }}</Button
				>
				<Button variant="outline" @click="emit('cancel')">{{
					t('common.cancel')
				}}</Button>
				<Button
					type="submit"
					:form="formId"
					:disabled="!both || busy"
					data-testid="entry-save"
					>{{
						t(entry ? 'common.save' : 'suppliers.assignAction')
					}}</Button
				>
			</template>
		</DialogContent>
	</Dialog>
</template>
