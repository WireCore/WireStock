<script setup lang="ts">
	import { computed, ref, useId } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { PackageOpen } from '@lucide/vue';
	import {
		formatQuantity,
		newMovementId,
		parseQuantity,
	} from '@wirestock/client';
	import { useMutation, useQueryClient } from '@tanstack/vue-query';
	import {
		Alert,
		Button,
		Checkbox,
		DatePicker,
		Dialog,
		DialogContent,
		Field,
		NativeSelect,
		NumberInput,
		toast,
	} from '@wirecore/wirelayer-vue';
	import {
		productOpenedDaysQuery,
		updateProductMutation,
	} from '../../lib/catalog';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import { bestBefore, lotLabel } from '../../lib/lots';
	import { bookMutation, stockQuery } from '../../lib/stock';
	import { useEntryUnit } from '../../lib/units';
	import type { StockRow } from './types';

	const props = defineProps<{
		spaceId: string;
		/// The unopened row to take from.
		item: StockRow;
		/// The space's time zone: its today is the latest day.
		timezone: string;
		/// The space has the module `units`: a unit can be chosen.
		units?: boolean;
		/// Managers may keep the entered days at a product that has none.
		canSaveDays?: boolean;
	}>();
	const emit = defineEmits<{ done: []; cancel: [] }>();
	const { t, locale } = useI18n();
	const queryClient = useQueryClient();
	const formId = useId();

	// Created once per opened dialog and reused on retry, so a double click
	// or a retry books once.
	const movementId = newMovementId();

	const product = props.item.product;
	const onHand = ref(Number(props.item.quantity));
	const oldDate = bestBefore(props.item)?.slice(0, 10) ?? null;
	const suggestedDays = product.openedLifeDays ?? null;
	// en-CA writes YYYY-MM-DD.
	const today = new Intl.DateTimeFormat('en-CA', {
		timeZone: props.timezone,
	}).format(new Date());

	const openedOn = ref<string | null>(today);
	const days = ref<number | null>(suggestedDays);
	const quantity = ref<number | null>(Math.min(1, onHand.value));
	const saveDays = ref(false);
	const entry = useEntryUnit(
		() => product,
		() => props.units
	);
	const { unitId } = entry;
	const error = ref('');
	const submitted = ref(false);

	const amount = (n: number) =>
		formatQuantity(n, product.baseUnit, locale.value);
	const dateText = (iso: string) =>
		new Intl.DateTimeFormat(locale.value, {
			day: '2-digit',
			month: '2-digit',
			year: 'numeric',
			timeZone: 'UTC',
		}).format(new Date(iso));

	const description = [
		product.name,
		lotLabel(props.item),
		props.item.location.name,
		oldDate && t('stock.bestBeforeDate', { date: dateText(oldDate) }),
	]
		.filter(Boolean)
		.join(', ');

	const dateError = computed(() => !openedOn.value || openedOn.value > today);
	// The field takes whole numbers from 0 on; more is refused by the server.
	const daysError = computed(() => (days.value ?? 0) > 36_500);
	/// The date the opened amount gets, by the server's rule: the earlier of
	/// the old one and the day of opening plus the days.
	const newDate = computed(() => {
		if (days.value === null || daysError.value || dateError.value)
			return oldDate;
		const d = new Date(openedOn.value!);
		d.setUTCDate(d.getUTCDate() + days.value);
		const until = d.toISOString().slice(0, 10);
		return oldDate && oldDate < until ? oldDate : until;
	});
	const daysHelper = computed(() =>
		[
			days.value !== null &&
				days.value === suggestedDays &&
				t('stock.openSuggested'),
			newDate.value &&
				t(
					days.value === null
						? 'stock.openSameDate'
						: oldDate
							? 'stock.openEarlierDate'
							: 'stock.openNewDate',
					{ date: dateText(newDate.value) }
				),
		]
			.filter(Boolean)
			.join(' ')
	);

	const parsed = computed(() =>
		quantity.value === null ? null : parseQuantity(String(quantity.value))
	);
	const quantityError = computed(() => {
		if (entry.toBase(quantity.value ?? 0) > onHand.value)
			return t('stock.openTooMuch', { quantity: amount(onHand.value) });
		return submitted.value && !Number(parsed.value)
			? t('stock.quantityInvalid')
			: '';
	});
	const quantityHelper = computed(() => {
		// Rounded to the 3 decimals a quantity has.
		const rest =
			Math.round(
				(onHand.value - entry.toBase(quantity.value ?? 0)) * 1000
			) / 1000;
		return [
			entry.sum(quantity.value),
			rest > 0 &&
				t(
					'stock.openRest',
					{ quantity: amount(rest) },
					rest > 1 ? 2 : 1
				),
		]
			.filter(Boolean)
			.join(' ');
	});
	const offerDays = computed(
		() =>
			props.canSaveDays &&
			suggestedDays === null &&
			days.value !== null &&
			!daysError.value
	);

	/// The stock is booked already, so a failure here only tells.
	async function keepDays() {
		const ids = { spaceId: props.spaceId, id: product.id };
		try {
			const current = (await gql(productOpenedDaysQuery, ids)).product;
			// Someone else was faster: theirs stays.
			if (current.openedLifeDays != null) return;
			await gql(updateProductMutation, {
				...ids,
				input: {
					openedLifeDays: days.value,
					revision: current.revision,
				},
			});
		} catch {
			toast({ type: 'error', title: t('stock.openDaysFailed') });
		}
	}

	function submit() {
		submitted.value = true;
		if (
			dateError.value ||
			daysError.value ||
			quantityError.value ||
			!parsed.value
		)
			return;
		book.mutate(parsed.value);
	}
	const book = useMutation({
		mutationFn: (q: string) =>
			gql(bookMutation, {
				input: {
					movementId,
					spaceId: props.spaceId,
					type: 'open',
					productId: product.id,
					locationId: props.item.location.id,
					stockItemId: props.item.id,
					quantity: q,
					...entry.input.value,
					openedOn: openedOn.value,
					// The date shown; null keeps the row's, also over the
					// product's days.
					expiresOn: newDate.value,
				},
			}),
		onSuccess: async () => {
			if (saveDays.value && offerDays.value) {
				await keepDays();
				await queryClient.invalidateQueries({ queryKey: ['catalog'] });
			}
			await queryClient.invalidateQueries({ queryKey: ['stock'] });
			await queryClient.invalidateQueries({ queryKey: ['movements'] });
			emit('done');
		},
		onError: async (e) => {
			error.value = errorText(e);
			if ((e as { reason?: string }).reason !== 'NOT_ENOUGH') return;
			// Someone else took from the row: go on with what is left.
			void queryClient.invalidateQueries({ queryKey: ['stock'] });
			const { stock } = await gql(stockQuery, {
				spaceId: props.spaceId,
				locationId: props.item.location.id,
			});
			onHand.value = Number(
				stock.find((r) => r.id === props.item.id)?.quantity ?? 0
			);
		},
	});
