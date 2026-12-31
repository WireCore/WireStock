<script setup lang="ts">
	import { computed, inject, nextTick, ref, watch } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { RouterLink } from 'vue-router';
	import { useQuery } from '@tanstack/vue-query';
	import { ArrowLeft, FileText, Plus } from '@lucide/vue';
	import { formatQuantity, inUnit, toBaseQuantity } from '@wirestock/client';
	import {
		Alert,
		Button,
		Field,
		NativeSelect,
		Spinner,
	} from '@wirecore/wirelayer-vue';
	import OrderEditor from '../../components/orders/OrderEditor.vue';
	import TabularNum from '../../components/TabularNum.vue';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import { useLeaveGuard } from '../../lib/leaveGuard';
	import {
		orderProposalQuery,
		pdfLink,
		typedAmount,
		type DraftLine,
		type ProposalRow,
		type SavedOrder,
	} from '../../lib/orders';
	import { canBook } from '../../lib/stock';
	import { suppliersQuery } from '../../lib/suppliers';
	import { spaceKey } from './context';

	/// What is low, split by the preferred supplier: one order each, ordered or
	/// saved on its own.
	const { t, locale } = useI18n();
	const space = inject(spaceKey)!;
	const enabled = computed(() => space.modules.value.includes('orders'));
	const writable = computed(() => canBook(space.role.value));
	const units = computed(() => space.modules.value.includes('units'));

	const { data, error } = useQuery({
		// Below the list's key; never from the cache, somebody may have ordered.
		queryKey: ['shopping', space.id, 'low', 'order'],
		queryFn: () => gql(orderProposalQuery, { spaceId: space.id }),
		enabled,
		gcTime: 0,
		refetchOnWindowFocus: false,
	});
	const { data: supplierData, error: supplierError } = useQuery({
		queryKey: ['suppliers', space.id, 'choose'],
		queryFn: () => gql(suppliersQuery, { spaceId: space.id, take: 200 }),
		enabled,
	});
	const suppliers = computed(
		() => supplierData.value?.suppliers.suppliers ?? []
	);
	const supplierItems = computed(() => [
		{ value: '', label: t('orders.chooseSupplier') },
		...suppliers.value.map((s) => ({ value: s.id, label: s.name })),
	]);

	type Group = {
		supplier: { id: string; name: string; leadTimeDays?: number | null };
		lines: DraftLine[];
		saved?: SavedOrder;
		/// Typed, but not in the order: it was there already.
		missed?: string;
	};
	const groups = ref<Group[]>([]);
	/// Without a preferred supplier.
	const loose = ref<DraftLine[]>([]);

	function lineOf(low: ProposalRow): DraftLine {
		const unit = units.value ? low.suggestedUnit : null;
		const base = toBaseQuantity(
			low.suggestedQuantity,
			low.suggestedUnit?.factor ?? 1
		);
		const inOwn = unit && inUnit(base, unit.factor);
		return {
			productId: low.product.id,
			name: low.product.name,
			baseUnit: low.product.baseUnit,
			units: low.product.units,
			gone: false,
			// Ordered already: shown, and part of it only when it is ticked.
			on: base > 0,
			text: base > 0 ? typedAmount(inOwn ?? base) : '',
			unitId: inOwn == null ? '' : unit!.id,
			low: {
				onHand: Number(low.onHand),
				min: Number(low.minQuantity),
				onOrder: Number(low.onOrder),
				inDrafts: Number(low.inDrafts),
			},
		};
	}
	/// The open group of a supplier, at the end when there is none yet.
	function groupOf(supplier: Group['supplier']) {
		const open = () =>
			groups.value.find((g) => g.supplier.id === supplier.id && !g.saved);
		if (!open()) groups.value.push({ supplier, lines: [] });
		return open()!;
	}
	// Once: what is typed is not replaced by a later answer.
	const stop = watch(
		data,
		(now) => {
			if (!now) return;
			for (const low of now.lowStock) {
				const line = lineOf(low);
				if (low.preferredSupplier)
					groupOf(low.preferredSupplier.supplier).lines.push(line);
				else if (line.on) loose.value.push(line);
			}
			void nextTick(() => stop());
		},
		{ immediate: true }
	);

	async function focusGroup(group: Group) {
		await nextTick();
		document
			.getElementById(`order-for-${groups.value.indexOf(group)}`)
			?.focus();
	}
	function assign(line: DraftLine, supplierId: string) {
		const supplier = suppliers.value.find((s) => s.id === supplierId);
		if (!supplier) return;
		loose.value = loose.value.filter((l) => l !== line);
		const group = groupOf(supplier);
		group.lines = [...group.lines, line];
		void focusGroup(group);
	}
	const extra = ref('');
	function start() {
		const supplier = suppliers.value.find((s) => s.id === extra.value);
		if (!supplier) return;
		extra.value = '';
		void focusGroup(groupOf(supplier));
	}
	function done(group: Group, order: SavedOrder, missed?: string) {
		group.saved = order;
		group.missed = missed;
		void focusGroup(group);
	}

	const editors = ref<{ dirty: () => boolean }[]>([]);
	useLeaveGuard(
		() => editors.value.some((e) => e?.dirty()),
		() => ({
			title: t('catalog.unsavedTitle'),
			description: t('orders.leaveText'),
			status: 'warn',
			confirmLabel: t('catalog.discard'),
			cancelLabel: t('suppliers.stay'),
		})
	);
</script>

