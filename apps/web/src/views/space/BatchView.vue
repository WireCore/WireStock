<script setup lang="ts">
	import { computed, inject, ref, type Component } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { RouterLink, useRoute } from 'vue-router';
	import { useQuery } from '@tanstack/vue-query';
	import {
		ArrowLeft,
		ArrowRightLeft,
		ClipboardCheck,
		ClipboardList,
		Download,
		FileText,
		Import,
		PackageMinus,
		PackageOpen,
		PackagePlus,
		PackageX,
		Pencil,
	} from '@lucide/vue';
	import { formatQuantity } from '@wirestock/client';
	import {
		Alert,
		Button,
		IconButton,
		Timeline,
	} from '@wirecore/wirelayer-vue';
	import {
		DataTable,
		type DataTableColumn,
	} from '@wirecore/wirelayer-vue/data-table';
	import LotSupplierDialog from '../../components/suppliers/LotSupplierDialog.vue';
	import TabularNum from '../../components/TabularNum.vue';
	import { signed } from '../../lib/counts';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import { kindText } from '../../lib/history';
	import { receiptText } from '../../lib/orders';
	import {
		dayText,
		isNaming,
		lotTraceQuery,
		type LotTrace,
	} from '../../lib/lots';
	import { projectRoute, projectText } from '../../lib/projects';
	import { dateTimeText } from '../../lib/stock';
	import { spaceKey } from './context';

	const FIRST = 100;
	const { t, locale } = useI18n();
	const space = inject(spaceKey)!;
	const lotId = String(useRoute().params.lotId);
	const { data, error } = useQuery({
		// Under the bookings, so one refreshes it.
		queryKey: ['movements', space.id, 'lot', lotId],
		queryFn: () => gql(lotTraceQuery, { spaceId: space.id, lotId }),
	});
	const trace = computed(() => data.value?.lotTrace);
	const amount = (n: string | number) =>
		formatQuantity(
			Number(n),
			trace.value?.product.baseUnit ?? '',
			locale.value
		);

	const canCorrect = computed(
		() =>
			space.role.value === 'manager' &&
			space.modules.value.includes('orders')
	);
	const correcting = ref(false);

	const figures = computed(() => {
		const r = trace.value!;
		return [
			{ label: t('lots.received'), text: amount(r.received) },
			...(Number(r.corrected)
				? [
						{
							label: t('lots.corrected'),
							text: `${signed(Number(r.corrected))} ${r.product.baseUnit}`,
						},
					]
				: []),
			{ label: t('lots.used'), text: amount(r.used) },
			{ label: t('lots.inStock'), text: amount(r.inStock) },
			{
				label: t('stock.bestBefore'),
				text: r.lot.expiresOn ? dayText(r.lot.expiresOn) : '–',
			},
			...(r.lot.supplier || canCorrect.value
				? [
						{
							label: t('suppliers.one'),
							text: r.lot.supplier?.name ?? t('suppliers.none'),
							edit: canCorrect.value,
						},
					]
				: []),
		];
	});

	const icons: Record<string, Component> = {
		receive: PackagePlus,
		consume: PackageMinus,
		move: ArrowRightLeft,
		adjust: ClipboardList,
		empty: PackageX,
		migration: Import,
		open: PackageOpen,
	};
	/// With its space where the batch was in several.
	function inSpace(spaceId: string, place: string) {
		const { spaces } = trace.value!;
		const name = spaces.find((s) => s.id === spaceId)?.name;
		return spaces.length > 1 && name ? `${name} / ${place}` : place;
	}
	const all = ref(false);
	const steps = computed(() => trace.value?.steps ?? []);
	const way = computed(() =>
		steps.value
			.slice(0, all.value ? undefined : FIRST)
			.map(({ movement: m, quantity }) => {
				const q = Number(quantity);
				const from = m.fromLocation?.name;
				const to = m.toLocation?.name;
				return {
					time: dateTimeText(m.occurredAt, locale.value),
					datetime: m.occurredAt,
					icon: m.countSessionId ? ClipboardCheck : icons[m.type],
					title: [
						kindText(
							m.countSessionId
								? 'count'
								: isNaming(m, q !== 0)
									? 'identify'
									: m.type
						),
						// A count tells the difference, the others an amount; what
						// emptying below zero adds was not used either.
						m.type === 'adjust' ||
						(q > 0 && ['consume', 'empty'].includes(m.type))
							? `${signed(q)} ${trace.value!.product.baseUnit}`
							: amount(Math.abs(q)),
					].join(', '),
					description: [
						m.receipt && receiptText(m.receipt),
						m.project &&
							t('projects.named', {
								name: projectText(m.project),
							}),
						m.note,
						inSpace(
							m.spaceId,
							from && to && from !== to
								? t('lots.fromTo', { from, to })
								: (to ?? from ?? '')
						),
						m.user.name,
					]
						.filter(Boolean)
						.join(', '),
				};
			})
	);

	type Place = LotTrace['places'][number];
	type Use = LotTrace['uses'][number];
	const placeOf = ({ location: l }: Place) =>
		inSpace(l.spaceId, [...l.path.map((p) => p.name), l.name].join(' / '));
	const quantity = {
		id: 'quantity',
		align: 'end' as const,
		cellClass: 'whitespace-nowrap',
	};
	const placeColumns = computed<DataTableColumn<Place>[]>(() => [
		{
			id: 'place',
			header: t('stock.location'),
			accessor: placeOf,
			cellClass: 'wrap-anywhere',
		},
		{ ...quantity, header: t('stock.quantity') },
	]);
	const useColumns = computed<DataTableColumn<Use>[]>(() => [
		{
			id: 'note',
			header: t('lots.use'),
			cellClass: (u: Use) =>
				u.note || u.project
					? 'wrap-anywhere'
					: 'text-muted wrap-anywhere',
		},
		{ ...quantity, header: t('stock.quantity') },
	]);
	const placeId = (p: Place) => p.location.id;
	const useIdOf = (u: Use) => `${u.project?.id ?? ''}:${u.note ?? ''}`;
	const files = [
		{ type: 'csv', icon: Download },
		{ type: 'pdf', icon: FileText },
	] as const;
