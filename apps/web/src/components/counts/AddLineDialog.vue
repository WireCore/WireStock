<script setup lang="ts">
	import { computed, ref, useId, watch } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useMutation, useQuery } from '@tanstack/vue-query';
	import { PackagePlus, Search } from '@lucide/vue';
	import { newMovementId, parseQuantity } from '@wirestock/client';
	import {
		Alert,
		Button,
		Dialog,
		DialogContent,
		Field,
		Input,
		NativeSelect,
	} from '@wirecore/wirelayer-vue';
	import PickList from '../catalog/PickList.vue';
	import { countLineMutation } from '../../lib/counts';
	import { useDebounced } from '../../lib/debounced';
	import { devicesQuery, whereText } from '../../lib/devices';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import { lotsQuery, lotText } from '../../lib/lots';
	import {
		locationLabel,
		productsQuery,
		type LocationRow,
	} from '../../lib/stock';
	import { useEntryUnit } from '../../lib/units';

	/// A product found on the shelf that the list does not have.
	const props = defineProps<{
		spaceId: string;
		countId: string;
		/// The places of the count.
		locations: LocationRow[];
		/// Already on the list, as `<location>:<product>`.
		listed: string[];
		units: boolean;
	}>();
	const emit = defineEmits<{ done: []; cancel: [] }>();
	const { t } = useI18n();
	const formId = useId();

	const search = ref('');
	const term = useDebounced(search);
	const { data } = useQuery({
		queryKey: computed(() => ['products', props.spaceId, term.value]),
		queryFn: () =>
			gql(productsQuery, {
				spaceId: props.spaceId,
				search: term.value,
			}),
		enabled: () => !!term.value.trim(),
	});
	const products = computed(() =>
		term.value.trim() ? (data.value?.products ?? []) : []
	);
	const product = ref<(typeof products.value)[number]>();
	const locationId = ref(
		props.locations.length === 1 ? props.locations[0]!.id : ''
	);
	const text = ref('');
	const entry = useEntryUnit(
		() => product.value,
		() => props.units
	);
	const { unitId } = entry;
	/// Its batch, 'none' for goods without one: a sum would lie without one.
	const lotId = ref('');
	const byBatch = computed(() => product.value?.tracking === 'batch');
	const { data: lotData } = useQuery({
		queryKey: computed(() => ['lots', props.spaceId, product.value?.id]),
		queryFn: () =>
			gql(lotsQuery, {
				spaceId: props.spaceId,
				productId: product.value!.id,
			}),
		enabled: () => byBatch.value,
	});
	const lots = computed(() => lotData.value?.lots ?? []);
	watch(product, () => (lotId.value = ''));
	/// A device, one of the known ones; more are ticked in the line then.
	const bySerial = computed(() => product.value?.tracking === 'serial');
	const { data: deviceData } = useQuery({
		queryKey: computed(() => [
			'stock',
			props.spaceId,
			'devices',
			product.value?.id,
		]),
		queryFn: () =>
			gql(devicesQuery, {
				spaceId: props.spaceId,
				productId: product.value!.id,
				take: 1000,
			}),
		enabled: () => bySerial.value,
	});
	const devices = computed(() => {
		const list = deviceData.value?.devices;
		return (list?.devices ?? []).map((d) => ({
			value: d.lot.id,
			label: `${d.lot.code}, ${whereText(d, props.spaceId, list!.spaces)}`,
		}));
	});
	const isDevice = computed(
		() => bySerial.value && !!lotId.value && lotId.value !== 'none'
	);
	const quantity = computed(() =>
		isDevice.value ? '1' : parseQuantity(text.value)
	);
	const known = computed(() =>
		props.listed.includes(`${locationId.value}:${product.value?.id}`)
	);

	function lotRow() {
		if (isDevice.value) return { lotId: lotId.value, quantity: '1' };
		const lot = lots.value.find((l) => l.id === lotId.value);
		return {
			...(lot
				? { lotId: lot.id, unopenedOfLot: true }
				: { expiresOn: null, openedOn: null, lotId: null }),
			quantity: quantity.value!,
		};
	}
	// The same content keeps its id, so sending it again counts once.
	let sent = { content: '', id: '' };
	const add = useMutation({
		mutationFn: () => {
			const count = {
				countId: props.countId,
				productId: product.value!.id,
				locationId: locationId.value,
				...(byBatch.value || bySerial.value
					? { rows: [lotRow()] }
					: { quantity: quantity.value }),
				...(!isDevice.value && entry.input.value),
			};
			const content = JSON.stringify(count);
			if (sent.content !== content)
				sent = { content, id: newMovementId() };
			return gql(countLineMutation, { input: { id: sent.id, ...count } });
		},
		onSuccess: () => emit('done'),
	});