<template>
	<Alert v-if="!enabled || !writable" status="info">{{
		t(enabled ? 'errors.A-FORBIDDEN' : 'errors.reasons.MODULE_OFF')
	}}</Alert>
	<div v-else class="ws-touch flex min-w-0 flex-col gap-8">
		<div>
			<Button as-child variant="text" size="sm"
				><RouterLink
					:to="{ name: 'space-orders', params: { id: space.id } }"
					><ArrowLeft class="size-4" aria-hidden="true" />{{
						t('orders.all')
					}}</RouterLink
				></Button
			>
			<h2 class="mt-2 text-lg font-semibold">
				{{ t('orders.newTitle') }}
			</h2>
			<p v-if="groups.length || loose.length" class="text-sm text-muted">
				{{ t('orders.newText') }}
			</p>
			<p v-else-if="data" class="text-muted" data-testid="nothing-low">
				{{ t('orders.nothingLow') }}
			</p>
		</div>
		<Alert v-if="error || supplierError" status="danger">{{
			errorText(error ?? supplierError)
		}}</Alert>
		<Spinner v-if="!data && !error" :label="t('stock.searching')" />
		<section
			v-for="(group, i) in groups"
			:key="`${group.supplier.id}:${i}`"
			class="flex min-w-0 flex-col gap-3"
			:aria-labelledby="`order-for-${i}`"
			data-testid="order-group"
		>
			<div class="flex flex-wrap items-baseline gap-x-3">
				<h3
					:id="`order-for-${i}`"
					tabindex="-1"
					class="text-base font-semibold outline-none wrap-anywhere"
				>
					{{ group.supplier.name }}
				</h3>
				<span
					v-if="group.supplier.leadTimeDays != null"
					class="text-sm text-muted"
					>{{ t('suppliers.leadTime') }}
					{{ t('suppliers.days', group.supplier.leadTimeDays) }}</span
				>
			</div>
			<Alert
				v-if="group.saved"
				:status="group.missed ? 'warn' : 'success'"
				data-testid="order-done"
			>
				{{
					group.missed
						? t('orders.missed', {
								number: group.saved.number,
								values: group.missed,
							})
						: group.saved.number
							? t('orders.placed', { number: group.saved.number })
							: t('orders.draftSaved')
				}}
				<template #actions>
					<Button as-child variant="outline" size="sm"
						><RouterLink
							:to="{
								name: 'space-order',
								params: {
									id: space.id,
									orderId: group.saved.id,
								},
							}"
							data-testid="order-open"
							>{{ t('orders.open') }}</RouterLink
						></Button
					>
					<Button as-child variant="outline" size="sm"
						><a :href="pdfLink(space.id, group.saved.id)" download
							><FileText class="size-4" aria-hidden="true" />{{
								t('orders.pdfFor')
							}}</a
						></Button
					>
				</template>
			</Alert>
			<OrderEditor
				v-else
				ref="editors"
				v-model:lines="group.lines"
				:space-id="space.id"
				:supplier="group.supplier"
				:prices="space.prices.value"
				:units="units"
				:shopping="space.modules.value.includes('shopping')"
				:locations="space.locations.value"
				@saved="(order, missed) => done(group, order, missed)"
			/>
		</section>
		<section
			v-if="loose.length"
			class="flex min-w-0 flex-col gap-3"
			aria-labelledby="order-loose"
			data-testid="order-loose"
		>
			<h3 id="order-loose" class="text-base font-semibold">
				{{ t('orders.loose') }}
			</h3>
			<p class="text-sm text-muted">{{ t('orders.looseText') }}</p>
			<ul class="flex flex-col divide-y divide-line">
				<li
					v-for="line in loose"
					:key="line.productId"
					class="flex flex-wrap items-center justify-between gap-3 py-2"
				>
					<span class="flex min-w-0 flex-col wrap-anywhere">
						<span class="font-semibold">{{ line.name }}</span>
						<TabularNum
							class="text-sm text-muted"
							:text="
								[
									t('orders.stockOf', {
										have: formatQuantity(
											line.low!.onHand,
											'',
											locale
										).trim(),
										min: formatQuantity(
											line.low!.min,
											line.baseUnit,
											locale
										),
									}),
									line.low!.onOrder
										? t('orders.onOrder', {
												amount: formatQuantity(
													line.low!.onOrder,
													'',
													locale
												).trim(),
											})
										: '',
									line.low!.inDrafts
										? t('orders.inDrafts', {
												amount: formatQuantity(
													line.low!.inDrafts,
													'',
													locale
												).trim(),
											})
										: '',
								]
									.filter(Boolean)
									.join(', ')
							"
						/>
					</span>
					<NativeSelect
						class="w-full sm:w-64"
						model-value=""
						:items="supplierItems"
						:aria-label="
							t('orders.supplierFor', { name: line.name })
						"
						data-testid="loose-supplier"
						@update:model-value="
							(id) => assign(line, String(id ?? ''))
						"
					/>
				</li>
			</ul>
		</section>
		<section v-if="data" class="flex flex-col gap-3">
			<h3 class="text-base font-semibold">{{ t('orders.other') }}</h3>
			<p v-if="supplierData && !suppliers.length" class="text-muted">
				{{ t('orders.noSuppliers') }}
				<RouterLink
					class="underline"
					:to="{ name: 'space-suppliers', params: { id: space.id } }"
					>{{ t('suppliers.title') }}</RouterLink
				>
			</p>
			<form
				v-else
				class="flex flex-wrap items-end gap-3"
				@submit.prevent="start"
			>
				<Field :label="t('suppliers.one')" class="w-full sm:w-64"
					><NativeSelect
						v-model="extra"
						:items="supplierItems"
						data-testid="other-supplier"
				/></Field>
				<Button
					type="submit"
					variant="outline"
					:leading-icon="Plus"
					:disabled="!extra"
					data-testid="other-start"
					>{{ t('orders.startEmpty') }}</Button
				>
			</form>
		</section>
	</div>
</template>
