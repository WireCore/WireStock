<script setup lang="ts">
	import { computed, ref, watch } from 'vue';
	import { useI18n } from 'vue-i18n';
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
		rowText,
		type CountLine,
		type CountRow,
	} from '../../lib/counts';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import { useEntryUnit } from '../../lib/units';

	/// The fields to count one line; leaving them stores it.
	const props = defineProps<{
		countId: string;
		line: CountLine;
		units: boolean;
		/// The space has best-before dates.
		expiry: boolean;
	}>();
	const emit = defineEmits<{ saved: [] }>();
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

	/// Each best-before date for itself; else one sum.
	const single = ref(false);
	const sum = ref('');
	/// By `keyOf`: the rows can change while somebody types. Always empty at
	/// first: a count sends all of them as counted now, and what was counted
	/// before may not be there any more.
	const rows = ref<Record<string, string>>({});
	const keyOf = (r: CountRow) => `${r.expiresOn}|${r.openedOn}`;
	/// Rows for a date that is not in stock.
	const added = ref<CountRow[]>([]);
	const extra = computed(() =>
		added.value.filter(
			(a) => !props.line.rows.some((r) => keyOf(r) === keyOf(a))
		)
	);
	const shown = computed(() => [...props.line.rows, ...extra.value]);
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
			? props.line.rows.filter(
					(r) => r.counted != null && !textOf(r).trim()
				)
			: [];
	const addedEmpty = () => extra.value.filter((r) => !textOf(r).trim());

	function load() {
		const [last] = props.line.entries;
		const byRow = props.line.rows.some((r) => r.counted != null);
		const unit =
			!byRow && last?.unitName
				? entry.units.value.find((u) => u.name === last.unitName)
				: undefined;
		single.value = byRow;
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
				['counts.addedMissing', addedEmpty()] as const,
			].filter(([, of]) => of.length);
			if (lacking.length) {
				error.value = lacking
					.map(([key, of]) =>
						t(key, { rows: of.map(rowText).join('; ') })
					)
					.join('. ');
				return false;
			}
			const content = now.value;
			if (sent.content !== content)
				sent = { content, id: newMovementId() };
			try {
				await gql(countLineMutation, {
					input: {
						id: sent.id,
						countId: props.countId,
						productId: props.line.product.id,
						locationId: props.line.location.id,
						...(single.value
							? {
									rows: shown.value.flatMap((r) => {
										const quantity = parseQuantity(
											textOf(r)
										);
										const { expiresOn, openedOn } = r;
										return quantity
											? [
													{
														expiresOn,
														openedOn,
														quantity,
													},
												]
											: [];
									}),
								}
							: { quantity: parseQuantity(sum.value) }),
						...entry.input.value,
					},
				});
			} catch (e) {
				error.value = errorText(e);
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
		const row = { expiresOn, openedOn: null, expected: '0', counted: null };
		dateThere.value = shown.value.some((r) => keyOf(r) === keyOf(row));
		if (!dateThere.value) added.value.push(row);
		otherDate.value = null;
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
	<div class="flex min-w-0 flex-col gap-1.5" @focusout="left">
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
				class="flex items-center gap-1 sm:max-w-80"
			>
				<label
					class="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[13px]"
				>
					<span class="flex min-w-0 flex-col text-muted"
						>{{ rowText(row) }}
						<span v-if="row.counted != null">{{
							last(row.counted)
						}}</span></span
					>
					<Input
						v-model="rows[keyOf(row)]"
						inputmode="decimal"
						class="w-32"
						:invalid="!!error"
						:aria-label="`${name}, ${rowText(row)}`"
						data-testid="count-row"
						@keydown.enter="save"
					/>
				</label>
				<IconButton
					v-if="extra.includes(row)"
					:icon="X"
					variant="text"
					size="sm"
					:label="t('counts.removeDate', { row: rowText(row) })"
					data-testid="count-remove-date"
					@click="removeDate(row)"
				/>
			</div>
			<div
				v-if="expiry"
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