</script>

<template>
	<div class="ws-touch flex min-w-0 flex-col gap-6">
		<div>
			<Button as-child variant="text" size="sm"
				><RouterLink
					:to="{ name: 'space-batches', params: { id: space.id } }"
					><ArrowLeft class="size-4" aria-hidden="true" />{{
						t('lots.all')
					}}</RouterLink
				></Button
			>
		</div>
		<Alert v-if="error" status="danger">{{ errorText(error) }}</Alert>
		<template v-if="trace">
			<div class="flex flex-wrap items-start justify-between gap-3">
				<div class="flex min-w-0 flex-col gap-1">
					<h2 class="text-lg font-semibold wrap-anywhere">
						{{
							t(`lots.title.${trace.lot.kind}`, {
								name: trace.product.name,
								code: trace.lot.code,
							})
						}}
					</h2>
					<span
						v-if="trace.spaces.length > 1"
						class="text-sm text-muted"
						>{{
							t('lots.inSpaces', {
								names: trace.spaces
									.map((s) => s.name)
									.join(', '),
							})
						}}</span
					>
				</div>
				<div class="flex flex-wrap gap-2">
					<!-- Downloads by the browser itself, so no error to show. -->
					<Button
						v-for="f in files"
						:key="f.type"
						as-child
						variant="outline"
						><a
							:href="`/api/v1/spaces/${space.id}/lots/${lotId}/trace.${f.type}?locale=${locale}`"
							download
							:data-testid="`trace-${f.type}`"
							><component
								:is="f.icon"
								class="size-4"
								aria-hidden="true"
							/>{{ t(`lots.${f.type}`) }}</a
						></Button
					>
				</div>
			</div>
			<Alert
				v-if="trace.elsewhere"
				status="info"
				data-testid="elsewhere"
				>{{ t('lots.elsewhere') }}</Alert
			>
			<dl
				class="grid grid-cols-2 gap-x-6 gap-y-4 border-y border-line py-4 sm:flex sm:flex-wrap sm:gap-x-10"
				data-testid="figures"
			>
				<!-- A supplier's name is longer than the figures. -->
				<div
					v-for="f in figures"
					:key="f.label"
					class="flex flex-col"
					:class="{ 'max-sm:col-span-2': 'edit' in f }"
				>
					<dt class="text-sm text-muted">{{ f.label }}</dt>
					<dd
						class="flex items-center gap-1 text-xl font-semibold tracking-tight wrap-anywhere"
					>
						<TabularNum :text="f.text" />
						<IconButton
							v-if="'edit' in f && f.edit"
							variant="text"
							size="sm"
							class="-my-2"
							:icon="Pencil"
							:label="t('suppliers.ofLotEdit')"
							data-testid="lot-supplier-edit"
							@click="correcting = true"
						/>
					</dd>
				</div>
			</dl>
			<div
				class="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]"
			>
				<section class="flex min-w-0 flex-col gap-3" data-testid="way">
					<h3 class="text-base font-semibold">{{ t('lots.way') }}</h3>
					<Timeline :items="way" :label="t('lots.way')" />
					<Button
						v-if="way.length < steps.length"
						variant="outline"
						size="sm"
						class="self-start"
						data-testid="way-all"
						@click="all = true"
						>{{ t('lots.wayAll', { n: steps.length }) }}</Button
					>
				</section>
				<div class="flex min-w-0 flex-col gap-8">
					<section class="flex flex-col gap-3" data-testid="places">
						<h3 class="text-base font-semibold">
							{{ t('lots.places') }}
						</h3>
						<DataTable
							v-if="trace.places.length"
							:data="trace.places"
							:columns="placeColumns"
							:caption="t('lots.places')"
							:get-row-id="placeId"
						>
							<template #cell-quantity="{ row }"
								><TabularNum :text="amount(row.quantity)"
							/></template>
						</DataTable>
						<p v-else class="text-muted">
							{{ t('lots.placesNone') }}
						</p>
					</section>
					<section class="flex flex-col gap-3" data-testid="uses">
						<h3 class="text-base font-semibold">
							{{ t('lots.uses') }}
						</h3>
						<DataTable
							v-if="trace.uses.length"
							:data="trace.uses"
							:columns="useColumns"
							:caption="t('lots.uses')"
							:get-row-id="useIdOf"
						>
							<template #cell-note="{ row }"
								><RouterLink
									v-if="row.project"
									:to="projectRoute(space.id, row.project.id)"
									class="underline max-sm:inline-flex max-sm:min-h-11 max-sm:items-center"
									data-testid="use-project"
									>{{
										t('projects.named', {
											name: projectText(row.project),
										})
									}}</RouterLink
								><template v-else>{{
									row.note ?? t('lots.noNote')
								}}</template></template
							>
							<template #cell-quantity="{ row }"
								><TabularNum :text="amount(row.quantity)"
							/></template>
						</DataTable>
						<p v-else class="text-muted">
							{{ t('lots.usesNone') }}
						</p>
					</section>
				</div>
			</div>
			<LotSupplierDialog
				v-if="correcting"
				:space-id="space.id"
				:lot="trace.lot"
				@done="correcting = false"
			/>
		</template>
	</div>
</template>
