<script setup lang="ts">
	import { computed, nextTick, ref, watch } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useQueryClient } from '@tanstack/vue-query';
	import {
		formatQuantity,
		newMovementId,
		parseQuantity,
	} from '@wirestock/client';
	import { Button, Checkbox, Input } from '@wirecore/wirelayer-vue';
	import {
		countLineMutation,
		keyOf,
		rowText,
		type CountLine,
		type CountRow,
	} from '../../lib/counts';
	import type { DeviceRow } from '../../lib/devices';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import { withoutText } from '../../lib/lots';
	import { bookMutation } from '../../lib/stock';
	import FindDevice from '../stock/FindDevice.vue';

	/// Counts a product with serial numbers: the devices that are there are
	/// ticked, goods without a number are counted. Stored by its button, as an
	/// unticked device counts as not found.
	const props = defineProps<{
		spaceId: string;
		countId: string;
		line: CountLine;
	}>();
	/// `stale`: the stock is another one than on the screen.
	const emit = defineEmits<{ saved: []; stale: [] }>();
	const { t, locale } = useI18n();
	const queryClient = useQueryClient();

	const order = new Intl.Collator(undefined, { numeric: true });
	type Device = { id: string; code: string; rows: CountRow[] };
	/// All of the line, each once: one opened since the first count has two
	/// rows. Where it lies now comes first: the row nobody counted yet, or the
	/// one that is expected.
	const devices = computed(() => {
		const byId = new Map<string, Device>();
		for (const row of props.line.rows) {
			if (row.lot?.kind !== 'serial') continue;
			const { id, code } = row.lot;
			const known = byId.get(id);
			if (known) known.rows.push(row);
			else byId.set(id, { id, code, rows: [row] });
		}
		const now = (r: CountRow) =>
			r.counted == null ? 2 : Number(Number(r.expected) > 0);
		for (const { rows } of byId.values())
			rows.sort((a, b) => now(b) - now(a));
		return [...byId.values()].sort((a, b) => order.compare(a.code, b.code));
	});
	const wasFound = (d: Device) => d.rows.some((r) => Number(r.counted) > 0);
	/// Found here now, by their number.
	const added = ref<{ id: string; code: string }[]>([]);
	const extra = computed(() =>
		added.value.filter((a) => !devices.value.some((d) => d.id === a.id))
	);
	const all = computed<Device[]>(() => [
		...devices.value,
		...extra.value.map((a) => ({ ...a, rows: [] })),
	]);
	const ticked = ref(new Set<string>());
	function tick(id: string, on: boolean) {
		if (on) ticked.value.add(id);
		else ticked.value.delete(id);
	}

	const goods = computed(() =>
		props.line.rows.filter((r) => r.lot?.kind !== 'serial')
	);
	/// Goods without a serial number, one empty row where there are none.
	const unnamed = computed<CountRow[]>(() => {
		const rows = goods.value;
		return rows.length
			? rows
			: [
					{
						expiresOn: null,
						openedOn: null,
						lot: null,
						expected: '0',
						counted: null,
					},
				];
	});
	/// By `keyOf`: the rows can change while somebody types.
	const texts = ref<Record<string, string>>({});
	const textOf = (r: CountRow) => texts.value[keyOf(r)] ?? '';
	const nameOf = (r: CountRow) =>
		unnamed.value.length === 1 && !r.lot
			? withoutText('serial')
			: rowText(r, props.line.product);

	const touched = computed(
		() =>
			ticked.value.size > 0 ||
			added.value.length > 0 ||
			unnamed.value.some((r) => textOf(r).trim())
	);
	/// Not found, to be named before that is stored.
	const missing = computed(() =>
		all.value.filter((d) => !ticked.value.has(d.id)).map((d) => d.code)
	);
	const counted = computed(() => devices.value.filter(wasFound));
	const wasCounted = computed(() =>
		props.line.rows.some((r) => r.counted != null)
	);

	const error = ref('');
	/// The devices the person is asked about.
	const asked = ref<string[]>();
	watch(
		[ticked, texts, added],
		() => {
			asked.value = undefined;
			error.value = '';
			done.value = false;
		},
		{ deep: true }
	);
	const done = ref(false);
	const busy = ref(false);

	function rows() {
		const list = all.value.flatMap(({ id, rows }) => {
			const quantity = ticked.value.has(id) ? '1' : '0';
			// Exactly the rows of the line where it has some.
			return rows.length
				? rows.map(({ expiresOn, openedOn }, i) => ({
						lotId: id,
						expiresOn,
						openedOn,
						quantity: i ? '0' : quantity,
					}))
				: [{ lotId: id, quantity }];
		});
		// One only added here is taken back by leaving it out.
		const kept = list.filter((r) => 'openedOn' in r || r.quantity === '1');
		const others = unnamed.value.flatMap((r) => {
			const quantity = parseQuantity(textOf(r));
			const { expiresOn, openedOn, lot } = r;
			return quantity
				? [{ expiresOn, openedOn, lotId: lot?.id ?? null, quantity }]
				: [];
		});
		const sent = [...kept, ...others];
		return sent.length ? sent : list;
	}
	// The same content keeps its id until it is stored, so sending it again
	// counts once.
	let sent = { content: '', id: '' };
	/// Whether what is ticked and typed is stored now.
	async function store(): Promise<boolean> {
		if (busy.value) return false;
		error.value = '';
		const wrong = unnamed.value.some((r) => {
			const text = textOf(r).trim();
			const n = Number(parseQuantity(text));
			return text && !(parseQuantity(text) && Number.isInteger(n));
		});
		if (wrong) {
			error.value = t('devices.countWhole');
			return false;
		}
		const open = goods.value.filter((r) => !textOf(r).trim());
		if (open.length) {
			error.value = t('devices.countUnnamed', {
				rows: open.map(nameOf).join('; '),
			});
			return false;
		}
		// Also when others went or came while the question was on the screen.
		const names = missing.value;
		if (names.length && asked.value?.join() !== names.join()) {
			asked.value = names;
			return false;
		}
		const input = {
			countId: props.countId,
			productId: props.line.product.id,
			locationId: props.line.location.id,
			rows: rows(),
		};
		const content = JSON.stringify(input);
		if (sent.content !== content) sent = { content, id: newMovementId() };
		busy.value = true;
		try {
			await gql(countLineMutation, { input: { id: sent.id, ...input } });
		} catch (e) {
			const { reason } = e as { reason?: string };
			asked.value = undefined;
			if (reason === 'LOT_ROWS' || reason === 'LOT_DATE') {
				error.value = t('counts.changed');
				emit('stale');
			} else error.value = errorText(e);
			return false;
		} finally {
			busy.value = false;
		}
		sent = { content: '', id: '' };
		ticked.value = new Set();
		texts.value = {};
		added.value = [];
		// After the watcher that takes it back for the next input.
		await nextTick();
		done.value = true;
		emit('saved');
		return true;
	}
	/// From the page, before the count is handed in: nothing done, nothing
	/// to store.
	const save = async () => !touched.value || store();
	defineExpose({ save, touched, product: props.line.product.name });

	function countHere(device: DeviceRow, close: () => void) {
		const { id, code } = device.lot;
		if (!all.value.some((d) => d.id === id)) added.value.push({ id, code });
		tick(id, true);
		close();
	}
	/// Its return is booked; where it went to this place it is ticked.
	function cameBack(device: DeviceRow, locationId: string) {
		emit('stale');
		if (locationId === props.line.location.id)
			countHere(device, () => undefined);
	}
	/// Booked at once, like every move; then it lies here and is ticked.
	const moving = ref('');
	let move = { id: '', lotId: '' };
	async function moveHere(device: DeviceRow, close: () => void) {
		const { id } = device.lot;
		if (move.lotId !== id) move = { id: newMovementId(), lotId: id };
		moving.value = id;
		error.value = '';
		try {
			await gql(bookMutation, {
				input: {
					movementId: move.id,
					spaceId: props.spaceId,
					type: 'move',
					productId: props.line.product.id,
					locationId: device.stockItem!.location.id,
					toLocationId: props.line.location.id,
					lotIds: [id],
					quantity: '1',
				},
			});
			move = { id: '', lotId: '' };
			for (const key of ['stock', 'movements'])
				await queryClient.invalidateQueries({ queryKey: [key] });
			emit('stale');
			countHere(device, close);
		} catch (e) {
			error.value = errorText(e);
		} finally {
			moving.value = '';
		}
	}
	const search = ref('');
	const listed = computed(() => {
		const text = search.value.trim().toLowerCase();
		return all.value.filter((d) => d.code.toLowerCase().includes(text));
	});
	const amount = (n: string) =>
		formatQuantity(Number(n), props.line.product.baseUnit, locale.value);
