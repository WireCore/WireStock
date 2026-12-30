<script setup lang="ts">
	import { computed, nextTick, ref, watch } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useQuery } from '@tanstack/vue-query';
	import { X } from '@lucide/vue';
	import {
		formatQuantity,
		newMovementId,
		parseQuantity,
	} from '@wirestock/client';
	import {
		Button,
		DatePicker,
		Field,
		IconButton,
		Input,
		NativeSelect,
	} from '@wirecore/wirelayer-vue';
	import {
		countLineMutation,
		keyOf,
		piles,
		rowText,
		splitPile,
		type CountLine,
		type CountRow,
	} from '../../lib/counts';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import { isTracked, lotsQuery, lotText, withoutText } from '../../lib/lots';
	import { useEntryUnit } from '../../lib/units';

	/// The fields to count one line; leaving them stores it.
	const props = defineProps<{
		spaceId: string;
		countId: string;
		line: CountLine;
		units: boolean;
		/// The space has best-before dates.
		expiry: boolean;
	}>();
	/// `stale`: the stock is another one than on the screen.
	const emit = defineEmits<{ saved: []; stale: [] }>();
	const { t, locale } = useI18n();

	const entry = useEntryUnit(
		() => props.line.product,
		() => props.units
	);
	const { unitId } = entry;
	/// Typed form: no grouping, which would parse as decimals.
	const typed = (n: string | number) =>
		new Intl.NumberFormat(locale.value, {
			useGrouping: false,
			maximumFractionDigits: 3,
		}).format(Number(n));

	/// The rows belong to batches: a sum would not say which was counted.
	const byLot = computed(
		() =>
			isTracked(props.line.product) || props.line.rows.some((r) => r.lot)
	);
	const textFor = (row: CountRow) => rowText(row, props.line.product);

	/// Each best-before date for itself; else one sum.
	const single = ref(false);
	const sum = ref('');
	/// By `keyOf`: the rows can change while somebody types. Always empty at
	/// first: a count sends all of them as counted now, and what was counted
	/// before may not be there any more.
	const rows = ref<Record<string, string>>({});
	/// Rows for a date or a batch that is not in stock.
	const added = ref<CountRow[]>([]);
	const listed = computed(() => piles(props.line.rows));
	const extra = computed(() =>
		piles(
			added.value.filter(
				(a) => !listed.value.some((r) => keyOf(r) === keyOf(a))
			)
		)
	);
	const shown = computed(() => [...listed.value, ...extra.value]);
	const textOf = (r: CountRow) => rows.value[keyOf(r)] ?? '';
	/// What the server has, to tell whether something new was typed.
	const stored = ref('');
	const now = computed(() =>
		JSON.stringify([
			single.value
				? shown.value
						.map((r) => [
							keyOf(r),
							parseQuantity(textOf(r)) ?? textOf(r).trim(),
						])
						// An added date has its own place once it is stored.
						.sort()
				: (parseQuantity(sum.value) ?? sum.value.trim()),
			unitId.value,
		])
	);

	/// Counted before, so the next count needs them too: it replaces this one.
	const missing = () =>
		single.value
			? listed.value.filter((r) => r.counted != null && !textOf(r).trim())
			: [];
	const addedEmpty = () => extra.value.filter((r) => !textOf(r).trim());
	/// Other batches that lie there: named before a count without them is stored.
	const uncounted = () =>
		single.value && byLot.value
			? listed.value.filter(
					(r) =>
						r.counted == null &&
						r.rows.some((of) => Number(of.expected) !== 0) &&
						!textOf(r).trim()
				)
			: [];
	/// The person left them out on purpose.
	const without = ref(false);
	const askWithout = ref(false);

	function load() {
		const [last] = props.line.entries;
		const byRow = props.line.rows.some((r) => r.counted != null);
		const unit =
			!byRow && last?.unitName
				? entry.units.value.find((u) => u.name === last.unitName)
				: undefined;
		single.value = byRow || (byLot.value && !last);
		without.value = askWithout.value = false;
		unitId.value = unit?.id ?? '';
		sum.value =
			last && !byRow
				? typed(unit ? last.unitQuantity! : last.quantity)
				: '';
		rows.value = {};
		added.value = [];
		stored.value = now.value;
	}
	load();
	// Somebody else counted it, or its rows changed: not over what is typed.
	watch(
		() => [props.line.entries[0]?.id, ...props.line.rows.map(keyOf)].join(),
		() => {
			if (now.value === stored.value) load();
		}
	);
	// What was typed for a row that is gone by now stays, to be checked.
	watch(
		() => props.line.rows,
		(after, before) => {
			const keys = new Set([...after, ...added.value].map(keyOf));
			for (const { rows, ...row } of piles(before))
				if (textOf(row).trim() && !keys.has(keyOf(row)))
					added.value.push({
						...row,
						expiresOn:
							rows.find((r) => r.expiresOn)?.expiresOn ?? null,
						expected: '0',
						counted: null,
					});
		}
	);

	/// Exactly the rows behind the fields, null included: the server takes no
	/// other one instead.
	function countedRows() {
		const typedIn = shown.value.flatMap((pile) => {
			const quantity = parseQuantity(textOf(pile));
			return quantity ? [{ pile, quantity }] : [];
		});
		// What the rows of a pile hold is no whole number of boxes.
		const split = typedIn.some(({ pile }) => pile.rows.length > 1);
		const rows = typedIn
			.flatMap(({ pile, quantity }) =>
				split
					? splitPile(pile, entry.toBase(Number(quantity)))
					: [{ row: pile.rows[0]!, quantity }]
			)
			.map(({ row, quantity }) => ({
				row,
				input: {
					expiresOn: row.expiresOn,
					openedOn: row.openedOn,
					lotId: row.lot?.id ?? null,
					quantity,
				},
			}));
		// A row only an earlier count found is taken back by leaving it out.
		const kept = rows.filter(
			({ row, input }) =>
				!(
					row.lot &&
					row.counted != null &&
					Number(row.expected) === 0 &&
					Number(input.quantity) === 0
				)
		);
		return {
			rows: (kept.length ? kept : rows).map((r) => r.input),
			...(!split && entry.input.value),
		};
	}

	const error = ref('');
	const otherDate = ref<string | null>(null);
	const dateThere = ref(false);
	const texts = () => (single.value ? shown.value.map(textOf) : [sum.value]);
	/// The same content keeps its id until it is stored, so sending it again
	/// counts once.
	let sent = { content: '', id: '' };
	/// Whether what is typed is stored now.
	async function store(): Promise<boolean> {
		// A date chosen but not added yet is not lost either.
		addDate();
		if (lotId.value) addLot();
		askWithout.value = false;
		// Also what was typed while the last one was on its way.
		while (now.value !== stored.value) {
			// Emptied: what was counted stays, there is nothing to store.
			if (!extra.value.length && texts().every((text) => !text.trim()))
				break;
			if (texts().some((text) => text.trim() && !parseQuantity(text))) {
				error.value = t('counts.invalid');
				return false;
			}
			const lacking = [
				['counts.rowsMissing', missing()] as const,
				[
					byLot.value ? 'counts.lotMissing' : 'counts.addedMissing',
					addedEmpty(),
				] as const,
				// Asked for last, the person may leave these out.
				...(without.value
					? []
					: [['counts.lotsLeft', uncounted()] as const]),
			].filter(([, of]) => of.length);
			askWithout.value =
				lacking.length === 1 && lacking[0]![0] === 'counts.lotsLeft';
			if (lacking.length) {
				error.value = lacking
					.map(([key, of]) =>
						t(key, { rows: of.map(textFor).join('; ') })
					)
					.join('. ');
				return false;
			}
			const content = now.value;
			const counted = single.value
				? countedRows()
				: {
						quantity: parseQuantity(sum.value),
						...entry.input.value,
					};
			// The rows of a pile may be others by now.
			const payload = JSON.stringify([content, counted]);
			if (sent.content !== payload)
				sent = { content: payload, id: newMovementId() };
			try {
				await gql(countLineMutation, {
					input: {
						id: sent.id,
						countId: props.countId,
						productId: props.line.product.id,
						locationId: props.line.location.id,
						...counted,
					},
				});
			} catch (e) {
				const { reason } = e as { reason?: string };
				if (reason === 'LOT_ROWS' || reason === 'LOT_DATE') {
					error.value = t('counts.changed');
					emit('stale');
				} else error.value = errorText(e);
				return false;
			}
			stored.value = content;
			// The same amounts later are another count.
			sent = { content: '', id: '' };
			emit('saved');
		}
		// Only now: a line that moves up under the pointer loses the click.
		error.value = '';
		return true;
	}
	let running: Promise<boolean> | undefined;
	const save = () =>
		(running ??= store().finally(() => (running = undefined)));
	defineExpose({ save, product: props.line.product.name });

	// Amount and unit belong together: stored once both are left.
	function left(event: FocusEvent) {
		const line = event.currentTarget as HTMLElement;
		const next = event.relatedTarget as Element | null;
		// The calendar belongs to the line, but opens elsewhere in the page.
		if (
			!line.contains(next) &&
			!next?.closest('[data-scope="date-picker"]')
		)
			void save();
	}
	/// The amount on the screen was counted in the unit before: with another one
	/// it has to be entered again. One just typed is meant in the new unit.
	function chooseUnit(id: string) {
		const typedNow = now.value !== stored.value;
		unitId.value = id;
		if (typedNow) return;
		sum.value = '';
		rows.value = {};
		stored.value = now.value;
	}
	function addDate() {
		const expiresOn = otherDate.value;
		if (!expiresOn) return;
		const row = {
			expiresOn,
			openedOn: null,
			lot: null,
			expected: '0',
			counted: null,
		};
		dateThere.value = shown.value.some((r) => keyOf(r) === keyOf(row));
		if (!dateThere.value) added.value.push(row);
		otherDate.value = null;
	}
	const addingLot = ref(false);
	const { data: lotData } = useQuery({
		queryKey: computed(() => [
			'lots',
			props.spaceId,
			props.line.product.id,
		]),
		queryFn: () =>
			gql(lotsQuery, {
				spaceId: props.spaceId,
				productId: props.line.product.id,
			}),
		enabled: addingLot,
	});
	const lots = computed(() => lotData.value?.lots ?? []);
	/// '' none chosen, 'none' goods without a batch.
	const lotId = ref('');
	const lotOpenedOn = ref<string | null>(null);
	const lotThere = ref(false);
	/// The opened packs of the chosen batch that are listed.
	const openedThere = computed(() =>
		shown.value.filter((r) => r.lot?.id === lotId.value && r.openedOn)
	);
	watch([lotId, lotOpenedOn], () => (lotThere.value = false));
	// The day was meant for the batch chosen before.
	watch(lotId, () => (lotOpenedOn.value = null), { flush: 'sync' });
	/// A new row only where the batch has none, or for a pack found opened (or
	/// unopened beside opened ones), as the server takes them.
	function addLot() {
		const lot = lots.value.find((l) => l.id === lotId.value) ?? null;
		const openedOn = lotOpenedOn.value;
		const same = shown.value.filter((r) => r.lot?.id === lot?.id);
		if (same.some((r) => r.openedOn === openedOn)) {
			lotThere.value = true;
			return;
		}
		added.value.push({
			expiresOn: lot?.expiresOn ?? null,
			openedOn,
			lot,
			expected: '0',
			counted: null,
		});
		lotId.value = '';
		lotOpenedOn.value = null;
		void focus('[data-testid="count-row"]');
	}
	const root = ref<HTMLElement>();
	/// The last field of the kind; a button that goes would leave no focus.
	async function focus(selector: string) {
		await nextTick();
		[...root.value!.querySelectorAll<HTMLElement>(selector)]
			.at(-1)
			?.focus();
	}
	function startLot() {
		addingLot.value = true;
		void focus('[data-testid="count-lot"]');
	}
	/// Stores without the batches that were not counted.
	function saveWithout() {
		without.value = true;
		void save();
	}
	function removeDate(row: CountRow) {
		added.value = added.value.filter((r) => keyOf(r) !== keyOf(row));
		delete rows.value[keyOf(row)];
		dateThere.value = false;
		error.value = '';
	}
	async function toggle() {
		if (!(await save())) return;
		single.value = !single.value;
		added.value = [];
		dateThere.value = false;
		lotId.value = '';
		// Nothing typed yet in the other fields.
		stored.value = now.value;
	}
	const last = (counted: string) =>
		t('counts.last', {
			quantity: formatQuantity(
				Number(counted),
				props.line.product.baseUnit,
				locale.value
			),
		});
	const name = computed(() =>
		t('counts.countedOf', { name: props.line.product.name })
	);
