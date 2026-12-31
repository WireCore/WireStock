<script setup lang="ts">
	import { computed, nextTick, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
	import { FileText, Plus, ShoppingCart } from '@lucide/vue';
	import {
		formatQuantity,
		newMovementId,
		parseQuantity,
		toBaseQuantity,
	} from '@wirestock/client';
	import {
		Alert,
		Badge,
		Button,
		Checkbox,
		confirm,
		DatePicker,
		Field,
		Input,
		NativeSelect,
		toast,
	} from '@wirecore/wirelayer-vue';
	import {
		DataTable,
		type DataTableColumn,
	} from '@wirecore/wirelayer-vue/data-table';
	import { errorText } from '../../lib/errorText';
	import { gql, type GqlError } from '../../lib/graphql';
	import { dayText } from '../../lib/lots';
	import {
		askShoppingList,
		createOrderMutation,
		lineCents,
		moneyText,
		orderKeys,
		pdfLink,
		savedDraft,
		supplierOffer,
		updateOrderMutation,
		type DraftLine,
		type Order,
		type SavedDraft,
		type SavedOrder,
	} from '../../lib/orders';
	import { priceText } from '../../lib/prices';
	import { locationLabel, type LocationRow } from '../../lib/stock';
	import { suppliersQuery } from '../../lib/suppliers';
	import { vTableRoles } from '../../lib/tableRoles';
	import TabularNum from '../TabularNum.vue';
	import AddArticleDialog from './AddArticleDialog.vue';

	/// One order while it is written: a new one, or with `order` a saved draft.
	const props = defineProps<{
		spaceId: string;
		supplier: { id: string; name: string; gone?: boolean };
		order?: Order;
		/// The person sees prices.
		prices: boolean;
		/// The space has the module `units`.
		units: boolean;
		shopping: boolean;
		locations: LocationRow[];
	}>();
	const emit = defineEmits<{ saved: [order: SavedOrder] }>();
	const lines = defineModel<DraftLine[]>('lines', { required: true });
	const { t, locale } = useI18n();
	const queryClient = useQueryClient();

	const supplierId = ref(props.supplier.id);
	const deliveryOn = ref<string | null>(props.order?.deliveryOn ?? null);
	const locationId = ref(props.order?.location?.id ?? '');
	const note = ref(props.order?.note ?? '');
	/// Goes up when somebody else saved: the next save goes over it.
	const revision = ref(props.order?.revision ?? 0);

	/// shortcut: the first 200 by name, a search once catalogs have more.
	const { data: supplierData } = useQuery({
		queryKey: ['suppliers', props.spaceId, 'choose'],
		queryFn: () =>
			gql(suppliersQuery, { spaceId: props.spaceId, take: 200 }),
		enabled: () => !!props.order,
	});
	const suppliers = computed(() => {
		const all = supplierData.value?.suppliers.suppliers ?? [];
		return [
			// The present one may be deleted.
			...(all.some((s) => s.id === props.supplier.id)
				? []
				: [props.supplier]),
			...all,
		].map((s) => ({ value: s.id, label: s.name }));
	});
	const supplierName = computed(
		() => suppliers.value.find((s) => s.value === supplierId.value)?.label
	);
	/// Deleted, and no other one chosen yet.
	const supplierGone = computed(
		() => !!props.supplier.gone && supplierId.value === props.supplier.id
	);

	const { data: offer, error: offerError } = useQuery({
		queryKey: computed(() => [
			'supplierProducts',
			props.spaceId,
			'all',
			supplierId.value,
		]),
		queryFn: () => supplierOffer(props.spaceId, supplierId.value),
		enabled: () => !supplierGone.value,
	});

	const unitOf = (line: DraftLine) =>
		line.units.find((u) => u.id === line.unitId);
	const rows = computed(() =>
		lines.value.map((line) => {
			const entry = offer.value?.entries.get(line.productId);
			const typed = parseQuantity(line.text);
			const base = toBaseQuantity(typed ?? 0, unitOf(line)?.factor ?? 1);
			return {
				line,
				id: line.productId,
				orderNumber: entry?.orderNumber,
				price: entry?.price,
				leadTimeDays: entry?.leadTimeDays ?? offer.value?.leadTimeDays,
				/// What goes to the server; null while it is no amount.
				quantity: base > 0 ? typed : null,
				cents:
					entry?.price && base > 0
						? lineCents(base, entry.price)
						: null,
			};
		})
	);
	type Row = (typeof rows.value)[number];
	const rowId = (r: Row) => r.id;
	const chosen = computed(() => rows.value.filter((r) => r.line.on));
	const total = computed(() =>
		chosen.value.reduce((sum, r) => sum + (r.cents ?? 0n), 0n)
	);
	const unpriced = computed(
		() => chosen.value.filter((r) => r.price == null).length
	);
	/// Ordered today, everything would be there by then.
	const expected = computed(() => {
		const days = chosen.value.flatMap((r) => r.leadTimeDays ?? []);
		if (!days.length) return undefined;
		const day = new Date();
		day.setDate(day.getDate() + Math.max(...days));
		return new Intl.DateTimeFormat(locale.value, {
			dateStyle: 'medium',
		}).format(day);
	});

	const content = () => ({
		supplierId: supplierId.value,
		deliveryOn: deliveryOn.value || null,
		locationId: locationId.value || null,
		note: note.value.trim() || null,
		lines: chosen.value.map((r) => ({
			productId: r.id,
			quantity: r.quantity ?? r.line.text,
			unitId: r.line.unitId || null,
		})),
	});
	const before = JSON.stringify(content());
	const dirty = () => JSON.stringify(content()) !== before;
	defineExpose({ dirty });

	const invalid = ref(false);
	const theirs = ref<SavedDraft>();
	/// A retry of the same content must not create a second order.
	let request = { key: '', id: '' };
	const save = useMutation({
		mutationFn: async (place: boolean) => {
			const input = content();
			if (props.order)
				return (
					await gql(updateOrderMutation, {
						spaceId: props.spaceId,
						id: props.order.id,
						input: { ...input, revision: revision.value },
						place,
					})
				).updateOrder;
			const key = JSON.stringify({ input, place });
			if (key !== request.key) request = { key, id: newMovementId() };
			return (
				await gql(createOrderMutation, {
					spaceId: props.spaceId,
					input: { ...input, id: request.id },
					place,
				})
			).createOrder;
		},
		onSuccess: async (saved, place) => {
			const productIds = chosen.value.map((r) => r.id);
			toast({
				type: 'success',
				title: place
					? t('orders.placed', { number: saved.number })
					: t('orders.draftSaved'),
			});
			emit('saved', saved);
			for (const queryKey of orderKeys(props.spaceId))
				void queryClient.invalidateQueries({ queryKey });
			if (place && props.shopping)
				await askShoppingList(queryClient, props.spaceId, productIds);
		},
		onError: (error) => {
			const saved = savedDraft(error);
			if (saved) {
				theirs.value = saved;
				revision.value = saved.revision;
				return;
			}
			theirs.value = undefined;
			// The page then shows the order as it is; the reason stays.
			if (
				['ORDER_NOT_DRAFT', 'NOT_FOUND'].includes(
					(error as GqlError).reason ?? (error as GqlError).code
				)
			)
				toast({ type: 'warn', title: errorText(error) });
			// What was deleted meanwhile is not offered again.
			for (const queryKey of [
				...orderKeys(props.spaceId),
				['suppliers'],
				['supplierProducts'],
				['catalog'],
			])
				void queryClient.invalidateQueries({ queryKey });
		},
	});
	const theirText = computed(() => {
		const d = theirs.value!;
		const place = props.locations.find((l) => l.id === d.locationId);
		return [
			d.supplier.name,
			...d.lines.map(
				(l) =>
					`${l.name} ${
						l.unitName
							? formatQuantity(
									Number(l.unitQuantity),
									l.unitName,
									locale.value
								)
							: formatQuantity(
									Number(l.quantity),
									l.baseUnit,
									locale.value
								)
					}`
			),
			...(d.deliveryOn
				? [`${t('orders.deliveryOn')} ${dayText(d.deliveryOn)}`]
				: []),
			...(place
				? [`${t('orders.location')} ${locationLabel(place)}`]
				: []),
			...(d.note ? [`${t('stock.note')} ${d.note}`] : []),
		].join(', ');
	});

	async function send(place: boolean) {
		invalid.value = chosen.value.some((r) => r.quantity === null);
		if (invalid.value) return;
		if (
			place &&
			!(await confirm({
				title: t('orders.placeTitle', { name: supplierName.value }),
				description: t('orders.placeText'),
				status: 'info',
				confirmLabel: t('orders.place'),
				cancelLabel: t('common.cancel'),
			}))
		)
			return;
		save.mutate(place);
	}

	const adding = ref(false);
	const root = ref<HTMLElement>();
	async function add(line: DraftLine) {
		adding.value = false;
		// `rows` reads the model, so it has to be a new list.
		lines.value = [...lines.value, line];
		await nextTick();
		// After the dialog gave the focus back.
		setTimeout(() =>
			root.value
				?.querySelector<HTMLElement>(
					'tbody tr:last-child [data-testid="line-amount"]'
				)
				?.focus()
		);
	}

	const withStock = computed(() => lines.value.some((l) => l.low));
	const columns = computed<DataTableColumn<Row>[]>(() => [
		{ id: 'product', header: t('stock.product') },
		{ id: 'orderNumber', header: t('suppliers.orderNumber') },
		...(withStock.value
			? [
					{
						id: 'stock',
						header: t('reorder.stock'),
						cellClass: (r: Row) =>
							r.line.low ? '' : 'max-sm:hidden!',
					},
				]
			: []),
		{ id: 'quantity', header: t('stock.quantity') },
		...(props.prices
			? [
					{
						id: 'price',
						header: t('suppliers.price'),
						cellClass: 'sm:whitespace-nowrap',
					},
					{
						id: 'sum',
						header: t('orders.sum'),
						align: 'end' as const,
						cellClass: 'whitespace-nowrap max-sm:text-start',
					},
				]
			: []),
	]);
	// On phones the cells of a row stack instead of scrolling sideways.
	const stacked = {
		table: 'max-sm:block max-sm:min-w-0 max-sm:[&>tbody]:block',
		head: 'max-sm:sr-only',
		row: 'max-sm:block max-sm:py-2 max-sm:border-b max-sm:border-line max-sm:*:border-b-0',
		td: 'max-sm:block max-sm:py-1',
	};
	const amount = (n: number, unit = '') =>
		formatQuantity(n, unit, locale.value).trim();
</script>

<template>
	<div
		ref="root"
		v-table-roles
		class="ws-touch flex min-w-0 flex-col gap-4"
		data-testid="order-editor"
	>
		<Alert v-if="supplierGone" status="warn">{{
			t('orders.supplierGone', { name: supplier.name })
		}}</Alert>
		<Alert v-if="offerError" status="danger">{{
			errorText(offerError)
		}}</Alert>
		<Field
			v-if="order"
			:label="t('suppliers.one')"
			class="max-w-sm"
			:helper-text="t('orders.supplierHint')"
			><NativeSelect
				v-model="supplierId"
				:items="suppliers"
				data-testid="order-supplier"
		/></Field>
		<DataTable
			v-if="rows.length"
			:data="rows"
			:columns="columns"
			:caption="t('orders.linesOf', { name: supplierName })"
			:get-row-id="rowId"
			:classes="stacked"
		>
			<template #cell-product="{ row: { line } }">
				<div class="flex min-w-44 items-center">
					<Checkbox
						v-model:checked="line.on"
						:disabled="line.gone"
						:aria-label="t('reorder.select', { name: line.name })"
						:classes="{ base: 'min-h-11 min-w-11 items-center' }"
						data-testid="line-on"
					/>
					<span class="flex min-w-0 flex-col items-start">
						<span class="font-semibold wrap-anywhere">{{
							line.name
						}}</span>
						<Badge v-if="line.gone" variant="warn">{{
							t('orders.gone')
						}}</Badge>
					</span>
				</div>
			</template>
			<!-- On phones the headers are not visible. -->
			<template #cell-orderNumber="{ row }">
				<span class="text-muted sm:hidden" aria-hidden="true"
					>{{ t('suppliers.orderNumber') }}{{ ' ' }}</span
				>{{ row.orderNumber ?? '–' }}
			</template>
			<template #cell-stock="{ row: { line } }">
				<div v-if="line.low" class="flex min-w-36 flex-col">
					<span
						><TabularNum
							class="font-semibold"
							:text="amount(line.low.onHand)" />{{ ' '
						}}<TabularNum
							class="text-muted"
							:text="
								t('reorder.atLeast', {
									min: amount(line.low.min, line.baseUnit),
								})
							"
					/></span>
					<TabularNum
						v-if="line.low.onOrder"
						class="text-[13px] text-muted"
						data-testid="line-on-order"
						:text="
							t('orders.onOrder', {
								amount: amount(line.low.onOrder),
							})
						"
					/>
				</div>
			</template>
			<template #cell-quantity="{ row: { line, quantity } }">
				<div class="flex gap-2 sm:flex-col">
					<Input
						v-model="line.text"
						inputmode="decimal"
						autocomplete="off"
						class="w-28"
						:suffix="
							(units && line.units.length) || line.unitId
								? undefined
								: line.baseUnit
						"
						:invalid="invalid && line.on && quantity === null"
						:aria-label="t('reorder.amountOf', { name: line.name })"
						data-testid="line-amount"
					/>
					<NativeSelect
						v-if="(units && line.units.length) || line.unitId"
						v-model="line.unitId"
						class="w-28"
						:items="[
							{ value: '', label: line.baseUnit },
							...line.units.map((u) => ({
								value: u.id,
								label: u.name,
							})),
						]"
						:aria-label="t('orders.unitOf', { name: line.name })"
						data-testid="line-unit"
					/>
				</div>
			</template>
			<template #cell-price="{ row }">
				<span class="text-muted sm:hidden" aria-hidden="true"
					>{{ t('suppliers.price') }}{{ ' ' }}</span
				><TabularNum
					:text="
						row.price == null
							? '–'
							: priceText(row.price, row.line.baseUnit)
					"
				/>
			</template>
			<template #cell-sum="{ row }">
				<span class="text-muted sm:hidden" aria-hidden="true"
					>{{ t('orders.sum') }}{{ ' ' }}</span
				><TabularNum
					data-testid="line-sum"
					:text="
						row.cents === null || !row.line.on
							? '–'
							: moneyText(row.cents)
					"
				/>
			</template>
		</DataTable>
		<p v-else class="text-muted">{{ t('orders.noLines') }}</p>
		<p v-if="invalid" role="alert" class="text-danger">
			{{ t('stock.quantityInvalid') }}
		</p>
		<div class="flex flex-wrap items-start justify-between gap-3">
			<Button
				type="button"
				variant="outline"
				size="sm"
				:leading-icon="Plus"
				data-testid="add-article"
				@click="adding = true"
				>{{ t('orders.addArticle') }}</Button
			>
			<p v-if="prices" class="flex flex-col items-end">
				<span
					>{{ t('orders.total') }}{{ ' '
					}}<TabularNum
						class="font-semibold"
						data-testid="order-total"
						:text="moneyText(total)"
				/></span>
				<span
					v-if="unpriced"
					class="text-[13px] text-muted"
					data-testid="order-unpriced"
					>{{ t('orders.unpriced', unpriced) }}</span
				>
			</p>
		</div>
		<div class="grid gap-4 sm:grid-cols-3">
			<Field
				:label="t('orders.deliveryOn')"
				optional
				:helper-text="
					!deliveryOn && expected
						? t('orders.byLeadTime', { date: expected })
						: undefined
				"
				data-testid="order-delivery"
				><DatePicker v-model="deliveryOn" :locale="locale" clearable
			/></Field>
			<Field :label="t('orders.location')" optional
				><NativeSelect
					v-model="locationId"
					:items="[
						{ value: '', label: t('orders.noLocation') },
						...locations.map((l) => ({
							value: l.id,
							label: locationLabel(l),
						})),
					]"
					data-testid="order-location"
			/></Field>
			<Field :label="t('stock.note')" optional
				><Input
					v-model="note"
					maxlength="1000"
					data-testid="order-note"
			/></Field>
		</div>
		<Alert
			v-if="theirs"
			status="warn"
			:title="t('orders.conflictTitle')"
			data-testid="order-conflict"
			>{{ t('orders.conflict', { values: theirText }) }}</Alert
		>
		<Alert
			v-else-if="save.error.value"
			status="danger"
			data-testid="order-error"
			>{{ errorText(save.error.value) }}</Alert
		>
		<div class="flex flex-wrap gap-2">
			<Button
				type="button"
				:leading-icon="ShoppingCart"
				:disabled="
					!chosen.length || supplierGone || save.isPending.value
				"
				data-testid="order-place"
				@click="send(true)"
				>{{ t('orders.place') }}</Button
			>
			<Button
				type="button"
				variant="outline"
				:disabled="save.isPending.value"
				data-testid="order-save"
				@click="send(false)"
				>{{ t(order ? 'common.save' : 'orders.saveDraft') }}</Button
			>
			<!-- The file has what is saved, so not while something is typed. -->
			<Button v-if="order && !dirty()" as-child variant="outline"
				><a :href="pdfLink(spaceId, order.id)" download
					><FileText class="size-4" aria-hidden="true" />{{
						t('orders.pdf')
					}}</a
				></Button
			>
			<slot name="actions" />
		</div>
		<AddArticleDialog
			v-if="adding"
			:space-id="spaceId"
			:listed="lines.map((l) => l.productId)"
			@pick="add"
			@cancel="adding = false"
		/>
	</div>
</template>
