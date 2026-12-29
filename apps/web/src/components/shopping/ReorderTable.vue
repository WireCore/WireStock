<script setup lang="ts">
	import { computed, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
	import { Download, Plus } from '@lucide/vue';
	import {
		formatQuantity,
		inUnit,
		newMovementId,
		parseQuantity,
		toBaseQuantity,
		todayIso,
	} from '@wirestock/client';
	import {
		Alert,
		Button,
		Checkbox,
		Input,
		Progress,
	} from '@wirecore/wirelayer-vue';
	import {
		DataTable,
		type DataTableColumn,
	} from '@wirecore/wirelayer-vue/data-table';
	import TabularNum from '../TabularNum.vue';
	import { toCsv } from '../../lib/csv';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import {
		addShoppingItemMutation,
		lowStockQuery,
		updateShoppingItemMutation,
		type ShoppingRow,
	} from '../../lib/shopping';

	const props = defineProps<{
		spaceId: string;
		spaceName: string;
		/// Members put items on the list; viewers only read and export.
		editable: boolean;
		/// The space has the module `units`: amounts are in the reorder unit.
		units: boolean;
		/// The open lines of the shopping list.
		open: ShoppingRow[];
	}>();
	const { t, locale } = useI18n();
	const queryClient = useQueryClient();

	const { data, error: loadError } = useQuery({
		// Below the list's key, so whatever reloads the list reloads this.
		queryKey: computed(() => ['shopping', props.spaceId, 'low']),
		queryFn: () => gql(lowStockQuery, { spaceId: props.spaceId }),
	});

	/// Products that were unticked, and amounts that were typed, by product.
	const skipped = ref(new Set<string>());
	const typed = ref(new Map<string, string>());

	const rows = computed(() =>
		(data.value?.lowStock ?? []).map((low) => {
			const { product } = low;
			const entry = props.open.find((i) => i.product?.id === product.id);
			// What the list already asks for, else the suggestion.
			const base = Number(
				entry?.quantity ??
					toBaseQuantity(
						low.suggestedQuantity,
						low.suggestedUnit?.factor ?? 1
					)
			);
			const inReorderUnit =
				props.units && low.suggestedUnit
					? inUnit(base, low.suggestedUnit.factor)
					: null;
			const unit = inReorderUnit === null ? null : low.suggestedUnit!;
			// Typed form: no grouping, which would parse as decimals.
			const text =
				typed.value.get(product.id) ??
				new Intl.NumberFormat(locale.value, {
					useGrouping: false,
					maximumFractionDigits: 3,
				}).format(inReorderUnit ?? base);
			const parsed = parseQuantity(text);
			const order = Number(parsed) || null;
			const orderBase = order && toBaseQuantity(order, unit?.factor ?? 1);
			return {
				id: product.id,
				product,
				location: low.location,
				onHand: Number(low.onHand),
				min: Number(low.minQuantity),
				entry,
				unitName: unit?.name ?? product.baseUnit,
				text,
				/// The amount to order; null while it is not a valid one.
				order: orderBase ? order : null,
				orderBase,
				ticked: !skipped.value.has(product.id),
			};
		})
	);
	type Row = (typeof rows.value)[number];
	const rowId = (r: Row) => r.id;

	const ticked = computed(() => rows.value.filter((r) => r.ticked));
	const invalid = computed(() => ticked.value.some((r) => r.order === null));
	// An open entry only counts when another amount was typed for it.
	const pending = computed(() =>
		ticked.value.filter(
			(r) =>
				!r.entry ||
				(typed.value.has(r.id) &&
					r.orderBase !== Number(r.entry.quantity ?? 0))
		)
	);

	const columns = computed<DataTableColumn<Row>[]>(() => [
		{ id: 'product', header: t('stock.product') },
		{
			id: 'location',
			header: t('stock.location'),
			accessor: (r) => r.location?.name ?? '',
		},
		{ id: 'stock', header: t('reorder.stock') },
		{ id: 'order', header: t('reorder.order'), align: 'end' },
	]);
	const quantityText = (n: number, r: Row) =>
		formatQuantity(n, r.product.baseUnit, locale.value);
	const share = (r: Row) => Math.max(0, r.onHand / r.min);

	function tick(id: string, on: boolean) {
		if (on) skipped.value.delete(id);
		else skipped.value.add(id);
	}

	const add = useMutation({
		mutationFn: async (list: Row[]) => {
			for (const r of list) {
				const quantity = String(r.orderBase);
				await (r.entry
					? gql(updateShoppingItemMutation, {
							id: r.entry.id,
							input: { quantity, revision: r.entry.revision },
						})
					: gql(addShoppingItemMutation, {
							input: {
								id: newMovementId(),
								spaceId: props.spaceId,
								productId: r.id,
								quantity,
							},
						}));
				typed.value.delete(r.id);
			}
		},
		// Also after an error: what went through is on the list now.
		onSettled: () =>
			queryClient.invalidateQueries({
				queryKey: ['shopping', props.spaceId],
			}),
	});

	function exportCsv() {
		const csv = toCsv(
			[
				[
					t('stock.product'),
					t('stock.location'),
					t('reorder.stock'),
					t('reorder.minimum'),
					t('stock.unit'),
					t('reorder.order'),
					t('reorder.orderUnit'),
				],
				...ticked.value.map((r) => [
					r.product.name,
					r.location?.name,
					r.onHand,
					r.min,
					r.product.baseUnit,
					r.order,
					r.unitName,
				]),
			],
			locale.value
		);
		const name = props.spaceName.replace(/[^\p{L}\p{N}]+/gu, '-');
		const link = document.createElement('a');
		link.href = `data:text/csv;charset=utf-8,${encodeURIComponent(csv)}`;
		link.download = `${name}-${t('reorder.file')}-${todayIso(new Date())}.csv`;
		link.click();
	}
</script>

<template>
	<Alert v-if="loadError" status="danger">{{ errorText(loadError) }}</Alert>
	<section
		v-else-if="rows.length"
		class="flex min-w-0 flex-col gap-6"
		:aria-label="t('reorder.caption')"
		data-testid="reorder"
	>
		<Alert
			status="warn"
			:title="t('reorder.title', { n: rows.length }, rows.length)"
			>{{ t('reorder.text') }}</Alert
		>
		<Alert v-if="add.error.value" status="danger">{{
			errorText(add.error.value)
		}}</Alert>
		<DataTable
			:data="rows"
			:columns="columns"
			:caption="t('reorder.caption')"
			:get-row-id="rowId"
		>
			<template #cell-product="{ row }">
				<div class="flex min-w-40 items-center">
					<Checkbox
						v-if="editable"
						:checked="row.ticked"
						:aria-label="
							t('reorder.select', { name: row.product.name })
						"
						:classes="{
							base: 'min-h-11 min-w-11 items-center',
						}"
						data-testid="reorder-tick"
						@update:checked="(on) => tick(row.id, on === true)"
					/>
					<span class="flex min-w-0 flex-col">
						<span class="font-semibold">{{
							row.product.name
						}}</span>
						<span
							v-if="row.entry"
							class="text-[13px] text-muted"
							data-testid="reorder-on-list"
							>{{
								row.entry.quantity
									? t('reorder.onListWith', {
											quantity: quantityText(
												Number(row.entry.quantity),
												row
											),
										})
									: t('reorder.onList')
							}}</span
						>
					</span>
				</div>
			</template>
			<template #cell-stock="{ row }">
				<div class="flex min-w-44 flex-col gap-1.5">
					<span
						><TabularNum
							class="font-semibold"
							:text="
								formatQuantity(row.onHand, '', locale).trim()
							" />
						{{ ' ' }}
						<TabularNum
							class="text-muted"
							:text="
								t('reorder.atLeast', {
									min: quantityText(row.min, row),
								})
							"
					/></span>
					<Progress
						size="xs"
						hide-label
						:show-value="false"
						:label="t('reorder.stock')"
						:value="share(row) * 100"
						:status="share(row) < 1 / 3 ? 'danger' : 'warn'"
					/>
				</div>
			</template>
			<template #cell-order="{ row }">
				<Input
					v-if="editable"
					:model-value="row.text"
					inputmode="decimal"
					class="ms-auto w-36"
					:suffix="row.unitName"
					:invalid="row.ticked && row.order === null"
					:aria-label="
						t('reorder.amountOf', { name: row.product.name })
					"
					data-testid="reorder-amount"
					@update:model-value="
						(v) => typed.set(row.id, String(v ?? ''))
					"
				/>
				<TabularNum v-else :text="`${row.text} ${row.unitName}`" />
			</template>
		</DataTable>
		<p v-if="invalid" role="alert" class="text-danger">
			{{ t('stock.quantityInvalid') }}
		</p>
		<div class="flex flex-wrap items-center gap-2">
			<Button
				v-if="editable"
				:leading-icon="Plus"
				:disabled="!pending.length || invalid || add.isPending.value"
				data-testid="reorder-add"
				@click="add.mutate(pending)"
				>{{
					pending.length
						? t('reorder.add', { n: pending.length })
						: t('shopping.addEmptied')
				}}</Button
			>
			<Button
				variant="outline"
				:leading-icon="Download"
				:disabled="!ticked.length || invalid"
				data-testid="reorder-csv"
				@click="exportCsv"
				>{{ t('reorder.csv') }}</Button
			>
		</div>
	</section>
</template>
