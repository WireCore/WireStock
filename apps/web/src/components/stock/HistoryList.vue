<script setup lang="ts">
	import { computed, ref, watch, type Component } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { RouterLink, useRoute, useRouter } from 'vue-router';
	import {
		keepPreviousData,
		useInfiniteQuery,
		useQuery,
	} from '@tanstack/vue-query';
	import {
		ArrowRightLeft,
		ClipboardCheck,
		ClipboardList,
		Download,
		HandHelping,
		History,
		Import,
		PackageMinus,
		PackageOpen,
		PackagePlus,
		PackageX,
		Truck,
		Undo2,
	} from '@lucide/vue';
	import { formatQuantity, formatUnits } from '@wirestock/client';
	import {
		Alert,
		Avatar,
		Button,
		Combobox,
		DatePicker,
		EmptyState,
		Field,
		Input,
		MultiSelect,
		NativeSelect,
	} from '@wirecore/wirelayer-vue';
	import {
		DataTable,
		type DataTableColumn,
	} from '@wirecore/wirelayer-vue/data-table';
	import { useDebounced } from '../../lib/debounced';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import {
		filterOf,
		historyCsv,
		KINDS,
		kindText,
		productChoices,
		projectChoices,
		withFilter,
		type HistoryFilter,
		type Kind,
	} from '../../lib/history';
	import {
		byLot,
		isNaming,
		lotRoute,
		lotText,
		withoutText,
	} from '../../lib/lots';
	import { receiptFullText } from '../../lib/orders';
	import { projectRoute, projectText } from '../../lib/projects';
	import TabularNum from '../TabularNum.vue';
	import {
		dateTimeText,
		locationLabel,
		movementsQuery,
		movementUsersQuery,
		type LocationRow,
	} from '../../lib/stock';
	import { vTableRoles } from '../../lib/tableRoles';

	const props = defineProps<{
		spaceId: string;
		locations: LocationRow[];
		/// The signed-in user, to label their own bookings.
		meId?: string;
		/// The space has the module `units`: bookings name their unit.
		units?: boolean;
		/// Something was booked on a project, or could be.
		projects?: boolean;
	}>();
	const { t, locale } = useI18n();

	const route = useRoute();
	const router = useRouter();
	/// In the address: a reload and the way back show the same bookings.
	const filter = computed(() => filterOf(route.query));
	const filtered = computed(() => Object.keys(filter.value).length > 0);
	const set = (more: HistoryFilter) =>
		void router.replace({
			query: withFilter(route.query, { ...filter.value, ...more }),
		});
	/// A field of the filters as a model; "" and null are none.
	const field = (name: Exclude<keyof HistoryFilter, 'kinds'>) =>
		computed({
			// eslint-disable-next-line security/detect-object-injection -- closed union
			get: () => filter.value[name] ?? '',
			set: (value: string | null) => set({ [name]: value ?? '' }),
		});
	const productId = field('productId');
	const locationId = field('locationId');
	const userId = field('userId');
	const projectId = field('projectId');
	const from = field('from');
	const to = field('to');
	const kinds = computed({
		get: () => filter.value.kinds ?? [],
		set: (value: Kind[]) => set({ kinds: value }),
	});
	const typed = ref(filter.value.reference ?? '');
	const term = useDebounced(typed);
	watch(term, (reference) => {
		if (reference !== (filter.value.reference ?? '')) set({ reference });
	});
	// Changed by the browser's buttons, not by the field.
	watch(
		() => filter.value.reference ?? '',
		(reference) => {
			if (reference !== term.value) typed.value = reference;
		}
	);
	function clear() {
		typed.value = '';
		void router.replace({ query: withFilter(route.query, {}) });
	}

	const TAKE = 50;
	const { data, error, hasNextPage, isFetchingNextPage, fetchNextPage } =
		useInfiniteQuery({
			queryKey: computed(() => [
				'movements',
				props.spaceId,
				'list',
				filter.value,
			]),
			queryFn: async ({ pageParam }) => {
				// One more tells whether there are more.
				const { movements } = await gql(movementsQuery, {
					spaceId: props.spaceId,
					...filter.value,
					take: TAKE + 1,
					before: pageParam,
				});
				return {
					items: movements.slice(0, TAKE),
					next:
						movements.length > TAKE
							? movements[TAKE - 1]!.id
							: null,
				};
			},
			initialPageParam: null as string | null,
			getNextPageParam: (page) => page.next,
			placeholderData: keepPreviousData,
		});
	const movements = computed(() =>
		(data.value?.pages ?? []).flatMap((p) => p.items)
	);
	type Row = (typeof movements.value)[number];

	const icons: Record<string, Component> = {
		receive: PackagePlus,
		consume: PackageMinus,
		move: ArrowRightLeft,
		adjust: ClipboardList,
		empty: PackageX,
		container_move: Truck,
		migration: Import,
		open: PackageOpen,
		issue: HandHelping,
		return: Undo2,
	};
	const columns = computed<DataTableColumn<Row>[]>(() => [
		{
			id: 'type',
			header: t('history.type'),
			cellClass: 'max-sm:row-start-1',
		},
		{
			id: 'product',
			header: t('history.product'),
			accessor: (m) => m.product?.name ?? m.movedLocation?.name ?? '',
			cellClass: 'max-sm:row-start-2 max-sm:wrap-anywhere',
		},
		{
			id: 'location',
			header: t('history.location'),
			accessor: (m) =>
				[m.fromLocation?.name, m.toLocation?.name]
					.filter(Boolean)
					.join(' → '),
			cellClass:
				'max-sm:row-start-3 max-sm:text-muted max-sm:wrap-anywhere',
		},
		{
			id: 'quantity',
			header: t('history.quantity'),
			accessor: (m) => quantityText(m),
			cellClass: 'max-sm:row-start-1 max-sm:self-center max-sm:text-end',
		},
		{
			id: 'reference',
			header: t('history.reference'),
			cellClass: (m) =>
				hasReference(m)
					? 'max-sm:row-start-4 max-sm:col-span-2 wrap-anywhere'
					: 'max-sm:hidden!',
		},
		{
			id: 'person',
			header: t('history.person'),
			cellClass: 'max-sm:row-start-2 max-sm:justify-self-end',
		},
		{
			id: 'time',
			header: t('history.time'),
			cellClass: 'max-sm:row-start-5 max-sm:col-span-2 max-sm:text-muted',
		},
	]);
	// On phones a row is a card: booking and quantity, product and person,
	// place, reference, time.
	const cards = {
		table: 'max-sm:block max-sm:min-w-0 max-sm:[&>tbody]:block',
		head: 'max-sm:sr-only',
		row: 'max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:py-2 max-sm:border-b max-sm:border-line max-sm:*:border-b-0',
		td: 'max-sm:block max-sm:py-1',
	};
	// Signed as booked; formatQuantity writes the typographic minus. A count
	// books the difference: a gain reads "+3", no change "±0" (as an empty
	// of nothing does).
	function quantityText(m: Row) {
		if (!m.quantity || !m.product) return '';
		const quantity = Number(m.quantity);
		const text = formatQuantity(quantity, m.product.baseUnit, locale.value);
		if (Math.round(quantity * 1000) === 0) return `±${text}`;
		// "−2 Karton (240 Stück)". Not for a count: its unitQuantity is what
		// was counted, the quantity the difference.
		if (props.units && m.unitName && m.unitQuantity && m.type !== 'adjust')
			return `${formatUnits(
				Math.sign(quantity) * Number(m.unitQuantity),
				m.unitName,
				locale.value
			)} (${formatQuantity(Math.abs(quantity), m.product.baseUnit, locale.value)})`;
		return m.type === 'adjust' && quantity > 0 ? `+${text}` : text;
	}
	/// The batches of a booking; none where it had nothing to do with one.
	function lots(m: Row) {
		const parts = byLot(m.parts ?? []);
		if (!parts.some((p) => p.lot)) return [];
		// What was looked for is not hidden among the others.
		const looked = filter.value.reference?.toLowerCase();
		if (looked)
			parts.sort(
				(a, b) =>
					Number(!!b.lot?.code.toLowerCase().includes(looked)) -
					Number(!!a.lot?.code.toLowerCase().includes(looked))
			);
		return parts.map(({ lot, quantity }) => ({
			lot,
			text: [
				lot ? lotText(lot) : withoutText(m.product?.tracking),
				...(parts.length > 1 && lot?.kind !== 'serial'
					? [
							formatQuantity(
								quantity,
								m.product?.baseUnit ?? '',
								locale.value
							),
						]
					: []),
			].join(': '),
		}));
	}
	/// A booking can have 200 devices.
	const SHOWN = 5;
	const unfolded = ref(new Set<string>());
	const shownLots = (m: Row) =>
		unfolded.value.has(m.id) ? lots(m) : lots(m).slice(0, SHOWN);
	const named = (m: Row) =>
		isNaming(
			m,
			!!m.parts?.some(
				(p) => p.lot?.kind === 'serial' && Number(p.quantity) > 0
			)
		);
	const personText = (m: Row) =>
		m.assignment &&
		t(m.type === 'return' ? 'history.fromPerson' : 'history.toPerson', {
			name: m.assignment.person.name,
		});
	const hasReference = (m: Row) =>
		!!(
			m.receipt ||
			m.project ||
			m.assignment ||
			m.countSessionId ||
			m.clientName
		) || lots(m).length > 0;
	const rowId = (m: Row) => m.id;
	const who = (m: Row) =>
		m.user.id === props.meId ? t('history.you') : m.user.name;
	const { data: userData } = useQuery({
		queryKey: computed(() => ['movements', props.spaceId, 'users']),
		queryFn: () => gql(movementUsersQuery, { spaceId: props.spaceId }),
	});
	/// "" for all. One the address names but the space has no more is said.
	const withAll = (
		items: { value: string; label: string }[],
		chosen: string
	) => [
		{ value: '', label: t('history.any') },
		...items,
		...(chosen && !items.some((i) => i.value === chosen)
			? [{ value: chosen, label: t('history.unknown') }]
			: []),
	];
	const products = productChoices(props.spaceId);
	const projectsOf = projectChoices(props.spaceId);
	const link =
		'block w-fit text-[13px] text-muted underline max-sm:flex max-sm:min-h-11 max-sm:items-center';