</script>

<template>
	<Dialog :open="true" @update:open="(open) => !open && emit('cancel')">
		<DialogContent
			:title="t('counts.add')"
			:description="t('counts.addText')"
			:icon="PackagePlus"
			size="lg"
			class="ws-touch"
		>
			<form
				:id="formId"
				class="flex flex-col gap-4"
				novalidate
				@submit.prevent="add.mutate()"
			>
				<Alert v-if="add.error.value" status="danger">{{
					errorText(add.error.value)
				}}</Alert>
				<Input
					v-model="search"
					type="search"
					:leading-icon="Search"
					:placeholder="t('catalog.search')"
					:aria-label="t('catalog.search')"
					data-testid="add-search"
					data-autofocus
				/>
				<PickList
					v-if="products.length"
					class="max-h-60 overflow-y-auto"
					:items="
						products.slice(0, 20).map((p) => ({
							key: p.id,
							name: p.name,
							detail: p.category,
							imageUrl: p.imageUrl,
						}))
					"
					:selected="product?.id"
					:label="t('stock.results')"
					@pick="
						(key) => (product = products.find((p) => p.id === key))
					"
				/>
				<p v-else-if="term.trim() && data" class="text-muted">
					{{ t('stock.noMatch') }}
				</p>
				<template v-if="product">
					<Field :label="t('stock.location')">
						<NativeSelect
							v-model="locationId"
							data-testid="add-location"
							:items="[
								{ value: '', label: '–' },
								...locations.map((l) => ({
									value: l.id,
									label: locationLabel(l),
								})),
							]"
						/>
					</Field>
					<Field
						v-if="byBatch"
						:label="t('lots.code')"
						:helper-text="t('counts.addLotHint')"
					>
						<NativeSelect
							v-model="lotId"
							data-testid="add-lot"
							:items="[
								{ value: '', label: t('counts.chooseLot') },
								...lots.map((l) => ({
									value: l.id,
									label: lotText(l),
								})),
								{
									value: 'none',
									label: t('lots.without.batch'),
								},
							]"
						/>
					</Field>
					<Field
						v-else-if="bySerial"
						:label="t('devices.one')"
						:helper-text="t('devices.addHint')"
					>
						<NativeSelect
							v-model="lotId"
							data-testid="add-device"
							:items="[
								{ value: '', label: t('counts.chooseLot') },
								...devices,
								{
									value: 'none',
									label: t('lots.without.serial'),
								},
							]"
						/>
					</Field>
					<div v-if="!isDevice" class="flex items-start gap-3">
						<Field
							class="min-w-0 flex-1"
							:label="t('counts.counted')"
							:error="
								text && !quantity
									? t('stock.quantityInvalid')
									: undefined
							"
						>
							<Input
								v-model="text"
								inputmode="decimal"
								:suffix="
									entry.units.value.length
										? undefined
										: product.baseUnit
								"
								data-testid="add-quantity"
							/>
						</Field>
						<Field
							v-if="entry.units.value.length"
							:label="t('stock.unit')"
							class="w-36 shrink-0"
						>
							<NativeSelect
								v-model="unitId"
								:items="entry.items.value"
							/>
						</Field>
					</div>
					<Alert v-if="known" status="info">{{
						t('counts.known')
					}}</Alert>
				</template>
			</form>
			<template #footer>
				<Button variant="outline" @click="emit('cancel')">{{
					t('common.cancel')
				}}</Button>
				<Button
					type="submit"
					:form="formId"
					:disabled="
						!product ||
						!locationId ||
						!quantity ||
						((byBatch || bySerial) && !lotId) ||
						known ||
						add.isPending.value
					"
					data-testid="add-submit"
					>{{ t('counts.addSubmit') }}</Button
				>
			</template>
		</DialogContent>
	</Dialog>
</template>
