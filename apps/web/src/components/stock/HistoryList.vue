<script setup lang="ts">
	import { computed, ref, type Component } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { RouterLink } from 'vue-router';
	import { useQuery } from '@tanstack/vue-query';
	import {
		ArrowRightLeft,
		ClipboardCheck,
		ClipboardList,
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
		EmptyState,
		Field,
		NativeSelect,
	} from '@wirecore/wirelayer-vue';
	import {
		DataTable,
		type DataTableColumn,
	} from '@wirecore/wirelayer-vue/data-table';
	import { gql } from '../../lib/graphql';
	import {
		byLot,
		isNaming,
		lotRoute,
		lotText,
		withoutText,
	} from '../../lib/lots';
	import { receiptText } from '../../lib/orders';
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
	}>();
	const { t, locale } = useI18n();

	const productId = ref('');
	const locationId = ref('');
	const userId = ref('');

	const { data, error } = useQuery({
		queryKey: computed(() => [
			'movements',
			props.spaceId,
			productId.value,
			locationId.value,
			userId.value,
		]),
		queryFn: () =>
			gql(movementsQuery, {
				spaceId: props.spaceId,
				productId: productId.value || undefined,
				locationId: locationId.value || undefined,
				userId: userId.value || undefined,
			}),
	});
	const movements = computed(() => data.value?.movements ?? []);
	const filtered = computed(
		() => !!(productId.value || locationId.value || userId.value)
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
				[
					m.type === 'return'
						? m.assignment?.person.name
						: m.fromLocation?.name,
					m.type === 'issue'
						? m.assignment?.person.name
						: m.toLocation?.name,
				]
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
			id: 'person',
			header: t('history.person'),
			cellClass: 'max-sm:row-start-2 max-sm:justify-self-end',
		},
		{
			id: 'time',
			header: t('history.time'),
			cellClass: 'max-sm:row-start-4 max-sm:col-span-2 max-sm:text-muted',
		},
	]);
	// On phones a row is a card: booking and quantity, product and person,
	// place, time.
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
	const rowId = (m: Row) => m.id;
	const who = (m: Row) =>
		m.user.id === props.meId ? t('history.you') : m.user.name;
	const { data: userData } = useQuery({
		queryKey: computed(() => ['movements', props.spaceId, 'users']),
		queryFn: () => gql(movementUsersQuery, { spaceId: props.spaceId }),
	});
	// Products of the shown rows; the history has no product list of its own.
	const products = computed(
		() =>
			new Map(
				movements.value.flatMap((m) =>
					m.product ? [[m.product.id, m.product.name] as const] : []
				)
			)
	);
	const withAll = (items: { value: string; label: string }[]) => [
		{ value: '', label: t('history.any') },
		...items,
	];
</script>

<template>
	<div v-table-roles class="flex flex-col gap-6">
		<EmptyState
			v-if="data && !movements.length && !filtered"
			variant="dashed"
			:icon="History"
			:heading-level="2"
			:title="t('history.empty')"
			:description="t('history.emptyText')"
		/>
		<template v-else>
			<div class="flex flex-wrap gap-3">
				<Field :label="t('history.product')" class="w-full sm:w-56">
					<NativeSelect
						v-model="productId"
						data-testid="filter-product"
						:items="
							withAll(
								[...products].map(([value, label]) => ({
									value,
									label,
								}))
							)
						"
					/>
				</Field>
				<Field :label="t('history.location')" class="w-full sm:w-56">
					<NativeSelect
						v-model="locationId"
						data-testid="filter-location"
						:items="
							withAll(
								locations.map((l) => ({
									value: l.id,
									label: locationLabel(l),
								}))
							)
						"
					/>
				</Field>
				<Field :label="t('history.person')" class="w-full sm:w-56">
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
								}))
							)
						"
					/>
				</Field>
			</div>
			<Alert v-if="error" status="danger">{{
				t('errors.generic')
			}}</Alert>
			<p v-else-if="data && !movements.length" class="text-muted">
				{{ t('stock.noMatch') }}
			</p>
			<DataTable
				v-else-if="movements.length"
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
										: icons[row.type]
								"
								class="size-5"
							/>
						</span>
						<RouterLink
							v-if="row.countSessionId"
							:to="{
								name: 'space-count',
								params: {
									id: spaceId,
									countId: row.countSessionId,
								},
							}"
							class="font-semibold underline max-sm:inline-flex max-sm:min-h-11 max-sm:items-center"
							data-testid="history-count"
							>{{ t('history.types.count') }}</RouterLink
						>
						<span v-else class="font-semibold">{{
							t(
								`history.types.${named(row) ? 'identify' : row.type}`
							)
						}}</span>
					</div>
				</template>
				<template #cell-product="{ row }">
					{{ row.product?.name ?? row.movedLocation?.name }}
					<template
						v-for="{ lot, text } in shownLots(row)"
						:key="lot?.id ?? ''"
					>
						<RouterLink
							v-if="lot"
							:to="lotRoute(spaceId, lot)"
							class="block w-fit text-[13px] text-muted underline max-sm:flex max-sm:min-h-11 max-sm:items-center"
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
					<RouterLink
						v-if="row.receipt"
						:to="{
							name: 'space-order',
							params: {
								id: spaceId,
								orderId: row.receipt.orderId,
							},
						}"
						class="block w-fit text-[13px] text-muted underline max-sm:flex max-sm:min-h-11 max-sm:items-center"
						data-testid="history-receipt"
						>{{ receiptText(row.receipt) }}</RouterLink
					>
					<RouterLink
						v-if="row.project"
						:to="projectRoute(spaceId, row.project.id)"
						class="block w-fit text-[13px] text-muted underline max-sm:flex max-sm:min-h-11 max-sm:items-center"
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
					<template v-if="row.note">
						<br />
						<span class="text-muted">{{ row.note }}</span>
					</template>
				</template>
			</DataTable>
		</template>
	</div>
</template>