</script>

<template>
	<div v-table-roles class="ws-touch flex flex-col gap-6">
		<EmptyState
			v-if="data && !movements.length && !filtered"
			variant="dashed"
			:icon="History"
			:heading-level="2"
			:title="t('history.empty')"
			:description="t('history.emptyText')"
		/>
		<template v-else>
			<div class="grid grid-cols-2 items-end gap-3 sm:flex sm:flex-wrap">
				<Field
					:label="t('history.reference')"
					class="col-span-2 min-w-0 sm:w-80"
				>
					<Input
						v-model="typed"
						type="search"
						maxlength="255"
						:placeholder="t('history.referenceHint')"
						data-testid="filter-reference"
					/>
				</Field>
				<Field :label="t('history.kind')" class="min-w-0 sm:w-48">
					<MultiSelect
						v-model="kinds"
						:items="
							KINDS.map((value) => ({
								value,
								label: kindText(value),
							}))
						"
						:max-shown="1"
						:summary="(n) => t('history.kindsChosen', { n })"
						:placeholder="t('history.any')"
						clearable
						data-testid="filter-kinds"
					/>
				</Field>
				<Field :label="t('history.product')" class="min-w-0 sm:w-56">
					<Combobox
						:model-value="productId || null"
						:items="[]"
						:data-source="products"
						:placeholder="t('history.any')"
						data-testid="filter-product"
						@update:model-value="(v) => (productId = v ?? '')"
					/>
				</Field>
				<Field :label="t('history.location')" class="min-w-0 sm:w-48">
					<NativeSelect
						v-model="locationId"
						data-testid="filter-location"
						:items="
							withAll(
								locations.map((l) => ({
									value: l.id,
									label: locationLabel(l),
								})),
								locationId
							)
						"
					/>
				</Field>
				<Field :label="t('history.person')" class="min-w-0 sm:w-48">
					<NativeSelect
						v-model="userId"
						data-testid="filter-user"
						:items="
							withAll(
								(userData?.movementUsers ?? []).map((u) => ({
									value: u.id,
									label:
										u.id === meId
											? t('history.you')
											: u.name,
								})),
								userId
							)
						"
					/>
				</Field>
				<Field
					v-if="projects || projectId"
					:label="t('history.project')"
					class="col-span-2 min-w-0 sm:w-56"
				>
					<Combobox
						:model-value="projectId || null"
						:items="[]"
						:data-source="projectsOf"
						:placeholder="t('history.any')"
						data-testid="filter-project"
						@update:model-value="(v) => (projectId = v ?? '')"
					/>
				</Field>
				<Field :label="t('history.from')" class="min-w-0 sm:w-44">
					<DatePicker
						v-model="from"
						:max="to || undefined"
						:locale="locale"
						data-testid="filter-from"
					/>
				</Field>
				<Field :label="t('history.to')" class="min-w-0 sm:w-44">
					<DatePicker
						v-model="to"
						:min="from || undefined"
						:locale="locale"
						data-testid="filter-to"
					/>
				</Field>
				<div class="col-span-2 flex flex-wrap gap-2 sm:ms-auto">
					<Button
						v-if="filtered"
						variant="text"
						data-testid="filter-clear"
						@click="clear"
						>{{ t('history.clear') }}</Button
					>
					<!-- Downloads by the browser itself, so no error to show. -->
					<Button as-child variant="outline"
						><a
							:href="historyCsv(spaceId, filter, locale)"
							download
							data-testid="history-csv"
							><Download class="size-4" aria-hidden="true" />{{
								t('history.csv')
							}}</a
						></Button
					>
				</div>
			</div>
			<Alert v-if="error" status="danger">{{ errorText(error) }}</Alert>
			<p
				v-if="data && !movements.length"
				class="text-muted"
				role="status"
				data-testid="history-none"
			>
				{{ t('history.noMatch') }}
			</p>
			<DataTable
				v-if="movements.length"
				:data="movements"
				:columns="columns"
				:caption="t('history.tab')"
				:get-row-id="rowId"
				:classes="cards"
			>
				<template #cell-type="{ row }">
					<div class="flex items-center gap-3">
						<span class="ws-tile" aria-hidden="true">
							<component
								:is="
									row.countSessionId
										? ClipboardCheck
										: (icons[row.type] ?? History)
								"
								class="size-5"
							/>
						</span>
						<span class="font-semibold">{{
							kindText(
								row.countSessionId
									? 'count'
									: named(row)
										? 'identify'
										: row.type
							)
						}}</span>
					</div>
				</template>
				<template #cell-reference="{ row }">
					<RouterLink
						v-if="row.countSessionId"
						:to="{
							name: 'space-count',
							params: {
								id: spaceId,
								countId: row.countSessionId,
							},
						}"
						:class="link"
						data-testid="history-count"
						>{{ t('history.types.count') }}</RouterLink
					>
					<RouterLink
						v-if="row.receipt"
						:to="{
							name: 'space-order',
							params: {
								id: spaceId,
								orderId: row.receipt.orderId,
							},
						}"
						:class="link"
						data-testid="history-receipt"
						>{{ receiptFullText(row.receipt) }}</RouterLink
					>
					<RouterLink
						v-if="row.project"
						:to="projectRoute(spaceId, row.project.id)"
						:class="link"
						data-testid="history-project"
						>{{
							t(
								row.type === 'receive'
									? 'projects.returnedFrom'
									: 'projects.named',
								{ name: projectText(row.project) }
							)
						}}</RouterLink
					>
					<span
						v-if="row.assignment"
						class="block text-[13px] text-muted"
						data-testid="history-holder"
						>{{ personText(row) }}</span
					>
					<template
						v-for="{ lot, text } in shownLots(row)"
						:key="lot?.id ?? ''"
					>
						<RouterLink
							v-if="lot"
							:to="lotRoute(spaceId, lot)"
							:class="link"
							data-testid="history-lot"
							>{{ text }}</RouterLink
						>
						<span v-else class="block text-[13px] text-muted">{{
							text
						}}</span>
					</template>
					<Button
						v-if="shownLots(row).length < lots(row).length"
						type="button"
						variant="text"
						size="sm"
						data-testid="history-more-lots"
						@click="unfolded.add(row.id)"
						>{{
							t('history.moreLots', {
								n: lots(row).length - SHOWN,
							})
						}}</Button
					>
					<span
						v-if="row.clientName"
						class="block text-[13px] text-muted"
						data-testid="history-client"
						>{{
							t('history.via', { client: row.clientName })
						}}</span
					>
				</template>
				<template #cell-person="{ row }">
					<div class="flex items-center gap-2">
						<Avatar
							:name="row.user.name"
							size="sm"
							aria-hidden="true"
						/>
						{{ who(row) }}
					</div>
				</template>
				<template #cell-quantity="{ row }">
					<TabularNum :text="quantityText(row)" />
				</template>
				<template #cell-time="{ row }">
					<TabularNum :text="dateTimeText(row.occurredAt, locale)" />
					<template v-if="row.note">
						<br />
						<span class="text-muted">{{ row.note }}</span>
					</template>
				</template>
			</DataTable>
			<Button
				v-if="hasNextPage"
				variant="outline"
				class="self-center"
				:loading="isFetchingNextPage"
				data-testid="history-more"
				@click="fetchNextPage()"
				>{{ t('history.more') }}</Button
			>
		</template>
	</div>
</template>
