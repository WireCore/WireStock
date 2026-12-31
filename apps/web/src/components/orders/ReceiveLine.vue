<script setup lang="ts">
	import { computed, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { formatQuantity } from '@wirestock/client';
	import {
		Badge,
		Checkbox,
		DatePicker,
		Field,
		Input,
		NativeSelect,
	} from '@wirecore/wirelayer-vue';
	import { useLotEntry } from '../../lib/lotEntry';
	import {
		baseOf,
		openText,
		type OrderLine,
		type ReceiveLineForm,
		type ReceiveRow,
	} from '../../lib/orders';
	import LotError from '../stock/LotError.vue';
	import LotFields from '../stock/LotFields.vue';
	import TabularNum from '../TabularNum.vue';

	const props = defineProps<{
		spaceId: string;
		line: OrderLine;
		locations: { value: string; label: string }[];
		/// The modules of the space.
		expiry: boolean;
		batches: boolean;
		serials: boolean;
		/// Say what is missing.
		checked: boolean;
	}>();
	const row = defineModel<ReceiveRow>('row', { required: true });
	const emit = defineEmits<{ without: []; located: [] }>();
	const { t, locale } = useI18n();

	const base = computed(() => baseOf(row.value, props.line));
	const arrives = computed(() => base.value === null || base.value > 0);
	const lot = useLotEntry({
		spaceId: props.spaceId,
		product: () => ({
			id: props.line.productId,
			tracking: props.line.tracking,
		}),
		batches: () => props.batches,
		serials: () => props.serials,
		// It is the supplier of the order.
		orders: () => false,
		expiresOn: computed({
			get: () => row.value.expiresOn,
			set: (date) => (row.value.expiresOn = date),
		}),
		count: () => base.value,
		setCount: (n) => {
			row.value.inUnit = false;
			row.value.text = String(n);
		},
	});
	const rest = computed(
		() =>
			Math.round((Number(props.line.open) - (base.value ?? 0)) * 1e3) /
			1e3
	);
	const amount = (n: number) =>
		formatQuantity(n, props.line.baseUnit, locale.value);

	/// Why this line was refused; it keeps what was typed.
	const refusal = ref('');
	const root = ref<HTMLElement>();
	function focus() {
		root.value?.scrollIntoView?.({ block: 'center' });
		root.value
			?.querySelector<HTMLInputElement>('[data-testid="receive-amount"]')
			?.focus();
	}
	defineExpose<ReceiveLineForm>({
		focus,
		check: () => {
			refusal.value = '';
			return (
				!arrives.value ||
				[
					lot.check(),
					base.value !== null,
					!!row.value.locationId,
				].every(Boolean)
			);
		},
		input: () => {
			const { lotCode, lotCodes } = lot.input();
			return { lotCode, lotCodes };
		},
		refuse: async (e: unknown) => {
			refusal.value = await lot.refuse(e);
		},
	});
</script>

<template>
	<li
		ref="root"
		role="group"
		:aria-label="line.name"
		class="flex flex-col gap-3 border-b border-line py-4"
		data-testid="receive-line"
	>
		<div
			class="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,16rem)_minmax(0,16rem)] sm:items-start"
		>
			<div class="flex min-w-0 flex-col items-start">
				<span class="font-semibold wrap-anywhere">{{ line.name }}</span>
				<span v-if="line.orderNumber" class="text-[13px] text-muted">{{
					line.orderNumber
				}}</span>
				<TabularNum
					class="text-sm"
					data-testid="receive-open"
					:text="t('receipts.open', { amount: openText(line) })"
				/>
				<Badge v-if="line.gone" variant="warn">{{
					t('orders.gone')
				}}</Badge>
			</div>
			<p v-if="line.gone" class="text-sm text-muted sm:col-span-2">
				{{ t('receipts.gone') }}
			</p>
			<template v-else>
				<div class="flex items-start gap-2">
					<Field
						class="min-w-0 flex-1"
						:label="t('receipts.now')"
						:error="
							checked && base === null
								? t('stock.quantityInvalid')
								: undefined
						"
						:helper-text="
							row.inUnit && base ? `= ${amount(base)}` : undefined
						"
					>
						<Input
							v-model="row.text"
							inputmode="decimal"
							autocomplete="off"
							:suffix="line.unitName ? undefined : line.baseUnit"
							data-testid="receive-amount"
						/>
					</Field>
					<Field
						v-if="line.unitName"
						class="w-28"
						:label="t('stock.unit')"
					>
						<NativeSelect
							:model-value="row.inUnit ? 'unit' : ''"
							:items="[
								{ value: '', label: line.baseUnit },
								{ value: 'unit', label: line.unitName },
							]"
							data-testid="receive-unit"
							@update:model-value="
								(value) => (row.inUnit = value === 'unit')
							"
						/>
					</Field>
				</div>
				<Field
					:label="t('receipts.to')"
					:error="
						checked && arrives && !row.locationId
							? t('receipts.locationMissing')
							: undefined
					"
				>
					<NativeSelect
						v-model="row.locationId"
						:items="locations"
						data-testid="receive-location"
						@update:model-value="emit('located')"
					/>
				</Field>
			</template>
		</div>
		<p
			v-if="line.stockUnit !== line.baseUnit"
			class="text-sm text-muted"
			data-testid="receive-unit-changed"
		>
			{{
				t('receipts.unitChanged', {
					ordered: line.baseUnit,
					stock: line.stockUnit,
				})
			}}
		</p>
		<div
			v-if="arrives && !line.gone"
			class="flex flex-col gap-3 empty:hidden sm:max-w-lg"
		>
			<LotFields :entry="lot" />
			<Field
				v-if="
					expiry ||
					line.shelfLifeDays != null ||
					(lot.tracking === 'batch' && !lot.without)
				"
				:label="t('stock.bestBefore')"
				:helper-text="
					lot.dateOf
						? t('lots.dateTaken', { code: lot.dateOf })
						: undefined
				"
				optional
			>
				<DatePicker
					:model-value="row.expiresOn"
					:locale="locale"
					clearable
					@update:model-value="lot.setExpiresOn"
				/>
			</Field>
		</div>
		<LotError
			v-if="refusal"
			:entry="lot"
			data-testid="receive-refusal"
			@solved="(left) => (refusal = left)"
			@without="
				() => {
					refusal = '';
					emit('without');
				}
			"
			>{{ refusal }}</LotError
		>
		<Checkbox
			v-if="rest > 0"
			v-model:checked="row.close"
			data-testid="receive-close"
			>{{ t('receipts.closeRest', { amount: amount(rest) }) }}</Checkbox
		>
	</li>
</template>
