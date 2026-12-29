<script setup lang="ts">
	import { computed, ref, watch } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useRouter } from 'vue-router';
	import { useQuery } from '@tanstack/vue-query';
	import {
		ArrowRightLeft,
		ClipboardList,
		Ellipsis,
		MapPinPlus,
		Package,
		PackageOpen,
		PackagePlus,
		PackageX,
		Search,
	} from '@lucide/vue';
	import {
		expiryState,
		formatQuantity,
		formatShortExpiry,
		todayIso,
	} from '@wirestock/client';
	import {
		Alert,
		Badge,
		Button,
		Checkbox,
		EmptyState,
		IconButton,
		Input,
		Menu,
		NativeSelect,
	} from '@wirecore/wirelayer-vue';
	import {
		DataTable,
		type DataTableColumn,
	} from '@wirecore/wirelayer-vue/data-table';
	import LocationDialog from '../locations/LocationDialog.vue';
	import TabularNum from '../TabularNum.vue';
	import { gql } from '../../lib/graphql';
	import { mySettingsQuery } from '../../lib/settings';
	import { vTableRoles } from '../../lib/tableRoles';
	import {
		canBook,
		locationLabel,
		stockQuery,
		type LocationRow,
	} from '../../lib/stock';
	import ExpiryTimeline from './ExpiryTimeline.vue';
	import type { BookingKind, StockRow } from './types';

	const props = defineProps<{
		spaceId: string;
		locationId: string | null;
		/// The role for controls (a read-only space counts as viewer).
		role: string;
		/// The space has the expiry module (best-before dates).
		expiry: boolean;
		locations: LocationRow[];
		/// Names the space in the "New location" dialog.
		spaceName: string;
	}>();
	const emit = defineEmits<{ book: [type: BookingKind, item?: StockRow] }>();
	const { t, locale } = useI18n();
	const router = useRouter();

	const search = ref('');
	const expiring = ref(false);
	const sort = ref<'name' | 'expires' | 'changed'>(
		props.expiry ? 'expires' : 'name'
	);
	const creating = ref(false);
	const booking = computed(() => canBook(props.role));
	const today = ref(todayIso(new Date()));

	const { data: settings } = useQuery({
		queryKey: ['mySettings'],
		queryFn: () => gql(mySettingsQuery),
		enabled: () => props.expiry,
	});
	// The user's "days ahead" for the warn badge and the filter.
	const warnDays = computed(() => settings.value?.mySettings.expiryDays ?? 3);

	const { data, error, dataUpdatedAt } = useQuery({
		queryKey: computed(() => [
			'stock',
			props.spaceId,
			props.locationId,
			search.value,
			expiring.value && warnDays.value,
			sort.value === 'expires',
		]),
		queryFn: () =>
			gql(stockQuery, {
				spaceId: props.spaceId,
				locationId: props.locationId,
				search: search.value || undefined,
				expiringWithinDays: expiring.value ? warnDays.value : undefined,
				sort: sort.value === 'expires' ? 'EXPIRES_ON' : 'NAME',
			}),
	});
	// The timeline ignores search and filter; the server includes expired items.
	const { data: soon } = useQuery({
		queryKey: computed(() => [
			'stock',
			props.spaceId,
			props.locationId,
			'timeline',
		]),
		queryFn: () =>
			gql(stockQuery, {
				spaceId: props.spaceId,
				locationId: props.locationId,
				expiringWithinDays: 14,
				sort: 'EXPIRES_ON',
			}),
		enabled: () => props.expiry,
	});

	// Each refetch (also on window focus) moves "today", e.g. past midnight.
	watch(dataUpdatedAt, () => (today.value = todayIso(new Date())));

	const rows = computed(() => {
		const list = [...(data.value?.stock ?? [])];
		// The server has no "changed" order; newest first here.
		if (sort.value === 'changed')
			list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
		return list;
	});
	const filtered = computed(() => !!search.value || expiring.value);
	const empty = computed(
		() => !!data.value && !rows.value.length && !filtered.value
	);

	const place = computed({
		get: () => props.locationId ?? '',
		set: (id: string) =>
			void router.push(
				id
					? {
							name: 'space-location',
							params: { id: props.spaceId, locationId: id },
						}
					: { name: 'space', params: { id: props.spaceId } }
			),
	});
	const columns = computed<DataTableColumn<StockRow>[]>(() => [
		{
			id: 'product',
			header: t('stock.product'),
			accessor: (r) => r.product.name,
			cellClass: 'font-semibold max-sm:wrap-anywhere',
		},
		{
			id: 'location',
			header: t('stock.location'),
			accessor: (r) => r.location.name,
			cellClass:
				'max-sm:col-start-1 max-sm:text-muted max-sm:wrap-anywhere',
		},
		...(props.expiry
			? [
					{
						id: 'expiresOn',
						header: t('stock.bestBefore'),
						cellClass: 'max-sm:col-start-1',
					},
				]
			: []),
		{
			id: 'quantity',
			header: t('stock.quantity'),
			align: 'end' as const,
			cellClass: 'max-sm:col-start-2 max-sm:row-start-1',
		},
		...(booking.value
			? [
					{
						id: 'book',
						header: t('stock.book'),
						align: 'end' as const,
						cellClass:
							'max-sm:col-start-2 max-sm:row-start-2 max-sm:row-span-2 max-sm:self-end',
					},
				]
			: []),
	]);
	// On phones a row is a card: item and quantity, below them place and date
	// beside the actions.
	const cards = {
		table: 'max-sm:block max-sm:min-w-0 max-sm:[&>tbody]:block',
		head: 'max-sm:sr-only',
		row: 'max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:py-2 max-sm:border-b max-sm:border-line max-sm:*:border-b-0',
		td: 'max-sm:block max-sm:py-1',
	};
	const canOpen = (r: StockRow) =>
		props.expiry && !r.openedOn && Number(r.quantity) > 0;
	const moreBookings = (r: StockRow) => [
		...(canOpen(r)
			? [
					{
						value: 'open',
						label: t('stock.title.open'),
						icon: PackageOpen,
					},
				]
			: []),
		{ value: 'move', label: t('stock.move'), icon: ArrowRightLeft },
		{ value: 'adjust', label: t('stock.adjust'), icon: ClipboardList },
		{ value: 'empty', label: t('stock.title.empty'), icon: PackageX },
	];

	const openedText = (openedOn: string) =>
		t('stock.opened', {
			date: formatShortExpiry(
				openedOn,
				today.value,
				locale.value === 'de' ? 'de' : 'en'
			),
		});

	const rowId = (r: StockRow) => r.id;
	const quantityText = (r: StockRow) =>
		formatQuantity(Number(r.quantity), r.product.baseUnit, locale.value);
	const state = (r: StockRow) =>
		expiryState(r.expiresOn ?? null, today.value, warnDays.value);
	// A calendar date as dd.mm.yyyy: UTC, so it never shifts a day.
	const dateText = (iso: string) =>
		new Intl.DateTimeFormat(locale.value, {
			day: '2-digit',
			month: '2-digit',
			year: 'numeric',
			timeZone: 'UTC',
		}).format(new Date(iso));
