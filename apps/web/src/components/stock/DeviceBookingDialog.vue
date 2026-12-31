<script setup lang="ts">
	import { computed, ref, useId, watch } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { Minus, Move } from '@lucide/vue';
	import {
		formatQuantity,
		newMovementId,
		parseQuantity,
	} from '@wirestock/client';
	import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
	import {
		Alert,
		Button,
		Checkbox,
		Dialog,
		DialogContent,
		Field,
		Input,
		NativeSelect,
		toast,
	} from '@wirecore/wirelayer-vue';
	import type { AssignmentRow } from '../../lib/assignments';
	import { MAX_SERIALS, refusedText, stillRefused } from '../../lib/devices';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import { bestBefore, dayText, lotLabel } from '../../lib/lots';
	import {
		bookMutation,
		locationLabel,
		stockQuery,
		type LocationRow,
	} from '../../lib/stock';
	import type { ProjectName } from '../../lib/projects';
	import ProjectField from '../projects/ProjectField.vue';
	import FindDevice from './FindDevice.vue';
	import ReturnButton from './ReturnButton.vue';
	import type { StockRow } from './types';

	/// Withdraws or moves devices: the person says which ones, all go or none.
	const props = defineProps<{
		spaceId: string;
		type: 'consume' | 'move';
		locations: LocationRow[];
		/// The row the dialog was opened from.
		item: StockRow;
		/// As in BookingDialog.
		projects?: boolean;
		project?: ProjectName;
	}>();
	const emit = defineEmits<{ done: []; cancel: [] }>();
	const { t, locale } = useI18n();
	const queryClient = useQueryClient();
	const formId = useId();
	// Created once per opened dialog and reused on retry.
	const movementId = newMovementId();

	const { product, location } = props.item;
	const { data } = useQuery({
		queryKey: ['stock', props.spaceId, location.id, 'booking', product.id],
		queryFn: () =>
			gql(stockQuery, {
				spaceId: props.spaceId,
				locationId: location.id,
				includeSublocations: false,
				productId: product.id,
				sort: 'EXPIRES_ON',
			}),
	});
	const rows = computed<StockRow[]>(() => data.value?.stock ?? [props.item]);
	const order = new Intl.Collator(undefined, { numeric: true });
	const devices = computed(() =>
		rows.value
			.flatMap((r) =>
				r.lot?.kind === 'serial' && Number(r.quantity) > 0
					? [{ id: r.lot.id, code: r.lot.code }]
					: []
			)
			.sort((a, b) => order.compare(a.code, b.code))
	);
	/// Goods without a serial number.
	const unnamed = computed(() =>
		rows.value.filter(
			(r) => r.lot?.kind !== 'serial' && Number(r.quantity) > 0
		)
	);
	const amount = (n: string | number) =>
		formatQuantity(Number(n), product.baseUnit, locale.value);
	const rowText = (row: StockRow) => {
		const until = bestBefore(row);
		return [
			lotLabel(row),
			until && t('stock.bestBeforeDate', { date: dayText(until) }),
			row.openedOn && t('stock.opened', { date: dayText(row.openedOn) }),
		]
			.filter(Boolean)
			.join(', ');
	};

	/// '' the devices, else the id of a row without a number.
	const from = ref(props.item.lot?.kind === 'serial' ? '' : props.item.id);
	/// Ticked, by id with the number to name one that is gone meanwhile.
	const ticked = ref(
		new Map(
			props.item.lot?.kind === 'serial'
				? [[props.item.lot.id, props.item.lot.code]]
				: []
		)
	);
	function tick(id: string, on: boolean) {
		const device = devices.value.find((d) => d.id === id);
		if (on && device) ticked.value.set(id, device.code);
		else if (!on) ticked.value.delete(id);
	}
	const search = ref('');
	const listed = computed(() => {
		const text = search.value.trim().toLowerCase();
		return devices.value.filter((d) => d.code.toLowerCase().includes(text));
	});
	/// Chosen, but not here any more. Named, and never left out by itself.
	const gone = computed(() =>
		from.value
			? []
			: [...ticked.value].filter(
					([id]) => !devices.value.some((d) => d.id === id)
				)
	);
	const row = computed(() => unnamed.value.find((r) => r.id === from.value));
	const rowGone = computed(() => !!from.value && !row.value);
	/// Of the chosen row, also once it is gone.
	const fromName = ref(rowText(props.item));
	watch(row, (r) => r && (fromName.value = rowText(r)));
	const quantity = ref('1');

	const toLocation = ref('');
	const note = ref('');
	const project = ref<ProjectName | null>(props.project ?? null);
	const projectField = ref<{ ready: () => boolean }>();
	const error = ref('');
	/// Handed out meanwhile.
	const issued = ref<AssignmentRow[]>([]);
	const out = ref<string[]>([]);
	async function cameBack(back: AssignmentRow) {
		const rest = await stillRefused(
			back,
			out.value,
			issued.value,
			props.spaceId,
			product.id
		);
		out.value = rest.codes;
		issued.value = rest.issued;
		error.value = rest.text;
	}
	const invalid = ref<'' | 'devices' | 'quantity' | 'location'>('');
	watch([ticked, from, quantity, toLocation], () => (invalid.value = ''), {
		deep: true,
	});
	const tooMany = computed(
		() => !from.value && ticked.value.size > MAX_SERIALS
	);
	const blocked = computed(
		() =>
			gone.value.length > 0 ||
			rowGone.value ||
			tooMany.value ||
			book.isPending.value
	);
	const here = computed(() => {
		const l = props.locations.find((l) => l.id === location.id);
		return l ? locationLabel(l) : location.name;
	});
	const targets = computed(() => [
		{ value: '', label: '–' },
		...props.locations
			.filter((l) => l.id !== location.id)
			.map((l) => ({ value: l.id, label: locationLabel(l) })),
	]);

	function submit() {
		if (blocked.value) return;
		const q = parseQuantity(quantity.value);
		if (!from.value && !ticked.value.size) invalid.value = 'devices';
		else if (from.value && !(Number(q) > 0 && Number.isInteger(Number(q))))
			invalid.value = 'quantity';
		else if (props.type === 'move' && !toLocation.value)
			invalid.value = 'location';
		if (invalid.value || projectField.value?.ready() === false) return;
		book.mutate();
	}
	const book = useMutation({
		mutationFn: () =>
			gql(bookMutation, {
				input: {
					movementId,
					spaceId: props.spaceId,
					type: props.type,
					productId: product.id,
					locationId: location.id,
					...(from.value
						? {
								stockItemId: from.value,
								quantity: parseQuantity(quantity.value),
							}
						: {
								lotIds: [...ticked.value.keys()],
								quantity: String(ticked.value.size),
							}),
					...(props.type === 'move' && {
						toLocationId: toLocation.value,
					}),
					...(note.value && { note: note.value }),
					...(project.value && { projectId: project.value.id }),
				},
			}),
		onSuccess: async () => {
			toast({
				type: 'success',
				title: t(props.type === 'move' ? 'lots.moved' : 'lots.taken'),
				description: from.value
					? `${fromName.value}: ${amount(quantity.value)}`
					: [...ticked.value.values()].join(', '),
			});
			for (const key of ['stock', 'movements', 'shopping'])
				await queryClient.invalidateQueries({ queryKey: [key] });
			emit('done');
		},
		onError: async (e) => {
			const { reason, codes } = e as {
				reason?: string;
				codes?: string[];
			};
			// What went meanwhile is named by the list.
			void queryClient.invalidateQueries({ queryKey: ['stock'] });
			issued.value = [];
			if (reason === 'SERIAL_ISSUED' && codes?.length) {
				const refusal = await refusedText(
					reason,
					props.spaceId,
					product.id,
					codes
				);
				error.value = refusal.text;
				issued.value = refusal.issued;
				out.value = codes;
			} else
				error.value =
					reason === 'SERIAL_NOT_IN_STOCK' && codes?.length
						? t('devices.notHere', { codes: codes.join(', ') })
						: errorText(e);
		},
	});
