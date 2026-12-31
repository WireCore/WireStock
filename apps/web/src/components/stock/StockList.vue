<script setup lang="ts">
	import { computed, ref, watch } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { RouterLink, useRouter } from 'vue-router';
	import { useQuery, useQueryClient } from '@tanstack/vue-query';
	import {
		ArrowRightLeft,
		CalendarClock,
		ClipboardList,
		Ellipsis,
		MapPinPlus,
		Package,
		PackageOpen,
		PackagePlus,
		PackageX,
		QrCode,
		Search,
		ShoppingCart,
		Tag,
	} from '@lucide/vue';
	import {
		formatQuantity,
		formatShortExpiry,
		newMovementId,
		todayIso,
	} from '@wirestock/client';
	import {
		ActionBar,
		Alert,
		Badge,
		Button,
		Checkbox,
		EmptyState,
		IconButton,
		Input,
		Menu,
		NativeSelect,
		toast,
	} from '@wirecore/wirelayer-vue';
	import {
		DataTable,
		type DataTableColumn,
	} from '@wirecore/wirelayer-vue/data-table';
	import LocationDialog from '../locations/LocationDialog.vue';
	import TabularNum from '../TabularNum.vue';
	import { useDebounced } from '../../lib/debounced';
	import { devicesQuery, whereText } from '../../lib/devices';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import {
		bestBefore,
		isTracked,
		lotLabel,
		lotRoute,
		lotText,
	} from '../../lib/lots';
	import { mySettingsQuery } from '../../lib/settings';
	import {
		addShoppingItemMutation,
		shoppingListQuery,
	} from '../../lib/shopping';
	import { vTableRoles } from '../../lib/tableRoles';
	import {
		canBook,
		locationLabel,
		stockQuery,
		type LocationRow,
	} from '../../lib/stock';
	import BulkEditDialog from './BulkEditDialog.vue';
	import ExpiryDate from './ExpiryDate.vue';
	import ExpiryTimeline from './ExpiryTimeline.vue';
	import MoveRowsDialog from './MoveRowsDialog.vue';
	import type { BookingKind, StockRow, TakeFrom } from './types';

	const props = defineProps<{
		spaceId: string;
		locationId: string | null;
		/// The role for controls (a read-only space counts as viewer).
		role: string;
		/// The space has the expiry module (best-before dates).
		expiry: boolean;
		/// The space has a shopping list.
		shopping?: boolean;
		/// The space has the module `serials`: the search finds devices that are
		/// not in stock here too.
		serials?: boolean;
		locations: LocationRow[];
		/// Names the space in the "New location" dialog.
		spaceName: string;
	}>();
	const emit = defineEmits<{
		book: [type: BookingKind, item?: StockRow, take?: TakeFrom];
		/// Print labels for these products.
		labels: [productIds: string[]];
	}>();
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

	const queryClient = useQueryClient();
	const selection = ref<string[]>([]);
	// Another space or place mounts a new list; a sort order keeps the choice.
	watch([search, expiring], () => (selection.value = []));
	/// Without rows that went meanwhile.
	const selected = computed(() =>
		rows.value.filter((r) => selection.value.includes(r.id))
	);
	const selectedProducts = computed(() => [
		...new Set(selected.value.map((r) => r.product.id)),
	]);
	const allTicked = computed(() =>
		!selected.value.length
			? false
			: selected.value.length === rows.value.length || 'indeterminate'
	);
	const bulk = ref<'move' | 'edit'>();
	/// The server takes 200 at once.
	function start(run: () => void) {
		if (selected.value.length > 200)
			toast({ type: 'error', title: t('bulk.tooMany') });
		else run();
	}
	function bulkDone() {
		bulk.value = undefined;
		selection.value = [];
	}
	const adding = ref(false);
	/// Products with an open line stay as they are: a second line without an
	/// amount would replace an automatic one that has one.
	async function addToShopping() {
		adding.value = true;
		try {
			const { shoppingList } = await gql(shoppingListQuery, {
				spaceId: props.spaceId,
				includeChecked: false,
			});
			const open = new Set(shoppingList.map((i) => i.product?.id));
			const ids = selectedProducts.value;
			const missing = ids.filter((id) => !open.has(id));
			for (const productId of missing)
				await gql(addShoppingItemMutation, {
					input: {
						id: newMovementId(),
						spaceId: props.spaceId,
						productId,
					},
				});
			const known = ids.length - missing.length;
			toast({
				type: missing.length ? 'success' : 'info',
				title: t('bulk.added', missing.length),
				...(known && { description: t('bulk.onList', known) }),
			});
			selection.value = [];
		} catch (e) {
			toast({ type: 'error', title: errorText(e) });
		} finally {
			adding.value = false;
			await queryClient.invalidateQueries({
				queryKey: ['shopping', props.spaceId],
			});
		}
	}

	/// Devices with the number that no row shows: at another place, in another
	/// space, or not in stock any more.
	const term = useDebounced(search);
	const { data: deviceData } = useQuery({
		queryKey: computed(() => [
			'stock',
			props.spaceId,
			'devices',
			term.value,
		]),
		queryFn: () =>
			gql(devicesQuery, {
				spaceId: props.spaceId,
				search: term.value,
				take: 5,
			}),
		enabled: () => !!props.serials && term.value.trim().length >= 2,
	});
	const otherDevices = computed(() => {
		const list = deviceData.value?.devices;
		if (!list || term.value !== search.value.trim() || !data.value)
			return [];
		return list.devices
			.filter((d) => !rows.value.some((r) => r.lot?.id === d.lot.id))
			.map(({ lot, product, ...d }) => ({
				lot,
				text: `${product.name}, ${whereText(d, props.spaceId, list.spaces)}`,
			}));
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
	/// The tick keeps its own distance to the text beside it on phones.
	const beside = computed(() => (booking.value ? 'max-sm:ps-0' : ''));
	const columns = computed<DataTableColumn<StockRow>[]>(() => [
		{
			id: 'product',
			header: t('stock.product'),
			accessor: (r) => r.product.name,
			cellClass: `font-semibold max-sm:col-start-2 max-sm:col-end-4 max-sm:wrap-anywhere ${beside.value}`,
		},
		{
			id: 'location',
			header: t('stock.location'),
			accessor: (r) => r.location.name,
			// A row of its own: beside the buttons its words would break.
			cellClass: `max-sm:col-start-2 max-sm:col-end-5 max-sm:text-muted max-sm:wrap-anywhere ${beside.value}`,
		},
		...(props.expiry
			? [
					{
						id: 'expiresOn',
						header: t('stock.bestBefore'),
						cellClass: `max-sm:col-start-2 ${beside.value}`,
					},
				]
			: [
					{
						id: 'category',
						header: t('catalog.category'),
						accessor: (r: StockRow) => r.product.category ?? '–',
						cellClass: (r: StockRow) =>
							r.product.category
								? `max-sm:col-start-2 max-sm:text-muted max-sm:wrap-anywhere ${beside.value}`
								: 'text-muted max-sm:hidden!',
					},
				]),
		{
			id: 'quantity',
			header: t('stock.quantity'),
			align: 'end' as const,
			cellClass: 'max-sm:col-start-4 max-sm:row-start-1',
		},
		...(booking.value
			? [
					{
						id: 'book',
						header: t('stock.book'),
						align: 'end' as const,
						cellClass:
							'max-sm:col-start-3 max-sm:col-end-5 max-sm:row-start-3 max-sm:self-end',
					},
				]
			: []),
	]);
	// On phones a row is a card: tick, item and quantity, below them place and
	// date beside the actions. The name may reach over the actions' column.
	const cards = {
		table: 'max-sm:block max-sm:min-w-0 max-sm:[&>tbody]:block',
		// Its tick is out of sight there; the one above the rows takes over.
		head: 'max-sm:sr-only max-sm:[&_label]:hidden',
		selectCell:
			'max-sm:row-span-2 max-sm:w-auto max-sm:p-0! max-sm:[&_label]:min-h-11 max-sm:[&_label]:min-w-11 max-sm:[&_label]:items-center max-sm:[&_label]:justify-center',
		row: 'max-sm:grid max-sm:grid-cols-[auto_minmax(0,1fr)_auto_auto] max-sm:py-2 max-sm:border-b max-sm:border-line max-sm:*:border-b-0',
		td: 'max-sm:block max-sm:py-1',
	};
	const canOpen = (r: StockRow) =>
		props.expiry && !r.openedOn && Number(r.quantity) > 0;
	const moreBookings = (r: StockRow) => [
		// Which device goes out is never left to the server.
		...(r.product.tracking === 'batch'
			? [
					{
						value: 'oldest',
						label: t('lots.takeOldest'),
						icon: CalendarClock,
					},
				]
			: []),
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

	function more(kind: string, r: StockRow) {
		if (kind === 'oldest') emit('book', 'consume', r, 'oldest');
		else emit('book', kind as BookingKind, r);
	}

	const openedText = (openedOn: string) =>
		t('stock.opened', {
			date: formatShortExpiry(
				openedOn,
				today.value,
				locale.value === 'de' ? 'de' : 'en'
			),
		});

	const rowId = (r: StockRow) => r.id;
	const rowLabel = (r: StockRow) =>
		[r.product.name, lotLabel(r), r.location.name]
			.filter(Boolean)
			.join(', ');
	const needsReview = (r: StockRow) =>
		r.needsReview || Number(r.quantity) < 0;
	const quantityText = (r: StockRow) =>
		formatQuantity(Number(r.quantity), r.product.baseUnit, locale.value);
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
				:class="{ 'pb-28': selected.length }"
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
				<p
					v-else-if="data && !rows.length && !otherDevices.length"
					class="text-muted"
				>
					{{ t('stock.noMatch') }}
				</p>
				<p
					v-if="
						rows.some(
							(r) =>
								needsReview(r) &&
								(r.lot || isTracked(r.product))
						)
					"
					class="text-sm text-muted"
					data-testid="review-text"
				>
					{{ t('lots.reviewText', { mark: t('stock.needsReview') }) }}
				</p>
				<Checkbox
					v-if="booking && rows.length"
					:checked="allTicked"
					class="sm:hidden"
					:classes="{ base: 'min-h-11 items-center ps-3.5' }"
					data-testid="select-all"
					@update:checked="
						(on) =>
							(selection =
								on === true ? rows.map((r) => r.id) : [])
					"
					>{{ t('bulk.selectAll') }}</Checkbox
				>
				<DataTable
					v-if="rows.length"
					v-model:selection="selection"
					:selectable="booking"
					:select-all-label="t('bulk.selectAll')"
					:row-label="rowLabel"
					:data="rows"
					:columns="columns"
					:caption="t('stock.tab')"
					:get-row-id="rowId"
					:classes="cards"
					class="ws-touch"
				>
					<template #cell-product="{ row }">
						<div class="flex flex-wrap items-center gap-x-1.5">
							{{ row.product.name }}
							<!-- Opened before the module was switched off: it
							     tells the two rows of the product apart. -->
							<Badge
								v-if="!expiry && row.openedOn"
								variant="info"
								>{{ openedText(row.openedOn) }}</Badge
							>
							<RouterLink
								v-if="row.lot"
								:to="lotRoute(spaceId, row.lot)"
								class="w-full text-[13px] font-normal text-muted underline max-sm:inline-flex max-sm:min-h-11 max-sm:items-center"
								data-testid="row-lot"
								>{{ lotText(row.lot) }}</RouterLink
							>
							<span
								v-else-if="isTracked(row.product)"
								class="w-full text-[13px] font-normal text-muted"
								data-testid="row-lot"
								>{{ lotLabel(row) }}</span
							>
						</div>
					</template>
					<template #cell-expiresOn="{ row }">
						<div class="flex flex-wrap items-center gap-1.5">
							<template v-if="bestBefore(row)">
								<!-- On phones the header is not visible. -->
								<span
									class="text-muted sm:hidden"
									aria-hidden="true"
									>{{ t('stock.bestBefore') }}</span
								>
								<ExpiryDate
									:date="bestBefore(row)!"
									:today="today"
									:warn-days="warnDays"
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
							<Badge v-if="needsReview(row)" variant="warn">{{
								t('stock.needsReview')
							}}</Badge>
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
								@select="(kind) => more(kind, row)"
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
				<div
					v-if="otherDevices.length"
					class="flex flex-col gap-1"
					data-testid="other-devices"
				>
					<h2 class="text-sm font-medium">
						{{ t('devices.others') }}
					</h2>
					<ul class="ws-list">
						<li
							v-for="{ lot, text } in otherDevices"
							:key="lot.id"
							class="flex min-h-11 flex-wrap items-center gap-x-3 py-1.5"
						>
							<RouterLink
								:to="lotRoute(spaceId, lot)"
								class="font-semibold underline wrap-anywhere"
								>{{ lot.code }}</RouterLink
							>
							<span class="text-muted wrap-anywhere">{{
								text
							}}</span>
						</li>
					</ul>
				</div>
			</section>
			<ActionBar
				:count="selected.length"
				:label="t('bulk.actions', selected.length)"
				:clear-label="t('bulk.clear')"
				class="ws-touch max-sm:flex-wrap max-sm:justify-center max-sm:ps-1.5"
				data-testid="action-bar"
				@clear="selection = []"
			>
				<Button
					variant="text"
					size="sm"
					:leading-icon="ArrowRightLeft"
					data-testid="bulk-open-move"
					@click="start(() => (bulk = 'move'))"
					>{{ t('stock.move') }}</Button
				>
				<Button
					v-if="role === 'manager'"
					variant="text"
					size="sm"
					:leading-icon="Tag"
					data-testid="bulk-open-edit"
					@click="start(() => (bulk = 'edit'))"
					>{{ t('catalog.category') }}</Button
				>
				<Button
					variant="text"
					size="sm"
					:leading-icon="QrCode"
					data-testid="bulk-labels"
					@click="start(() => emit('labels', selectedProducts))"
					>{{ t('labels.tab') }}</Button
				>
				<Button
					v-if="shopping"
					variant="text"
					size="sm"
					:leading-icon="ShoppingCart"
					:disabled="adding"
					data-testid="bulk-shopping"
					@click="start(addToShopping)"
					>{{ t('shopping.tab') }}</Button
				>
			</ActionBar>
		</template>
		<!-- Not in the block above: moving the last rows away empties it. -->
		<MoveRowsDialog
			v-if="bulk === 'move'"
			:space-id="spaceId"
			:stock-item-ids="selected.map((r) => r.id)"
			:locations="locations"
			@done="bulkDone"
			@cancel="bulk = undefined"
		/>
		<BulkEditDialog
			v-if="bulk === 'edit'"
			:space-id="spaceId"
			:product-ids="selectedProducts"
			@done="bulkDone"
			@cancel="bulk = undefined"
		/>
	</div>
</template>
