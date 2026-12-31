<script setup lang="ts">
	import { computed, inject, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { RouterLink } from 'vue-router';
	import {
		keepPreviousData,
		useMutation,
		useQuery,
		useQueryClient,
	} from '@tanstack/vue-query';
	import { Plus, ScanBarcode, Search } from '@lucide/vue';
	import { formatQuantity, newMovementId } from '@wirestock/client';
	import {
		Alert,
		Badge,
		Button,
		Field,
		Input,
		NativeSelect,
		toast,
	} from '@wirecore/wirelayer-vue';
	import {
		DataTable,
		type DataTableColumn,
	} from '@wirecore/wirelayer-vue/data-table';
	import type { ProductRow } from '../../lib/catalog';
	import type { AssignmentRow } from '../../lib/assignments';
	import { cards } from '../../lib/counts';
	import { useDebounced } from '../../lib/debounced';
	import {
		devicesQuery,
		oneCodeProblem,
		placeText,
		refusedText,
		splitCodes,
		whereText,
		type DeviceList,
		type DeviceRow,
	} from '../../lib/devices';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import { bestBefore, dayText, lotRoute, lotText } from '../../lib/lots';
	import { bookMutation, canBook, locationLabel } from '../../lib/stock';
	import { vTableRoles } from '../../lib/tableRoles';
	import { spaceKey } from '../../views/space/context';
	import BarcodeScanner from '../scan/BarcodeScanner.vue';
	import ReturnButton from '../stock/ReturnButton.vue';
	import TabularNum from '../TabularNum.vue';
	import NameDevicesDialog from './NameDevicesDialog.vue';

	/// The devices of a product, each with its number, place and status.
	const props = defineProps<{ product: ProductRow }>();
	const { t, locale } = useI18n();
	const queryClient = useQueryClient();
	const space = inject(spaceKey)!;

	const PAGE = 50;
	const MOST = 1000;
	const take = ref(PAGE);
	const search = ref('');
	const term = useDebounced(search);
	const { data, error } = useQuery({
		// Under the stock, so a booking refreshes it.
		queryKey: computed(() => [
			'stock',
			space.id,
			'devices',
			props.product.id,
			term.value,
			take.value,
		]),
		queryFn: () =>
			gql(devicesQuery, {
				spaceId: space.id,
				productId: props.product.id,
				search: term.value || null,
				take: take.value,
			}),
		placeholderData: keepPreviousData,
	});
	const list = computed(() => data.value?.devices);
	const amount = (n: string) =>
		formatQuantity(Number(n), props.product.baseUnit, locale.value);
	const figures = computed(() => [
		{ label: t('devices.total'), text: amount(list.value!.total) },
		{ label: t('devices.available'), text: amount(list.value!.available) },
	]);

	const columns = computed<DataTableColumn<DeviceRow>[]>(() => [
		{
			id: 'code',
			header: t('devices.one'),
			cellClass: 'max-sm:row-start-1 wrap-anywhere',
		},
		{
			id: 'place',
			header: t('stock.location'),
			accessor: (d) =>
				d.status === 'gone'
					? '–'
					: whereText(d, space.id, list.value!.spaces),
			cellClass:
				'max-sm:row-start-2 max-sm:col-span-2 max-sm:text-muted wrap-anywhere',
		},
		{
			id: 'status',
			header: t('devices.status'),
			cellClass: 'max-sm:row-start-1 max-sm:justify-self-end',
		},
		{
			id: 'actions',
			header: t('devices.actions'),
			align: 'end' as const,
			cellClass: 'max-sm:row-start-3 max-sm:col-span-2',
		},
	]);
	const rowId = (d: DeviceRow) => d.lot.id;
	const badge = {
		available: 'success',
		issued: 'warn',
		elsewhere: 'info',
		gone: 'outline',
	} as const;

	const booking = computed(() => canBook(space.role.value));
	const issuing = computed(
		() => booking.value && space.modules.value.includes('assignments')
	);
	/// New numbers: only while the product and the space ask for them.
	const adding = computed(
		() =>
			booking.value &&
			props.product.tracking === 'serial' &&
			space.modules.value.includes('serials')
	);

	type Unnamed = DeviceList['unnamed'][number];
	const unnamedText = (r: Unnamed) => {
		const until = bestBefore(r);
		return [
			`${r.lot ? lotText(r.lot) : t('lots.without.serial')}: ${amount(r.quantity)}`,
			placeText(r, space.id, list.value!.spaces),
			until && t('stock.bestBeforeDate', { date: dayText(until) }),
		]
			.filter(Boolean)
			.join(', ');
	};
	const naming = ref<Unnamed>();

	// A new device is a normal receipt of one.
	const code = ref('');
	const locationId = ref('');
	const addError = ref('');
	/// Somebody has the device that was to be added.
	const issued = ref<AssignmentRow[]>([]);
	const scanning = ref(false);
	/// The same number at the same place keeps its id, so a retry books once.
	let sent = { content: '', id: '' };
	const add = useMutation({
		mutationFn: (lotCode: string) => {
			const content = JSON.stringify([lotCode, locationId.value]);
			if (sent.content !== content)
				sent = { content, id: newMovementId() };
			return gql(bookMutation, {
				input: {
					movementId: sent.id,
					spaceId: space.id,
					type: 'receive',
					productId: props.product.id,
					locationId: locationId.value,
					quantity: '1',
					lotCode,
				},
			});
		},
		onSuccess: async (_, lotCode) => {
			sent = { content: '', id: '' };
			// Not what was typed meanwhile.
			if (splitCodes(code.value)[0] === lotCode) code.value = '';
			toast({
				type: 'success',
				title: t('devices.added', { code: lotCode }),
			});
			for (const key of ['stock', 'movements', 'lots', 'shopping'])
				await queryClient.invalidateQueries({ queryKey: [key] });
		},
		onError: async (e) => {
			const { reason, codes } = e as {
				reason?: string;
				codes?: string[];
			};
			if (
				codes?.length &&
				(reason === 'SERIAL_IN_STOCK' || reason === 'SERIAL_ISSUED')
			) {
				const refusal = await refusedText(
					reason,
					space.id,
					props.product.id,
					codes
				);
				addError.value = refusal.text;
				issued.value = refusal.issued;
			} else addError.value = errorText(e);
		},
	});
	function submit() {
		issued.value = [];
		addError.value =
			oneCodeProblem(code.value) ||
			(locationId.value ? '' : t('devices.chooseLocation'));
		if (!addError.value && !add.isPending.value)
			add.mutate(splitCodes(code.value)[0]!);
	}
	function onScan(text: string) {
		code.value = splitCodes(text)[0] ?? '';
		scanning.value = false;
	}
</script>

<template>
	<section
		v-table-roles
		:aria-label="t('devices.tab')"
		class="ws-touch flex min-w-0 flex-col gap-6"
	>
		<Alert v-if="error" status="danger">{{ errorText(error) }}</Alert>
		<template v-if="list">
			<dl class="flex flex-wrap gap-x-10 gap-y-4" data-testid="figures">
				<div v-for="f in figures" :key="f.label" class="flex flex-col">
					<dt class="text-sm text-muted">{{ f.label }}</dt>
					<dd class="text-xl font-semibold tracking-tight">
						<TabularNum :text="f.text" />
					</dd>
				</div>
			</dl>
			<Alert
				v-if="list.elsewhere"
				status="info"
				data-testid="devices-elsewhere"
				>{{ t('devices.elsewhereText') }}</Alert
			>
			<ul
				v-if="list.unnamed.length"
				class="ws-list"
				data-testid="unnamed"
			>
				<li
					v-for="r in list.unnamed"
					:key="r.id"
					class="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-2"
				>
					<TabularNum
						class="min-w-0 wrap-anywhere"
						:text="unnamedText(r)"
					/>
					<Button
						v-if="
							adding &&
							r.spaceId === space.id &&
							Number(r.quantity) >= 1
						"
						size="sm"
						variant="outline"
						data-testid="name-devices"
						@click="naming = r"
						>{{ t('devices.name') }}</Button
					>
				</li>
			</ul>
			<Input
				v-model="search"
				type="search"
				:leading-icon="Search"
				:placeholder="t('devices.search')"
				:aria-label="t('devices.search')"
				data-testid="devices-search"
			/>
			<DataTable
				v-if="list.devices.length"
				:data="[...list.devices]"
				:columns="columns"
				:caption="t('devices.tab')"
				:get-row-id="rowId"
				:classes="cards"
			>
				<template #cell-code="{ row }">
					<RouterLink
						:to="lotRoute(space.id, row.lot)"
						class="font-semibold underline max-sm:inline-flex max-sm:min-h-11 max-sm:items-center"
						data-testid="device-row"
						>{{ row.lot.code }}</RouterLink
					>
				</template>
				<template #cell-status="{ row }">
					<Badge
						:variant="badge[row.status]"
						data-testid="device-status"
						>{{ t(`devices.statuses.${row.status}`) }}</Badge
					>
				</template>
				<template #cell-actions="{ row }">
					<div class="flex flex-wrap gap-2 sm:justify-end">
						<Button
							v-if="
								row.assignment?.spaceId === space.id && booking
							"
							size="sm"
							variant="outline"
							:aria-label="
								t('assignments.returnOf', {
									code: row.lot.code,
								})
							"
							data-testid="device-return"
							@click="space.giveBack(row.assignment)"
							>{{ t('assignments.return') }}</Button
						>
						<Button
							v-else-if="
								row.stockItem?.spaceId === space.id && issuing
							"
							size="sm"
							variant="outline"
							:aria-label="
								t('assignments.issueOf', { code: row.lot.code })
							"
							data-testid="device-issue"
							@click="space.issue(row)"
							>{{ t('assignments.issue') }}</Button
						>
						<Button as-child size="sm" variant="outline"
							><RouterLink
								:to="lotRoute(space.id, row.lot)"
								:aria-label="
									t('devices.historyOf', {
										code: row.lot.code,
									})
								"
								>{{ t('history.tab') }}</RouterLink
							></Button
						>
					</div>
				</template>
			</DataTable>
			<p v-else class="text-muted" data-testid="devices-none">
				{{ t(term ? 'stock.noMatch' : 'devices.none') }}
			</p>
			<Button
				v-if="list.hasMore && take < MOST"
				variant="outline"
				size="sm"
				class="self-start"
				data-testid="devices-more"
				@click="take = take === PAGE ? 200 : MOST"
				>{{ t('devices.showMore') }}</Button
			>
			<p v-else-if="list.hasMore" class="text-sm text-muted">
				{{ t('devices.showFirst', { n: MOST }) }}
			</p>
		</template>
		<form
			v-if="adding"
			class="flex flex-col gap-3 border-t border-line pt-5"
			novalidate
			data-testid="add-device-form"
			@submit.prevent="submit"
		>
			<h3 class="text-base font-semibold">{{ t('devices.new') }}</h3>
			<Alert v-if="addError" status="danger" data-testid="add-error"
				>{{ addError }}
				<template v-if="issued.length" #actions>
					<ReturnButton
						:issued="issued"
						@returned="addError = code = ''"
					/> </template
			></Alert>
			<BarcodeScanner v-if="scanning" @detected="onScan" />
			<div class="flex flex-wrap items-end gap-3">
				<Field
					:label="t('devices.one')"
					class="min-w-40 flex-[1_1_12rem]"
				>
					<Input
						v-model="code"
						required
						maxlength="64"
						autocomplete="off"
						data-testid="new-serial"
					/>
				</Field>
				<Field
					:label="t('stock.location')"
					class="min-w-40 flex-[1_1_12rem]"
				>
					<NativeSelect
						v-model="locationId"
						data-testid="new-serial-location"
						:items="[
							{ value: '', label: '–' },
							...space.locations.value.map((l) => ({
								value: l.id,
								label: locationLabel(l),
							})),
						]"
					/>
				</Field>
				<Button
					type="submit"
					:leading-icon="Plus"
					:disabled="add.isPending.value"
					data-testid="new-serial-add"
					>{{ t('devices.add') }}</Button
				>
				<Button
					type="button"
					variant="outline"
					:leading-icon="ScanBarcode"
					:aria-expanded="scanning"
					data-testid="new-serial-scan"
					@click="scanning = !scanning"
					>{{
						t(scanning ? 'devices.scanClose' : 'devices.scan')
					}}</Button
				>
			</div>
		</form>
		<NameDevicesDialog
			v-if="naming"
			:space-id="space.id"
			:product="product"
			:row="naming"
			@done="naming = undefined"
			@cancel="naming = undefined"
		/>
	</section>
</template>
