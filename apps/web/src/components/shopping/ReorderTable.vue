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
		type Unit,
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
	import { locationLabel, type LocationRow } from '../../lib/stock';
	import { vTableRoles } from '../../lib/tableRoles';

	const props = defineProps<{
		spaceId: string;
		spaceName: string;
		/// Members put items on the list; viewers only read and export.
		editable: boolean;
		/// The space has the module `units`: amounts are in the reorder unit.
		units: boolean;
		/// The open lines of the shopping list.
		open: ShoppingRow[];
		locations: LocationRow[];
	}>();
	const { t, locale } = useI18n();
	const queryClient = useQueryClient();

	const { data, error: loadError } = useQuery({
		// Below the list's key, so whatever reloads the list reloads this.
		queryKey: computed(() => ['shopping', props.spaceId, 'low']),
		queryFn: () => gql(lowStockQuery, { spaceId: props.spaceId }),
	});

	/// What a person ticked or unticked, and amounts that were typed, by product. The
	/// unit stays with the text: a changed list line must not give it another.
	const ticks = ref(new Map<string, boolean>());
	const typed = ref(
		new Map<
			string,
			{ text: string; unit: Pick<Unit, 'name' | 'factor'> | null }
		>()
	);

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
			const edit = typed.value.get(product.id);
			const unit = edit
				? edit.unit
				: inReorderUnit === null
					? null
					: low.suggestedUnit!;
			// Typed form: no grouping, which would parse as decimals.
			const text =
				edit?.text ??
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
				unit,
				unitName: unit?.name ?? product.baseUnit,
				text,
				/// The amount to order; null while it is not a valid one.
				order: orderBase ? order : null,
				orderBase,
				/// On the list, and another amount was typed for it.
				changed:
					!!entry &&
					!!edit &&
					orderBase !== Number(entry.quantity ?? 0),
				onOrder: Number(low.onOrder),
				// Open orders cover it: only when a person ticks it.
				ticked:
					!entry &&
					(ticks.value.get(product.id) ??
						Number(low.suggestedQuantity) > 0),
			};
		})
	);
	type Row = (typeof rows.value)[number];
	const rowId = (r: Row) => r.id;

	const ticked = computed(() => rows.value.filter((r) => r.ticked));
	/// What is to be ordered: the lines on the list and the ticked rows.
	const ordered = computed(() =>
		rows.value.filter((r) => r.entry || r.ticked)
	);
	const invalid = computed(() => ordered.value.some((r) => r.order === null));

	const columns = computed<DataTableColumn<Row>[]>(() => [
		{ id: 'product', header: t('stock.product') },
		{
			id: 'location',
			header: t('stock.location'),
			accessor: (r) => r.location?.name ?? '',
			cellClass: (r) =>
				r.location ? 'max-sm:text-muted' : 'max-sm:hidden!',
		},
		{ id: 'stock', header: t('reorder.stock') },
		{
			id: 'order',
			header: t('reorder.order'),
			align: 'end',
			cellClass: 'max-sm:text-start',
		},
	]);
	// On phones the cells of a row stack instead of scrolling sideways.
	const stacked = {
		table: 'max-sm:block max-sm:[&>tbody]:block',
		head: 'max-sm:sr-only',
		row: 'max-sm:block max-sm:py-2 max-sm:border-b max-sm:border-line max-sm:*:border-b-0',
		td: 'max-sm:block max-sm:py-1.5',
	};
	const quantityText = (n: number, r: Row) =>
		formatQuantity(n, r.product.baseUnit, locale.value);
	const share = (r: Row) => Math.max(0, r.onHand / r.min);

	const put = useMutation({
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

	// With its path: two halls can both have a "Shelf 1".
	function locationPath(r: Row) {
		const known = props.locations.find((l) => l.id === r.location?.id);
		return known ? locationLabel(known) : r.location?.name;
	}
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
				...ordered.value.map((r) => [
					r.product.name,
					locationPath(r),
					r.onHand,
					r.min,
					r.product.baseUnit,
					r.order,
					r.unitName,
				]),
			],
			locale.value
		);
		// As the server names its exports.
		const name =
			props.spaceName
				.replace(/[^\p{L}\p{N}]+/gu, '-')
				.replace(/^-|-$/g, '')
				.slice(0, 80) || 'space';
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
		v-table-roles
		class="flex min-w-0 flex-col gap-6"
		:aria-label="t('reorder.caption')"
		data-testid="reorder"
	>
		<Alert
			status="warn"
			:title="t('reorder.title', { n: rows.length }, rows.length)"
			>{{ t('reorder.text') }}</Alert
		>
		<Alert v-if="put.error.value" status="danger">{{
			errorText(put.error.value)
		}}</Alert>
		<DataTable
			:data="rows"
			:columns="columns"
			:caption="t('reorder.caption')"
			:get-row-id="rowId"
			:classes="stacked"
		>
			<template #cell-product="{ row }">
				<div class="flex min-w-40 items-center">
					<Checkbox
						v-if="editable && !row.entry"
						:checked="row.ticked"
						:aria-label="
							t('reorder.select', { name: row.product.name })
						"
						:classes="{
							base: 'min-h-11 min-w-11 items-center',
						}"
						data-testid="reorder-tick"
						@update:checked="(on) => ticks.set(row.id, on === true)"
					/>
					<!-- Keeps the names in line with those that have a tick. -->
					<span
						v-else-if="editable && rows.some((r) => !r.entry)"
						class="w-11 shrink-0 max-sm:hidden"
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
					<TabularNum
						v-if="row.onOrder"
						class="text-[13px] text-muted"
						data-testid="reorder-on-order"
						:text="
							t('orders.onOrder', {
								amount: quantityText(row.onOrder, row),
							})
						"
					/>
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
				<div
					class="flex flex-wrap items-center gap-2 sm:flex-col sm:items-end"
				>
					<span class="text-muted sm:hidden">{{
						t('reorder.order')
					}}</span>
					<Input
						v-if="editable"
						:model-value="row.text"
						inputmode="decimal"
						class="w-36"
						:suffix="row.unitName"
						:invalid="
							(row.ticked || !!row.entry) && row.order === null
						"
						:aria-label="
							t('reorder.amountOf', { name: row.product.name })
						"
						data-testid="reorder-amount"
						@update:model-value="
							(v) =>
								typed.set(row.id, {
									text: String(v ?? ''),
									unit: row.unit,
								})
						"
					/>
					<TabularNum v-else :text="`${row.text} ${row.unitName}`" />
					<Button
						v-if="editable && row.changed"
						size="sm"
						variant="outline"
						:aria-label="
							t('reorder.saveOf', { name: row.product.name })
						"
						:disabled="row.order === null || put.isPending.value"
						data-testid="reorder-save"
						@click="put.mutate([row])"
						>{{ t('reorder.save') }}</Button
					>
				</div>
			</template>
		</DataTable>
		<p v-if="invalid" role="alert" class="text-danger">
			{{ t('stock.quantityInvalid') }}
		</p>
		<div class="flex flex-wrap items-center gap-2">
			<Button
				v-if="editable && rows.some((r) => !r.entry)"
				:leading-icon="Plus"
				:disabled="
					!ticked.length ||
					ticked.some((r) => r.order === null) ||
					put.isPending.value
				"
				data-testid="reorder-add"
				@click="put.mutate(ticked)"
				>{{
					ticked.length
						? t('reorder.add', { n: ticked.length })
						: t('shopping.addEmptied')
				}}</Button
			>
			<Button
				variant="outline"
				:leading-icon="Download"
				:disabled="!ordered.length || invalid"
				data-testid="reorder-csv"
				@click="exportCsv"
				>{{ t('reorder.csv') }}</Button
			>
		</div>
	</section>
</template>