</script>

<template>
	<Dialog :open="true" @update:open="(open) => !open && emit('cancel')">
		<DialogContent
			:title="t(type === 'move' ? 'stock.title.move' : 'lots.withdraw')"
			:description="product.name"
			:icon="type === 'move' ? Move : Minus"
			size="lg"
			class="ws-touch"
			scroll-behavior="inside"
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
					>{{ error }}
					<template v-if="issued.length" #actions>
						<ReturnButton
							:issued="issued"
							:location-id="location.id"
							@returned="cameBack"
						/> </template
				></Alert>
				<Field
					:label="
						type === 'move'
							? t('stock.fromLocation')
							: t('stock.location')
					"
					disabled
					><Input :model-value="here" data-testid="location"
				/></Field>
				<Field
					v-if="type === 'move'"
					:label="t('stock.toLocation')"
					:error="
						invalid === 'location'
							? t('devices.chooseLocation')
							: undefined
					"
				>
					<NativeSelect
						v-model="toLocation"
						data-testid="to-location"
						:items="targets"
					/>
				</Field>
				<Field
					v-if="unnamed.length || from"
					:label="t('devices.which')"
				>
					<NativeSelect
						v-model="from"
						data-testid="take-from"
						:items="[
							{ value: '', label: t('devices.withNumber') },
							...(rowGone
								? [{ value: from, label: t('devices.rowGone') }]
								: []),
							...unnamed.map((r) => ({
								value: r.id,
								label: `${rowText(r)}: ${amount(r.quantity)}`,
							})),
						]"
					/>
				</Field>
				<Alert v-if="rowGone" status="warn" data-testid="row-gone">{{
					t('lots.gone', { name: fromName })
				}}</Alert>
				<Field
					v-if="from"
					:label="t('stock.quantity')"
					:helper-text="
						row &&
						t('stock.available', { quantity: amount(row.quantity) })
					"
					:error="
						invalid === 'quantity'
							? t('errors.reasons.WHOLE_NUMBER')
							: undefined
					"
				>
					<Input
						v-model="quantity"
						inputmode="numeric"
						:suffix="product.baseUnit"
						data-testid="quantity"
					/>
				</Field>
				<template v-else>
					<FindDevice
						v-model="search"
						:space-id="spaceId"
						:product-id="product.id"
						:here="devices"
						@found="(id) => tick(id, true)"
					/>
					<Alert
						v-if="gone.length"
						status="warn"
						data-testid="devices-gone"
						>{{
							t('devices.notHere', {
								codes: gone.map(([, code]) => code).join(', '),
							})
						}}
						<template #actions>
							<Button
								type="button"
								variant="outline"
								size="sm"
								data-testid="untick-gone"
								@click="gone.forEach(([id]) => tick(id, false))"
								>{{ t('devices.untick', gone.length) }}</Button
							>
						</template></Alert
					>
					<div
						role="group"
						:aria-label="t('devices.tab')"
						class="flex max-h-64 flex-col overflow-y-auto"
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
							>{{ d.code }}</Checkbox
						>
						<p v-if="!listed.length" class="text-sm text-muted">
							{{ t('devices.noneHere') }}
						</p>
					</div>
					<p
						class="text-sm"
						role="status"
						data-testid="devices-chosen"
					>
						{{
							t('devices.chosen', {
								n: ticked.size,
								all: devices.length,
							})
						}}
					</p>
					<p
						v-if="invalid === 'devices' || tooMany"
						role="alert"
						class="text-sm text-danger"
					>
						{{
							tooMany
								? t('devices.tooMany', { max: MAX_SERIALS })
								: t('devices.choose')
						}}
					</p>
				</template>
				<ProjectField
					v-if="type === 'consume' && projects"
					ref="projectField"
					v-model="project"
					:space-id="spaceId"
				/>
				<Field :label="t('stock.note')" optional
					><Input v-model="note" data-testid="note"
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
					>{{
						from
							? t('stock.book')
							: t(`devices.submit.${type}`, ticked.size)
					}}</Button
				>
			</template>
		</DialogContent>
	</Dialog>
</template>
