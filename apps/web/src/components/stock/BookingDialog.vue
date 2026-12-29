<script setup lang="ts">
	import { computed, ref, useId, watch } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { CircleCheck, ListChecks, Minus, Move } from '@lucide/vue';
	import {
		formatQuantity,
		newMovementId,
		parseQuantity,
	} from '@wirestock/client';
	import { useMutation, useQueryClient } from '@tanstack/vue-query';
	import {
		Alert,
		Button,
		Dialog,
		DialogContent,
		Field,
		Input,
		NativeSelect,
		NumberInput,
	} from '@wirecore/wirelayer-vue';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import {
		bookMutation,
		locationLabel,
		type LocationRow,
	} from '../../lib/stock';
	import { useEntryUnit } from '../../lib/units';
	import type { BookingKind, StockRow } from './types';

	const props = defineProps<{
		spaceId: string;
		type: Exclude<BookingKind, 'receive' | 'open'>;
		locations: LocationRow[];
		/// The row the booking acts on.
		item: StockRow;
		/// The space has a shopping list (empty mentions it).
		shopping?: boolean;
		/// The space has the module `units`: a unit can be chosen.
		units?: boolean;
	}>();
	const emit = defineEmits<{ done: []; cancel: [] }>();
	const { t, locale } = useI18n();
	const queryClient = useQueryClient();
	const formId = useId();

	// Created once per opened dialog and reused on retry, so a double click
	// or a retry books once.
	const movementId = newMovementId();

	const onHand = Number(props.item.quantity);
	const unit = props.item.product.baseUnit;
	const quantity = ref<number | null>(
		props.type === 'adjust' ? onHand : props.type === 'consume' ? 1 : null
	);
	const entry = useEntryUnit(
		() => props.item.product,
		() => props.units && props.type !== 'empty'
	);
	const { unitId } = entry;
	// A count starts with the booked quantity; until something is typed it
	// follows the unit, so 120 pieces never turn into 120 boxes.
	let filled = quantity.value;
	watch(unitId, () => {
		if (props.type !== 'adjust' || quantity.value !== filled) return;
		filled = quantity.value = entry.fromBase(onHand);
	});
	const toLocation = ref('');
	const note = ref('');
	const error = ref('');
	const quantityError = ref(false);

	const icons = {
		consume: Minus,
		move: Move,
		adjust: ListChecks,
		empty: CircleCheck,
	};
	const amount = (n: number) => formatQuantity(n, unit, locale.value);
	const here = computed(() => {
		const l = props.locations.find((l) => l.id === props.item.location.id);
		return l ? locationLabel(l) : props.item.location.name;
	});
	const dateText = (iso: string) =>
		new Intl.DateTimeFormat(locale.value, {
			day: '2-digit',
			month: '2-digit',
			year: 'numeric',
			timeZone: 'UTC',
		}).format(new Date(iso));
	const description = computed(() => {
		const { product, expiresOn, openedOn } = props.item;
		const text =
			props.type === 'consume' && expiresOn
				? t('stock.expiresDescription', {
						name: product.name,
						date: dateText(expiresOn),
					})
				: product.name;
		return openedOn
			? `${text}, ${t('stock.opened', { date: dateText(openedOn) })}`
			: text;
	});
	const targets = computed(() => [
		{ value: '', label: '–' },
		...props.locations
			.filter((l) => l.id !== props.item.location.id)
			.map((l) => ({ value: l.id, label: locationLabel(l) })),
	]);
	const helper = computed(() => {
		const sum = entry.sum(quantity.value);
		if (props.type !== 'adjust')
			return [sum, t('stock.available', { quantity: amount(onHand) })]
				.filter(Boolean)
				.join(' ');
		const booked = [
			sum,
			t('stock.bookedSoFar', { quantity: amount(onHand) }),
		]
			.filter(Boolean)
			.join(' ');
		if (quantity.value == null) return booked;
		// Rounded to the 3 decimals a quantity has; typographic minus.
		const diff =
			Math.round((entry.toBase(quantity.value) - onHand) * 1000) / 1000;
		const difference = new Intl.NumberFormat(locale.value, {
			maximumFractionDigits: 3,
			signDisplay: 'exceptZero',
		})
			.format(diff)
			.replace('-', '\u2212');
		// Beside another unit the difference says what it counts.
		return `${booked} ${t('stock.difference', {
			difference: unitId.value ? `${difference} ${unit}` : difference,
		})}`;
	});

	// Up to 3 decimals; count may be 0, the other bookings need more than 0.
	function submit() {
		quantityError.value = false;
		let q: string | null = null;
		if (props.type !== 'empty') {
			q =
				quantity.value == null
					? null
					: parseQuantity(String(quantity.value));
			if (q === null || (props.type !== 'adjust' && Number(q) === 0)) {
				quantityError.value = true;
				return;
			}
		}
		book.mutate(q);
	}

	const book = useMutation({
		mutationFn: (q: string | null) =>
			gql(bookMutation, {
				input: {
					movementId,
					spaceId: props.spaceId,
					type: props.type,
					productId: props.item.product.id,
					locationId: props.item.location.id,
					// Exactly this row, not every row of the product there.
					stockItemId: props.item.id,
					...(props.type === 'move' && {
						toLocationId: toLocation.value,
					}),
					...(q !== null && { quantity: q, ...entry.input.value }),
					...(note.value && { note: note.value }),
				},
			}),
		onSuccess: async () => {
			await queryClient.invalidateQueries({ queryKey: ['stock'] });
			await queryClient.invalidateQueries({ queryKey: ['movements'] });
			// A booking adds and drops automatic entries.
			await queryClient.invalidateQueries({ queryKey: ['shopping'] });
			emit('done');
		},
		onError: (e) => (error.value = errorText(e)),
	});
</script>

<template>
	<Dialog :open="true" @update:open="(open) => !open && emit('cancel')">
		<DialogContent
			:title="t(`stock.title.${type}`)"
			:description="description"
			:icon="icons[type]"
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
					:label="
						type === 'move'
							? t('stock.fromLocation')
							: t('stock.location')
					"
					disabled
					><Input :model-value="here" data-testid="location"
				/></Field>
				<Field v-if="type === 'move'" :label="t('stock.toLocation')">
					<NativeSelect
						v-model="toLocation"
						data-testid="to-location"
						data-autofocus
						:items="targets"
					/>
				</Field>
				<div v-if="type !== 'empty'" class="flex items-start gap-3">
					<Field
						class="min-w-0 flex-1"
						:label="
							type === 'adjust'
								? t('stock.counted')
								: t('stock.quantity')
						"
						:helper-text="helper"
						:error="
							quantityError
								? t('stock.quantityInvalid')
								: undefined
						"
					>
						<NumberInput
							v-model="quantity"
							:min="0"
							:allow-negative="false"
							:locale="locale"
							:suffix="
								entry.units.value.length ? undefined : unit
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
				<p v-else data-testid="empty-explain">
					{{ t('stock.emptyExplain', { quantity: amount(onHand) }) }}
					<template v-if="shopping">{{
						t('stock.emptyShopping')
					}}</template>
				</p>
				<Field :label="t('stock.note')" optional
					><Input
						v-model="note"
						:data-autofocus="type === 'empty' || undefined"
						data-testid="note"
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
		</DialogContent>
	</Dialog>
</template>
