<script setup lang="ts">
	import { computed, inject, ref, watch } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { RouterLink, useRoute, useRouter } from 'vue-router';
	import { keepPreviousData, useQuery } from '@tanstack/vue-query';
	import { HandHelping, Search } from '@lucide/vue';
	import {
		Alert,
		Avatar,
		Button,
		EmptyState,
		Input,
		SegmentedControl,
		SegmentedControlItem,
	} from '@wirecore/wirelayer-vue';
	import {
		DataTable,
		type DataTableColumn,
	} from '@wirecore/wirelayer-vue/data-table';
	import {
		assignmentPersonsQuery,
		assignmentsQuery,
		dueText,
		type AssignmentRow,
	} from '../../lib/assignments';
	import { cards } from '../../lib/counts';
	import { useDebounced } from '../../lib/debounced';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import { lotRoute } from '../../lib/lots';
	import { canBook, localDayText } from '../../lib/stock';
	import { vTableRoles } from '../../lib/tableRoles';
	import { spaceKey } from './context';

	/// Who has what: the devices that are out, or the persons who have them.
	const { t, locale } = useI18n();
	const route = useRoute();
	const router = useRouter();
	const space = inject(spaceKey)!;
	const view = computed({
		get: () => (route.query.view === 'persons' ? 'persons' : 'devices'),
		set: (value) =>
			void router.replace({
				query: value === 'persons' ? { view: value } : {},
			}),
	});
	const search = ref('');
	const term = useDebounced(search);

	const PAGE = 50;
	const MOST = 1000;
	const take = ref(PAGE);
	watch([view, term], () => (take.value = PAGE));
	// Under the stock, so a booking refreshes them.
	const key = (of: string) =>
		computed(() => [
			'stock',
			space.id,
			'assignments',
			of,
			term.value,
			take.value,
		]);
	const variables = () => ({
		spaceId: space.id,
		search: term.value || null,
		take: take.value,
	});
	const devices = useQuery({
		queryKey: key('devices'),
		queryFn: () => gql(assignmentsQuery, variables()),
		enabled: () => view.value === 'devices',
		placeholderData: keepPreviousData,
	});
	const persons = useQuery({
		queryKey: key('persons'),
		queryFn: () => gql(assignmentPersonsQuery, variables()),
		enabled: () => view.value === 'persons',
		placeholderData: keepPreviousData,
	});
	const rows = computed(() => devices.data.value?.assignments.assignments);
	const people = computed(
		() => persons.data.value?.assignmentPersons.persons
	);
	const list = computed(() =>
		view.value === 'devices' ? rows.value : people.value
	);
	const hasMore = computed(() =>
		view.value === 'devices'
			? devices.data.value?.assignments.hasMore
			: persons.data.value?.assignmentPersons.hasMore
	);
	const error = computed(() =>
		view.value === 'devices' ? devices.error.value : persons.error.value
	);

	const booking = computed(() => canBook(space.role.value));
	const issuing = computed(
		() => booking.value && space.modules.value.includes('assignments')
	);
	const columns = computed<DataTableColumn<AssignmentRow>[]>(() => [
		{
			id: 'device',
			header: t('assignments.device'),
			cellClass: 'max-sm:row-start-1 max-sm:col-span-2 wrap-anywhere',
		},
		{
			id: 'person',
			header: t('assignments.with'),
			cellClass: 'max-sm:row-start-2 max-sm:col-span-2 wrap-anywhere',
		},
		{
			id: 'issued',
			header: t('assignments.issuedAt'),
			cellClass: 'max-sm:row-start-3 max-sm:text-muted',
		},
		{
			id: 'due',
			header: t('assignments.return'),
			cellClass: 'max-sm:row-start-4',
		},
		...(booking.value
			? [
					{
						id: 'actions',
						header: t('devices.actions'),
						align: 'end' as const,
						cellClass:
							'max-sm:row-start-3 max-sm:row-span-2 max-sm:self-end',
					},
				]
			: []),
	]);
	const rowId = (a: AssignmentRow) => a.id;
</script>