</script>

<template>
	<Dialog :open="true" @update:open="(open) => !open && emit('cancel')">
		<DialogContent
			:title="t('stock.title.open')"
			:description="description"
			:icon="PackageOpen"
			size="lg"
			class="ws-touch"
		>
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
				<Field
					:label="t('stock.openedOnLabel')"
					:error="dateError ? t('stock.openDateInvalid') : undefined"
				>
					<DatePicker
						v-model="openedOn"
						:locale="locale"
						:max="today"
						:clearable="false"
						required
					/>
				</Field>
				<Field
					:label="t('stock.openedLifeDays')"
					:helper-text="daysHelper || undefined"
					:error="daysError ? t('stock.openDaysInvalid') : undefined"
				>
					<NumberInput
						v-model="days"
						:min="0"
						:allow-negative="false"
						:allow-decimal="false"
						:locale="locale"
						:suffix="t('catalog.days')"
						:classes="{ button: 'max-sm:w-11' }"
						data-testid="opened-days"
					/>
				</Field>
				<Checkbox
					v-if="offerDays"
					v-model:checked="saveDays"
					:classes="{ base: 'max-sm:min-h-11 max-sm:items-center' }"
					data-testid="save-days"
					>{{ t('stock.openSaveDays') }}</Checkbox
				>
				<div class="flex items-start gap-3">
					<Field
						class="min-w-0 flex-1"
						:label="t('stock.quantity')"
						:helper-text="quantityHelper || undefined"
						:error="quantityError || undefined"
					>
						<NumberInput
							v-model="quantity"
							:min="0"
							:allow-negative="false"
							:locale="locale"
							:suffix="
								entry.units.value.length
									? undefined
									: product.baseUnit
							"
							required
							:classes="{ button: 'max-sm:w-11' }"
							data-testid="quantity"
							data-autofocus
						/>
					</Field>
					<Field
						v-if="entry.units.value.length"
						:label="t('stock.unit')"
						class="w-36 shrink-0"
					>
						<NativeSelect
							v-model="unitId"
							data-testid="quantity-unit"
							:items="entry.items.value"
						/>
					</Field>
				</div>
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
					>{{ t('common.save') }}</Button
				>
			</template>
		</DialogContent>
	</Dialog>
</template>