</script>

<template>
	<div ref="root" class="flex min-w-0 flex-col gap-1.5" @focusout="left">
		<div class="flex items-start gap-2">
			<Input
				v-if="!single"
				v-model="sum"
				inputmode="decimal"
				class="min-w-0 flex-1 sm:max-w-44"
				:placeholder="t('stock.quantity')"
				:suffix="
					entry.units.value.length ? undefined : line.product.baseUnit
				"
				:invalid="!!error"
				:aria-label="name"
				data-testid="count-quantity"
				@keydown.enter="save"
			/>
			<NativeSelect
				v-if="entry.units.value.length"
				:model-value="unitId"
				class="w-32 shrink-0"
				:aria-label="`${name}: ${t('stock.unit')}`"
				:items="entry.items.value"
				data-testid="count-unit"
				@update:model-value="chooseUnit"
			/>
		</div>
		<span
			v-if="!single && !sum.trim() && line.counted != null"
			class="text-[13px] text-muted"
			>{{ last(line.counted) }}</span
		>
		<template v-if="single">
			<div
				v-for="row in shown"
				:key="keyOf(row)"
				class="flex items-center gap-1"
				:class="byLot ? 'sm:max-w-104' : 'sm:max-w-80'"
			>
				<label
					class="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[13px]"
					:class="byLot && 'max-sm:flex-col max-sm:items-start'"
				>
					<span class="flex min-w-0 flex-col text-muted"
						>{{ textFor(row) }}
						<span v-if="row.counted != null">{{
							last(row.counted)
						}}</span></span
					>
					<Input
						v-model="rows[keyOf(row)]"
						inputmode="decimal"
						class="w-32"
						:invalid="!!error"
						:aria-label="`${name}, ${textFor(row)}`"
						data-testid="count-row"
						@keydown.enter="save"
					/>
				</label>
				<IconButton
					v-if="extra.includes(row)"
					:icon="X"
					variant="text"
					size="sm"
					:label="t('counts.removeDate', { row: textFor(row) })"
					data-testid="count-remove-date"
					@click="removeDate(row)"
				/>
			</div>
			<Button
				v-if="byLot && !addingLot"
				variant="text"
				size="sm"
				class="self-start"
				data-testid="count-add-lot"
				@click="startLot"
				>{{ t('counts.addLot') }}</Button
			>
			<div
				v-else-if="byLot"
				class="flex flex-col gap-3 rounded-lg border border-line p-3 sm:max-w-96"
			>
				<Field
					:label="t('counts.addLot')"
					:helper-text="t('counts.addLotHint')"
					:error="lotThere ? t('counts.lotThere') : undefined"
				>
					<NativeSelect
						v-model="lotId"
						data-testid="count-lot"
						:items="[
							{ value: '', label: t('counts.chooseLot') },
							...lots.map((l) => ({
								value: l.id,
								label: lotText(l),
							})),
							...(shown.some((r) => !r.lot && !r.openedOn)
								? []
								: [
										{
											value: 'none',
											label: withoutText(
												line.product.tracking
											),
										},
									]),
						]"
					/>
				</Field>
				<p v-if="openedThere.length" class="text-[13px] text-muted">
					{{
						t('counts.lotThereOpened', {
							rows: openedThere.map(textFor).join('; '),
						})
					}}
				</p>
				<Field
					v-if="expiry && lotId && lotId !== 'none'"
					:label="t('counts.addLotOpened')"
					:helper-text="t('counts.addLotOpenedHint')"
					optional
				>
					<DatePicker
						v-model="lotOpenedOn"
						:locale="locale"
						clearable
					/>
				</Field>
				<Button
					variant="outline"
					size="sm"
					class="self-start"
					:disabled="!lotId"
					data-testid="count-lot-submit"
					@click="addLot"
					>{{ t('counts.addLotSubmit') }}</Button
				>
			</div>
			<div
				v-else-if="expiry"
				class="flex flex-wrap items-start gap-2"
				data-testid="count-other-date"
			>
				<Field
					:label="t('counts.otherDate')"
					:error="dateThere ? t('counts.dateThere') : undefined"
					class="min-w-0 flex-1 sm:max-w-80"
				>
					<DatePicker v-model="otherDate" :locale="locale" />
				</Field>
				<!-- Not on its own while a date is typed: half of one may be a date. -->
				<Button
					variant="outline"
					class="mt-6"
					data-testid="count-add-date"
					@click="addDate"
					>{{ t('counts.addDate') }}</Button
				>
			</div>
		</template>
		<Button
			v-if="line.rows.length > 1 || single || expiry"
			variant="text"
			size="sm"
			class="self-start"
			data-testid="count-single"
			@click="toggle"
			>{{ t(single ? 'counts.asSum' : 'counts.byRow') }}</Button
		>
		<p v-if="error" role="alert" class="text-[13px] text-danger">
			{{ error }}
			<button
				v-if="askWithout"
				type="button"
				class="underline max-sm:min-h-11"
				data-testid="count-without"
				@click="saveWithout"
			>
				{{ t('counts.without') }}
			</button>
			<button
				v-else
				type="button"
				class="underline max-sm:min-h-11"
				data-testid="count-retry"
				@click="save"
			>
				{{ t('counts.retry') }}
			</button>
		</p>
	</div>
</template>