</script>

<template>
	<div
		role="group"
		:aria-label="t('counts.countedOf', { name: line.product.name })"
		class="flex min-w-0 flex-col gap-3 sm:max-w-104"
		data-testid="count-devices"
	>
		<FindDevice
			v-model="search"
			:space-id="spaceId"
			:product-id="line.product.id"
			:here="all"
			:return-to="line.location.id"
			@found="(id) => tick(id, true)"
			@returned="cameBack"
		>
			<template #other="{ device, done: close }">
				<Button
					v-if="
						device.stockItem?.spaceId === spaceId &&
						device.stockItem.location.id !== line.location.id
					"
					type="button"
					size="sm"
					variant="outline"
					:disabled="!!moving"
					data-testid="move-here"
					@click="moveHere(device, close)"
					>{{ t('devices.moveHere') }}</Button
				>
				<!-- One handed out would be left out: it has to come back first. -->
				<Button
					v-if="device.status !== 'issued'"
					type="button"
					size="sm"
					variant="outline"
					:disabled="!!moving"
					data-testid="count-here"
					@click="countHere(device, close)"
					>{{ t('devices.countHere') }}</Button
				>
			</template>
		</FindDevice>
		<div
			v-if="all.length"
			class="flex max-h-72 flex-col overflow-y-auto"
			data-testid="device-list"
		>
			<Checkbox
				v-for="d in listed"
				:key="d.id"
				:checked="ticked.has(d.id)"
				:classes="{
					base: 'min-h-10 shrink-0 items-center px-1 max-sm:min-h-11',
					label: 'min-w-0 wrap-anywhere',
				}"
				data-testid="device-tick"
				@update:checked="(on) => tick(d.id, on === true)"
				>{{ d.code
				}}<span
					v-if="d.rows.some((r) => r.counted != null)"
					class="block text-[13px] text-muted"
					>{{
						t(
							wasFound(d)
								? 'devices.lastFound'
								: 'devices.lastMissing'
						)
					}}</span
				></Checkbox
			>
			<p v-if="!listed.length" class="text-sm text-muted">
				{{ t('devices.noneHere') }}
			</p>
		</div>
		<p v-if="all.length" class="text-[13px] text-muted" role="status">
			{{ t('devices.ticked', { n: ticked.size, all: all.length }) }}
		</p>
		<label
			v-for="row in unnamed"
			:key="keyOf(row)"
			class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[13px]"
		>
			<span class="flex min-w-0 flex-col text-muted"
				>{{ nameOf(row) }}
				<span v-if="row.counted != null">{{
					t('counts.last', { quantity: amount(row.counted) })
				}}</span></span
			>
			<Input
				v-model="texts[keyOf(row)]"
				inputmode="numeric"
				class="w-32"
				:suffix="line.product.baseUnit"
				:aria-label="`${line.product.name}, ${nameOf(row)}`"
				data-testid="count-unnamed"
			/>
		</label>
		<p
			v-if="asked"
			role="alert"
			class="text-[13px]"
			data-testid="count-missing"
		>
			{{
				t('devices.notFound', { codes: asked.join(', ') }, asked.length)
			}}
		</p>
		<p v-if="error" role="alert" class="text-[13px] text-danger">
			{{ error }}
		</p>
		<div class="flex flex-wrap items-center gap-2">
			<Button
				type="button"
				size="sm"
				variant="outline"
				:disabled="busy"
				data-testid="count-save"
				@click="store"
				>{{
					t(asked ? 'devices.countAnyway' : 'devices.countSave')
				}}</Button
			>
			<Button
				v-if="counted.length && !touched"
				type="button"
				size="sm"
				variant="text"
				data-testid="count-as-before"
				@click="ticked = new Set(counted.map((d) => d.id))"
				>{{ t('devices.asBefore') }}</Button
			>
			<span
				class="text-[13px] text-muted"
				role="status"
				data-testid="count-saved"
				>{{
					done
						? t('devices.countSaved')
						: wasCounted && touched
							? t('devices.countReplaces')
							: ''
				}}</span
			>
		</div>
	</div>
</template>
