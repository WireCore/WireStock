<script setup lang="ts">
	import { computed, ref, watch } from 'vue';
	import { useI18n } from 'vue-i18n';
	import {
		formatQuantity,
		newMovementId,
		parseQuantity,
	} from '@wirestock/client';
	import { Button, Input, NativeSelect } from '@wirecore/wirelayer-vue';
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
	const textOf = (r: CountRow) => rows.value[keyOf(r)] ?? '';
	/// What the server has, to tell whether something new was typed.
	const stored = ref('');
	const now = computed(() =>
		JSON.stringify([
			single.value
				? props.line.rows.map((r) => [
						keyOf(r),
						parseQuantity(textOf(r)) ?? textOf(r).trim(),
					])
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
	const texts = () =>
		single.value ? props.line.rows.map(textOf) : [sum.value];
	/// The same content keeps its id until it is stored, so sending it again
	/// counts once.
	let sent = { content: '', id: '' };
	/// Whether what is typed is stored now.
	async function store(): Promise<boolean> {
		// Also what was typed while the last one was on its way.
		while (now.value !== stored.value) {
			// Emptied: what was counted stays, there is nothing to store.
			if (texts().every((text) => !text.trim())) break;
			if (texts().some((text) => text.trim() && !parseQuantity(text))) {
				error.value = t('counts.invalid');
				return false;
			}
			if (missing().length) {
				error.value = t('counts.rowsMissing', {
					rows: missing().map(rowText).join('; '),
				});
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
									rows: props.line.rows.flatMap((r) => {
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
		if (!line.contains(event.relatedTarget as Node | null)) void save();
	}
	async function toggle() {
		if (!(await save())) return;
		single.value = !single.value;
		// Nothing typed yet in the other fields.
		stored.value = now.value;
	}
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
				v-model="unitId"
				class="w-32 shrink-0"
				:aria-label="`${name}: ${t('stock.unit')}`"
				:items="entry.items.value"
				data-testid="count-unit"
			/>
		</div>
		<template v-if="single">
			<label
				v-for="row in line.rows"
				:key="keyOf(row)"
				class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[13px] sm:max-w-80"
			>
				<span class="flex min-w-0 flex-col text-muted"
					>{{ rowText(row) }}
					<span v-if="row.counted != null">{{
						t('counts.last', {
							quantity: formatQuantity(
								Number(row.counted),
								line.product.baseUnit,
								locale
							),
						})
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
		</template>
		<Button
			v-if="line.rows.length > 1 || single"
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