<template>
	<section
		v-table-roles
		:aria-label="t('assignments.tab')"
		class="ws-touch flex min-w-0 flex-col gap-4"
	>
		<div class="flex flex-wrap items-center gap-3">
			<SegmentedControl
				v-model="view"
				required
				:label="t('assignments.view')"
			>
				<SegmentedControlItem
					value="devices"
					:label="t('assignments.devices')"
					class="max-sm:min-h-11"
					data-testid="view-devices"
				/>
				<SegmentedControlItem
					value="persons"
					:label="t('assignments.persons')"
					class="max-sm:min-h-11"
					data-testid="view-persons"
				/>
			</SegmentedControl>
			<Input
				v-model="search"
				type="search"
				class="min-w-40 flex-[1_1_15rem]"
				:leading-icon="Search"
				:placeholder="t('assignments.search')"
				:aria-label="t('assignments.search')"
				data-testid="assignment-search"
			/>
		</div>
		<Alert v-if="error" status="danger">{{ errorText(error) }}</Alert>
		<p v-else-if="list && !list.length && term" class="text-muted">
			{{ t('stock.noMatch') }}
		</p>
		<EmptyState
			v-else-if="list && !list.length"
			variant="dashed"
			:icon="HandHelping"
			:heading-level="2"
			:title="t('assignments.empty')"
			:description="
				t(issuing ? 'assignments.emptyText' : 'assignments.emptyRead')
			"
		/>
		<DataTable
			v-if="view === 'devices' && rows?.length"
			:data="[...rows]"
			:columns="columns"
			:caption="t('assignments.tab')"
			:get-row-id="rowId"
			:classes="cards"
		>
			<template #cell-device="{ row }">
				<RouterLink
					:to="lotRoute(space.id, row.lot)"
					class="flex w-fit flex-col max-sm:min-h-11 max-sm:justify-center"
					data-testid="assignment-device"
				>
					<span class="font-semibold underline">{{
						row.product.name
					}}</span>
					<span class="text-[13px] text-muted">{{
						row.lot.code
					}}</span>
				</RouterLink>
			</template>
			<template #cell-person="{ row }">
				<div class="flex items-center gap-2">
					<Avatar
						:name="row.person.name"
						size="sm"
						aria-hidden="true"
					/>
					{{ row.person.name }}
				</div>
			</template>
			<template #cell-issued="{ row }">
				<span class="me-1 sm:hidden"
					>{{ t('assignments.issuedAt') }} </span>{{
					localDayText(row.issuedAt, locale)
				}}
			</template>
			<template #cell-due="{ row }">
				<span class="me-1 text-muted sm:hidden"
					>{{ t('assignments.return') }}
				</span>
				<span
					:class="{
						'font-semibold text-danger': row.overdueDays,
						'text-muted': !row.dueOn,
					}"
					data-testid="assignment-due"
					>{{ dueText(row) }}</span
				>
			</template>
			<template #cell-actions="{ row }">
				<Button
					size="sm"
					variant="outline"
					:aria-label="
						t('assignments.returnOf', {
							code: `${row.product.name}, ${row.lot.code}`,
						})
					"
					data-testid="assignment-return"
					@click="space.giveBack(row)"
					>{{ t('assignments.return') }}</Button
				>
			</template>
		</DataTable>
		<ul
			v-if="view === 'persons' && people?.length"
			class="grid gap-3 lg:grid-cols-2"
			data-testid="assignment-persons"
		>
			<li
				v-for="p in people"
				:key="p.key"
				class="flex min-w-0 flex-col gap-3 rounded-xl border border-line p-4"
				data-testid="assignment-person"
			>
				<div class="flex items-center gap-3">
					<Avatar :name="p.person.name" aria-hidden="true" />
					<div class="flex min-w-0 flex-col">
						<h2 class="font-semibold wrap-anywhere">
							{{ p.person.name }}
						</h2>
						<span class="text-[13px] text-muted">{{
							[
								t(
									'assignments.deviceCount',
									p.assignments.length
								),
								...(p.person.userId
									? []
									: [t('assignments.noAccount')]),
							].join(', ')
						}}</span>
					</div>
				</div>
				<ul class="ws-list">
					<li
						v-for="a in p.assignments"
						:key="a.id"
						class="flex items-center justify-between gap-3 py-2"
					>
						<RouterLink
							:to="lotRoute(space.id, a.lot)"
							class="flex min-w-0 flex-col wrap-anywhere max-sm:min-h-11 max-sm:justify-center"
						>
							<span class="underline">{{ a.product.name }}</span>
							<span class="text-[13px] text-muted">{{
								a.lot.code
							}}</span>
						</RouterLink>
						<span
							class="shrink-0 text-end text-[13px]"
							:class="
								a.overdueDays
									? 'font-semibold text-danger'
									: 'text-muted'
							"
							>{{ dueText(a) }}</span
						>
					</li>
				</ul>
			</li>
		</ul>
		<Button
			v-if="hasMore && take < MOST"
			variant="outline"
			size="sm"
			class="self-start"
			data-testid="assignments-more"
			@click="take = take === PAGE ? 200 : MOST"
			>{{ t('devices.showMore') }}</Button
		>
		<p v-else-if="hasMore" class="text-sm text-muted">
			{{ t('assignments.showFirst', { n: MOST }) }}
		</p>
	</section>
</template>
