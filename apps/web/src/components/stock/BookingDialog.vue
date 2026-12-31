<script setup lang="ts">
	import { computed, ref, useId, watch } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { CircleCheck, ListChecks, Minus, Move } from '@lucide/vue';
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
		Dialog,
		DialogContent,
		Field,
		Input,
		NativeSelect,
		NumberInput,
		RadioCard,
		RadioGroup,
		toast,
	} from '@wirecore/wirelayer-vue';
	import { useDebounced } from '../../lib/debounced';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import {
		bestBefore,
		byLot,
		dayText,
		isTracked,
		lotLabel,
		partsText,
		withdrawalPlanQuery,
	} from '../../lib/lots';
	import {
		bookMutation,
		locationLabel,
		stockQuery,
		type LocationRow,
	} from '../../lib/stock';
	import type { ProjectName } from '../../lib/projects';
	import { useEntryUnit } from '../../lib/units';
	import ProjectField from '../projects/ProjectField.vue';
	import type { BookingKind, StockRow, TakeFrom } from './types';

	const props = defineProps<{
		spaceId: string;
		type: Exclude<BookingKind, 'receive' | 'open'>;
		locations: LocationRow[];
		/// The row the booking acts on.
		item: StockRow;
		/// For a tracked product: what is chosen at first, else that row.
		take?: TakeFrom;
		/// The space has a shopping list (empty mentions it).
		shopping?: boolean;
		/// The space has the module `units`: a unit can be chosen.
		units?: boolean;
		/// The space has the module `projects`: a withdrawal can be for one.
		projects?: boolean;
		/// Chosen at first.
		project?: ProjectName;
	}>();
	const emit = defineEmits<{ done: []; cancel: [] }>();
	const { t, locale } = useI18n();
	const queryClient = useQueryClient();
	const formId = useId();

	// Created once per opened dialog and reused on retry, so a double click
	// or a retry books once.
	const movementId = newMovementId();

	const unit = props.item.product.baseUnit;
	const partsOf = (parts: Parameters<typeof partsText>[0]) =>
		partsText(parts, props.item.product);

	// Of a tracked product other batches may lie at the place.
	const choosable =
		(props.type === 'consume' || props.type === 'move') &&
		(isTracked(props.item.product) || !!props.item.lot);
	const { data: there } = useQuery({
		queryKey: [
			'stock',
			props.spaceId,
			props.item.location.id,
			'booking',
			props.item.product.id,
		],
		queryFn: () =>
			gql(stockQuery, {
				spaceId: props.spaceId,
				locationId: props.item.location.id,
				includeSublocations: false,
				productId: props.item.product.id,
				sort: 'EXPIRES_ON',
			}),
		enabled: choosable,
	});
	const rows = computed<StockRow[]>(() => there.value?.stock ?? [props.item]);
	const sumOf = (list: StockRow[]) =>
		Math.round(
			list.reduce((sum, r) => sum + Number(r.quantity), 0) * 1000
		) / 1000;
	const choice = ref<string | null>(
		props.take === 'oldest' ? 'oldest' : 'one'
	);
	const oldest = computed(() => choosable && choice.value === 'oldest');
	const chosen = ref(
		props.take === 'lot' && props.item.lot
			? `lot:${props.item.lot.id}`
			: `row:${props.item.id}`
	);
	/// What can be named: each batch as a whole, rows without one, and the row
	/// the dialog was opened from.
	const options = computed(() => {
		const own = (props.take ?? 'row') === 'row' ? props.item.id : '';
		const found = new Map<string, StockRow[]>();
		for (const row of rows.value) {
			const { lot } = row;
			const same = rows.value.filter((r) => lot && r.lot?.id === lot.id);
			if (row.id === own || !lot) found.set(`row:${row.id}`, [row]);
			// Chosen as a batch it stays one, also when one row of it is left.
			if (
				lot &&
				(row.id !== own ||
					same.length > 1 ||
					chosen.value === `lot:${lot.id}`)
			)
				found.set(`lot:${lot.id}`, same);
		}
		return [...found].map(([value, list]) => {
			const row = list[0]!;
			const single = value.startsWith('row:');
			const until = bestBefore(row);
			return {
				value,
				list,
				label: [
					lotLabel(row),
					until &&
						t('stock.bestBeforeDate', { date: dayText(until) }),
					single &&
						row.openedOn &&
						t('stock.opened', { date: dayText(row.openedOn) }),
					formatQuantity(sumOf(list), unit, locale.value),
					single &&
						row.lot &&
						found.has(`lot:${row.lot.id}`) &&
						t('lots.onlyRow'),
				]
					.filter(Boolean)
					.join(', '),
			};
		});
	});
	/// Undefined when it is gone meanwhile: never another one instead.
	const picked = computed(() =>
		options.value.find((o) => o.value === chosen.value)
	);
	const chosenName = ref(lotLabel(props.item) || props.item.product.name);
	const gone = computed(() => choosable && !oldest.value && !picked.value);
	function choose(value: string) {
		if (!value) return;
		chosen.value = value;
		chosenName.value =
			lotLabel(picked.value!.list[0]!) || props.item.product.name;
	}
	/// Only the row of the dialog is there, which the description names.
	const onlyOwn = computed(
		() => rows.value.length === 1 && rows.value[0]!.id === props.item.id
	);
	const choosing = computed(
		() => choosable && (gone.value || !onlyOwn.value)
	);
	const source = computed(() => {
		if (oldest.value) return {};
		const [kind, id] = (choosable && picked.value?.value.split(':')) || [];
		// Exactly this row, not every row of the product there.
		return kind === 'lot'
			? { lotId: id }
			: { stockItemId: id ?? props.item.id };
	});
	const onHand = computed(() => {
		if (!choosable) return Number(props.item.quantity);
		return sumOf(oldest.value ? rows.value : (picked.value?.list ?? []));
	});
	const quantity = ref<number | null>(
		props.type === 'adjust'
			? onHand.value
			: props.type === 'consume'
				? 1
				: null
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
		filled = quantity.value = entry.fromBase(onHand.value);
	});
	const toLocation = ref('');
	const note = ref('');
	const project = ref<ProjectName | null>(props.project ?? null);
	const projectField = ref<{ ready: () => boolean }>();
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
		const { product, openedOn, lot } = props.item;
		if (choosing.value) {
			const lots = new Set(rows.value.map((r) => r.lot?.id));
			const all = amount(sumOf(rows.value));
			return `${product.name}, ${
				lots.has(undefined) || lots.size < 2
					? all
					: t('lots.inBatches', { quantity: all }, lots.size)
			}`;
		}
		const expiresOn = bestBefore(props.item);
		const name = [product.name, lotLabel(props.item)]
			.filter(Boolean)
			.join(', ');
		const text =
			(props.type === 'consume' || lot) && expiresOn
				? t('stock.expiresDescription', {
						name,
						date: dateText(expiresOn),
					})
				: name;
		return openedOn
			? `${text}, ${t('stock.opened', { date: dateText(openedOn) })}`
			: text;
	});
	// The plan follows the amount after a typing pause; one for another amount
	// is not shown.
	const planned = computed(() =>
		oldest.value && quantity.value
			? String(entry.toBase(quantity.value))
			: ''
	);
	const asked = useDebounced(planned);
	const { data: planData, isPending: planPending } = useQuery({
		queryKey: computed(() => [
			'stock',
			props.spaceId,
			props.item.location.id,
			'plan',
			props.item.product.id,
			asked.value,
		]),
		queryFn: () =>
			gql(withdrawalPlanQuery, {
				spaceId: props.spaceId,
				productId: props.item.product.id,
				locationId: props.item.location.id,
				quantity: asked.value,
			}),
		enabled: () => !!asked.value,
	});
	const plan = computed(() =>
		planned.value && planned.value === asked.value
			? (planData.value?.withdrawalPlan ?? [])
			: []
	);
	/// Not booked before the person could see what it takes.
	const planLoading = computed(
		() =>
			!!planned.value &&
			(planned.value !== asked.value || planPending.value)
	);
	const blocked = computed(
		() => gone.value || planLoading.value || book.isPending.value
	);
	/// The batches with a date that the plan uses up here.
	const usedUp = computed(() =>
		byLot(plan.value).flatMap(({ lot, quantity }) => {
			const list = rows.value.filter((r) => lot && r.lot?.id === lot.id);
			const until = list[0]?.lot?.expiresOn;
			if (!until || quantity < sumOf(list)) return [];
			const today = todayIso(new Date());
			return t(
				until.slice(0, 10) < today
					? 'lots.usedUpExpired'
					: 'lots.usedUp',
				{ code: lot!.code, date: dayText(until) }
			);
		})
	);
	const targets = computed(() => [
		{ value: '', label: '–' },
		...props.locations
			.filter((l) => l.id !== props.item.location.id)
			.map((l) => ({ value: l.id, label: locationLabel(l) })),
	]);
	const helper = computed(() => {
		const sum = entry.sum(quantity.value);
		if (props.type !== 'adjust')
			return [
				sum,
				t('stock.available', { quantity: amount(onHand.value) }),
			]
				.filter(Boolean)
				.join(' ');
		const booked = [
			sum,
			t('stock.bookedSoFar', { quantity: amount(onHand.value) }),
		]
			.filter(Boolean)
			.join(' ');
		if (quantity.value == null) return booked;
		// Rounded to the 3 decimals a quantity has; typographic minus.
		const diff =
			Math.round((entry.toBase(quantity.value) - onHand.value) * 1000) /
			1000;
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
		if (blocked.value) return;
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
		if (projectField.value?.ready() === false) return;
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
					...source.value,
					...(props.type === 'move' && {
						toLocationId: toLocation.value,
					}),
					...(q !== null && { quantity: q, ...entry.input.value }),
					...(note.value && { note: note.value }),
					...(project.value && { projectId: project.value.id }),
				},
			}),
		onSuccess: async ({ book }) => {
			// Somebody else may have booked since the plan was made.
			const parts = book.movement.parts ?? [];
			if (choosable && parts.length)
				toast({
					type: 'success',
					title: t(
						props.type === 'move' ? 'lots.moved' : 'lots.taken'
					),
					description: partsOf(parts),
				});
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
				<p v-if="type === 'empty'" data-testid="empty-explain">
					{{ t('stock.emptyExplain', { quantity: amount(onHand) }) }}
					<template v-if="shopping">{{
						t('stock.emptyShopping')
					}}</template>
				</p>
				<template v-if="choosing">
					<RadioGroup
						v-model="choice"
						:label="t('lots.code')"
						:columns="1"
					>
						<RadioCard
							value="oldest"
							:title="t('lots.oldest')"
							:description="partsOf(plan) || t('lots.oldestHint')"
							data-testid="take-oldest"
						/>
						<RadioCard
							value="one"
							:title="t('lots.pick')"
							:description="t('lots.pickHint')"
							data-testid="take-one"
						/>
					</RadioGroup>
					<span
						class="sr-only"
						aria-live="polite"
						data-testid="plan-live"
						>{{ partsOf(plan) }}</span
					>
					<Alert v-if="gone" status="warn" data-testid="lot-gone">{{
						t('lots.gone', { name: chosenName })
					}}</Alert>
					<NativeSelect
						v-if="!oldest"
						:model-value="picked?.value ?? ''"
						:aria-label="t('lots.code')"
						:items="[
							...(gone
								? [{ value: '', label: t('counts.chooseLot') }]
								: []),
							...options,
						]"
						data-testid="pick-lot"
						@update:model-value="choose"
					/>
					<Alert v-if="usedUp.length" status="info">{{
						usedUp.join(' ')
					}}</Alert>
				</template>
				<ProjectField
					v-if="type === 'consume' && projects"
					ref="projectField"
					v-model="project"
					:space-id="spaceId"
				/>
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
					:disabled="blocked"
					data-testid="book-submit"
					>{{ t('stock.book') }}</Button
				>
			</template>
		</DialogContent>
	</Dialog>
</template>