</script>

<template>
	<div class="flex flex-col gap-7">
		<NativeSelect
			v-if="!empty"
			v-model="place"
			class="w-full sm:w-72"
			:aria-label="t('stock.chooseLocation')"
			data-testid="location-select"
			:items="[
				{ value: '', label: t('locations.all') },
				...locations.map((l) => ({
					value: l.id,
					label: locationLabel(l),
				})),
			]"
		/>
		<!-- The location page puts its path here. -->
		<slot />
		<EmptyState
			v-if="empty"
			variant="dashed"
			:icon="Package"
			:heading-level="2"
			:title="t('stock.none')"
			:description="
				!booking
					? undefined
					: locations.length
						? t('stock.emptyTextHere')
						: t('stock.emptyText')
			"
		>
			<template v-if="booking" #actions>
				<Button
					:leading-icon="PackagePlus"
					data-testid="empty-receive"
					@click="emit('book', 'receive')"
					>{{ t('stock.title.receive') }}</Button
				>
				<Button
					v-if="role === 'manager'"
					variant="outline"
					:leading-icon="MapPinPlus"
					data-testid="empty-new-location"
					@click="creating = true"
					>{{ t('locations.new') }}</Button
				>
			</template>
		</EmptyState>
		<LocationDialog
			v-if="creating"
			:space-id="spaceId"
			:space-name="spaceName"
			:locations="locations"
			:location="null"
			:parent-id="locationId"
			@done="creating = false"
		/>
		<template v-if="!empty">
			<ExpiryTimeline
				v-if="expiry && soon"
				:rows="soon.stock"
				:today="today"
				:warn-days="warnDays"
			/>
			<section
				v-table-roles
				:aria-label="t('stock.tab')"
				class="flex min-w-0 flex-col gap-3"
			>
				<div class="flex flex-wrap items-center gap-x-4 gap-y-3">
					<Input
						v-model="search"
						type="search"
						class="min-w-40 flex-[1_1_15rem]"
						:leading-icon="Search"
						:placeholder="t('stock.search')"
						:aria-label="t('stock.search')"
						data-testid="search"
					/>
					<Checkbox
						v-if="expiry"
						v-model:checked="expiring"
						data-testid="expiring"
						>{{ t('stock.expiring') }}</Checkbox
					>
					<NativeSelect
						v-model="sort"
						class="w-44"
						:aria-label="t('stock.sortBy')"
						:items="[
							...(expiry
								? [
										{
											value: 'expires',
											label: t('stock.sortExpires'),
										},
									]
								: []),
							{ value: 'name', label: t('stock.sortName') },
							{ value: 'changed', label: t('stock.sortChanged') },
						]"
					/>
				</div>
				<Alert v-if="error" status="danger">{{
					t('errors.generic')
				}}</Alert>
				<p v-else-if="data && !rows.length" class="text-muted">
					{{ t('stock.noMatch') }}
				</p>
				<DataTable
					v-else-if="rows.length"
					:data="rows"
					:columns="columns"
					:caption="t('stock.tab')"
					:get-row-id="rowId"
					:classes="cards"
					class="ws-touch"
				>
					<template #cell-product="{ row }">
						<div class="flex flex-wrap items-center gap-1.5">
							{{ row.product.name }}
							<!-- Opened before the module was switched off: it
							     tells the two rows of the product apart. -->
							<Badge
								v-if="!expiry && row.openedOn"
								variant="info"
								>{{ openedText(row.openedOn) }}</Badge
							>
						</div>
					</template>
					<template #cell-expiresOn="{ row }">
						<div class="flex flex-wrap items-center gap-1.5">
							<template v-if="row.expiresOn">
								<!-- On phones the header is not visible. -->
								<span
									class="text-muted sm:hidden"
									aria-hidden="true"
									>{{ t('stock.bestBefore') }}</span
								>
								<Badge
									v-if="
										state(row) === 'expired' ||
										state(row) === 'soon'
									"
									:variant="
										state(row) === 'expired'
											? 'danger'
											: 'warn'
									"
									><TabularNum
										:text="dateText(row.expiresOn)"
									/>
									<span class="sr-only"
										>({{
											t(
												`stock.expiryState.${state(row)}`
											)
										}})</span
									></Badge
								>
								<TabularNum
									v-else
									:text="dateText(row.expiresOn)"
								/>
							</template>
							<Badge v-if="row.openedOn" variant="info">{{
								openedText(row.openedOn)
							}}</Badge>
						</div>
					</template>
					<template #cell-quantity="{ row }">
						<div class="flex flex-col items-end gap-1">
							<TabularNum :text="quantityText(row)" />
							<Badge
								v-if="
									row.needsReview || Number(row.quantity) < 0
								"
								variant="warn"
								>{{ t('stock.needsReview') }}</Badge
							>
						</div>
					</template>
					<template #cell-book="{ row }">
						<div class="flex items-center justify-end gap-1">
							<Button
								size="sm"
								variant="outline"
								:aria-label="
									t('stock.consumeItem', {
										name: row.product.name,
									})
								"
								data-testid="consume"
								@click="emit('book', 'consume', row)"
								>{{ t('stock.consume') }}</Button
							>
							<Menu
								:items="moreBookings(row)"
								:classes="{
									content: 'max-sm:[&_[role=menuitem]]:h-11',
								}"
								placement="bottom-end"
								@select="
									(kind) =>
										emit('book', kind as BookingKind, row)
								"
							>
								<IconButton
									:icon="Ellipsis"
									variant="text"
									size="sm"
									:label="
										t('stock.moreBookings', {
											name: row.product.name,
										})
									"
									data-testid="more"
								/>
							</Menu>
						</div>
					</template>
				</DataTable>
			</section>
		</template>
	</div>
</template>
