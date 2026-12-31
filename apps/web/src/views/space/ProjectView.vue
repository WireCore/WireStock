<script setup lang="ts">
	import { computed, inject, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { RouterLink, useRoute, useRouter } from 'vue-router';
	import {
		useInfiniteQuery,
		useMutation,
		useQuery,
		useQueryClient,
	} from '@tanstack/vue-query';
	import {
		ArrowLeft,
		Download,
		FileText,
		FolderCheck,
		FolderOpen,
		PackageMinus,
		Pencil,
		Trash2,
		Undo2,
	} from '@lucide/vue';
	import { formatQuantity } from '@wirestock/client';
	import {
		Alert,
		Badge,
		Button,
		confirm,
		toast,
	} from '@wirecore/wirelayer-vue';
	import {
		DataTable,
		type DataTableColumn,
	} from '@wirecore/wirelayer-vue/data-table';
	import BackDialog from '../../components/projects/BackDialog.vue';
	import ProjectDialog from '../../components/projects/ProjectDialog.vue';
	import TakeDialog from '../../components/projects/TakeDialog.vue';
	import type { StockRow } from '../../components/stock/types';
	import TabularNum from '../../components/TabularNum.vue';
	import { dueText, type AssignmentRow } from '../../lib/assignments';
	import { cards } from '../../lib/counts';
	import { errorText } from '../../lib/errorText';
	import { gql, type GqlError } from '../../lib/graphql';
	import { lotRoute } from '../../lib/lots';
	import { moneyText } from '../../lib/orders';
	import { priceText } from '../../lib/prices';
	import {
		deleteProjectMutation,
		projectBadge,
		projectDevicesQuery,
		projectMaterialQuery,
		projectQuery,
		setProjectClosedMutation,
		type MaterialRow,
	} from '../../lib/projects';
	import { canBook, localDayText } from '../../lib/stock';
	import { vTableRoles } from '../../lib/tableRoles';
	import { spaceKey } from './context';

	const { t, locale } = useI18n();
	const space = inject(spaceKey)!;
	const router = useRouter();
	const queryClient = useQueryClient();
	const id = String(useRoute().params.projectId);
	const of = { spaceId: space.id, id };
	/// Under the bookings, so one refreshes it.
	const key = ['movements', space.id, 'project', id];

	const { data, error } = useQuery({
		queryKey: key,
		queryFn: () => gql(projectQuery, of),
	});
	const project = computed(() => data.value?.project);
	const TAKE = 50;
	const {
		data: materialData,
		error: materialError,
		hasNextPage,
		isFetchingNextPage,
		fetchNextPage,
	} = useInfiniteQuery({
		queryKey: [...key, 'material'],
		queryFn: ({ pageParam }) =>
			gql(projectMaterialQuery, { ...of, take: TAKE, skip: pageParam }),
		initialPageParam: 0,
		getNextPageParam: (page, _, skip) =>
			page.projectMaterial.hasMore ? skip + TAKE : null,
	});
	const pages = computed(() => materialData.value?.pages ?? []);
	const material = computed(() =>
		pages.value.flatMap((p) => p.projectMaterial.material)
	);
	const elsewhere = computed(
		() => pages.value[0]?.projectMaterial.elsewhere ?? false
	);
	const { data: deviceData, error: deviceError } = useQuery({
		queryKey: [...key, 'devices'],
		queryFn: () => gql(projectDevicesQuery, { ...of, take: 200 }),
	});
	const devices = computed(() => deviceData.value?.projectDevices);

	const on = computed(() => space.modules.value.includes('projects'));
	const books = computed(() => canBook(space.role.value));
	const edits = computed(() => on.value && books.value);
	const facts = computed(() =>
		[
			{ label: t('projects.number'), text: project.value?.number },
			{ label: t('projects.customer'), text: project.value?.customer },
			{ label: t('stock.note'), text: project.value?.note },
		].filter((f) => f.text)
	);
	const files = [
		{ type: 'csv', icon: Download },
		{ type: 'pdf', icon: FileText },
	] as const;

	const editing = ref(false);
	const taking = ref(false);
	const returning = ref<MaterialRow['product']>();
	function take(row: StockRow) {
		taking.value = false;
		const { name, number } = project.value!;
		space.book('consume', row, undefined, { id, name, number });
	}

	const failure = ref('');
	const refresh = () =>
		queryClient.invalidateQueries({ queryKey: ['movements'] });
	const onError = async (e: GqlError) => {
		failure.value = errorText(e);
		await refresh();
	};
	const setClosed = useMutation({
		mutationFn: (closed: boolean) =>
			gql(setProjectClosedMutation, {
				...of,
				closed,
				revision: project.value!.revision,
			}),
		onSuccess: async (_, closed) => {
			toast({
				type: 'success',
				title: t(closed ? 'projects.closed' : 'projects.reopened', {
					name: project.value!.name,
				}),
			});
			await refresh();
		},
		onError,
	});
	async function toggle() {
		failure.value = '';
		const { status, name } = project.value!;
		if (status === 'closed') return setClosed.mutate(false);
		const sure = await confirm({
			title: t('projects.closeTitle', { name }),
			description: t('projects.closeText'),
			confirmLabel: t('projects.close'),
			cancelLabel: t('common.cancel'),
		});
		if (sure) setClosed.mutate(true);
	}
	const remove = useMutation({
		mutationFn: () =>
			gql(deleteProjectMutation, {
				...of,
				revision: project.value!.revision,
			}),
		onSuccess: async () => {
			await router.push({
				name: 'space-projects',
				params: { id: space.id },
			});
			await refresh();
		},
		onError,
	});
	async function confirmDelete() {
		failure.value = '';
		const sure = await confirm({
			title: t('catalog.deleteTitle', { name: project.value!.name }),
			description: t('projects.deleteText'),
			status: 'danger',
			confirmLabel: t('catalog.delete'),
			cancelLabel: t('common.cancel'),
		});
		if (sure) remove.mutate();
	}
	/// Nothing was booked on it, as far as this person sees.
	const deletable = computed(
		() =>
			on.value &&
			space.role.value === 'manager' &&
			project.value?.lastWithdrawalAt == null &&
			project.value?.status !== 'running' &&
			!elsewhere.value &&
			!devices.value?.assignments.length
	);

	/// Null for everyone who sees no prices, and while the module is off.
	const values = computed(() => project.value?.materialValue);
	const materialId = (m: MaterialRow) => m.product.id;
	const materialColumns = computed<DataTableColumn<MaterialRow>[]>(() => [
		{
			id: 'product',
			header: t('projects.material'),
			cellClass: 'max-sm:row-start-1 wrap-anywhere',
		},
		{
			id: 'quantity',
			header: t('stock.quantity'),
			align: 'end',
			cellClass:
				'max-sm:row-start-1 max-sm:col-start-2 max-sm:text-end sm:whitespace-nowrap',
		},
		...(values.value
			? [
					{
						id: 'price',
						header: t('valuation.averagePrice'),
						align: 'end' as const,
						cellClass:
							'max-sm:row-start-3 max-sm:text-start max-sm:text-muted sm:whitespace-nowrap',
					},
					{
						id: 'value',
						header: t('valuation.value'),
						align: 'end' as const,
						cellClass:
							'max-sm:row-start-3 max-sm:col-start-2 max-sm:text-end sm:whitespace-nowrap',
					},
				]
			: []),
		{
			id: 'last',
			header: t('projects.lastTaken'),
			cellClass:
				'max-sm:row-start-2 max-sm:self-center max-sm:text-muted wrap-anywhere',
		},
		...(books.value
			? [
					{
						id: 'back',
						header: t('projects.back'),
						align: 'end' as const,
						cellClass:
							'max-sm:row-start-2 max-sm:col-start-2 max-sm:justify-self-end',
					},
				]
			: []),
	]);
	const deviceId = (a: AssignmentRow) => a.id;
	const deviceColumns = computed<DataTableColumn<AssignmentRow>[]>(() => [
		{
			id: 'device',
			header: t('assignments.device'),
			cellClass: 'max-sm:row-start-1 max-sm:col-span-2 wrap-anywhere',
		},
		{
			id: 'person',
			header: t('assignments.with'),
			accessor: (a) => a.person.name,
			cellClass: 'max-sm:row-start-2 wrap-anywhere',
		},
		{
			id: 'issued',
			header: t('assignments.issuedAt'),
			accessor: (a) => localDayText(a.issuedAt, locale.value),
			cellClass: 'max-sm:row-start-2 max-sm:col-start-2 max-sm:text-end',
		},
		{
			id: 'due',
			header: t('assignments.dueOn'),
			accessor: dueText,
			cellClass: 'max-sm:row-start-3 max-sm:text-muted',
		},
	]);
</script>

<template>
	<div v-table-roles class="ws-touch flex min-w-0 flex-col gap-6">
		<div v-if="on">
			<Button as-child variant="text" size="sm"
				><RouterLink
					:to="{ name: 'space-projects', params: { id: space.id } }"
					data-testid="project-all"
					><ArrowLeft class="size-4" aria-hidden="true" />{{
						t('projects.all')
					}}</RouterLink
				></Button
			>
		</div>
		<Alert v-else status="info">{{ t('projects.moduleOff') }}</Alert>
		<Alert v-if="error" status="danger">{{ errorText(error) }}</Alert>
		<template v-if="project">
			<div class="flex flex-wrap items-start justify-between gap-4">
				<div
					class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1"
				>
					<h2
						class="text-lg font-semibold wrap-anywhere"
						data-testid="project-title"
					>
						{{ project.name }}
					</h2>
					<Badge
						:variant="projectBadge[project.status]"
						data-testid="project-status"
						>{{ t(`projects.statuses.${project.status}`) }}</Badge
					>
				</div>
				<div class="flex flex-wrap gap-2">
					<Button
						v-if="edits && project.status !== 'closed'"
						:leading-icon="PackageMinus"
						data-testid="project-take"
						@click="taking = true"
						>{{ t('projects.take') }}</Button
					>
					<Button
						v-if="edits"
						variant="outline"
						:leading-icon="
							project.status === 'closed'
								? FolderOpen
								: FolderCheck
						"
						:disabled="setClosed.isPending.value"
						data-testid="project-toggle"
						@click="toggle"
						>{{
							t(
								project.status === 'closed'
									? 'projects.reopen'
									: 'projects.close'
							)
						}}</Button
					>
					<Button
						v-if="edits"
						variant="outline"
						:leading-icon="Pencil"
						data-testid="project-edit"
						@click="editing = true"
						>{{ t('projects.edit') }}</Button
					>
					<!-- Downloads by the browser itself, so no error to show. -->
					<Button
						v-for="f in files"
						:key="f.type"
						as-child
						variant="outline"
						><a
							:href="`/api/v1/spaces/${space.id}/projects/${id}/material.${f.type}?locale=${locale}`"
							download
							:data-testid="`project-${f.type}`"
							><component
								:is="f.icon"
								class="size-4"
								aria-hidden="true"
							/>{{ t(`projects.${f.type}`) }}</a
						></Button
					>
					<Button
						v-if="deletable"
						variant="text"
						color="danger"
						:leading-icon="Trash2"
						:disabled="remove.isPending.value"
						data-testid="project-delete"
						@click="confirmDelete"
						>{{ t('catalog.delete') }}</Button
					>
				</div>
			</div>
			<Alert
				v-if="failure"
				status="danger"
				data-testid="project-failure"
				>{{ failure }}</Alert
			>
			<dl
				v-if="facts.length"
				class="grid grid-cols-1 gap-x-6 gap-y-4 border-y border-line py-4 sm:flex sm:flex-wrap sm:gap-x-10"
				data-testid="project-facts"
			>
				<div
					v-for="f in facts"
					:key="f.label"
					class="flex min-w-0 flex-col"
				>
					<dt class="text-sm text-muted">{{ f.label }}</dt>
					<dd class="font-semibold wrap-anywhere whitespace-pre-line">
						{{ f.text }}
					</dd>
				</div>
			</dl>
			<dl v-if="values" data-testid="project-value">
				<dt class="text-sm text-muted">
					{{ t('valuation.materialValue') }}
				</dt>
				<dd class="text-2xl font-semibold">
					<TabularNum
						:text="
							values.value == null ? '–' : moneyText(values.value)
						"
					/>
				</dd>
				<dd v-if="values.incomplete" class="text-sm text-muted">
					{{
						t(
							values.value == null
								? 'valuation.withoutText'
								: 'valuation.incompleteText'
						)
					}}
				</dd>
			</dl>
			<section
				class="flex min-w-0 flex-col gap-3"
				data-testid="project-material"
			>
				<h3 class="text-base font-semibold">
					{{ t('projects.material') }}
				</h3>
				<Alert v-if="materialError" status="danger">{{
					errorText(materialError)
				}}</Alert>
				<Alert
					v-if="elsewhere"
					status="info"
					data-testid="project-elsewhere"
					>{{ t('projects.elsewhere') }}</Alert
				>
				<DataTable
					v-if="material.length"
					:data="material"
					:columns="materialColumns"
					:caption="t('projects.material')"
					:get-row-id="materialId"
					:classes="cards"
				>
					<template #cell-product="{ row }"
						><span class="font-semibold">{{
							row.product.name
						}}</span>
						<span v-if="row.gone" class="text-[13px] text-muted">{{
							t('projects.gone')
						}}</span></template
					>
					<template #cell-quantity="{ row }"
						><TabularNum
							:text="
								formatQuantity(
									Number(row.quantity),
									row.product.baseUnit,
									locale
								)
							"
					/></template>
					<template #cell-price="{ row }"
						><TabularNum
							:text="
								row.averagePrice == null
									? '–'
									: priceText(
											row.averagePrice,
											row.product.baseUnit
										)
							"
					/></template>
					<template #cell-value="{ row }"
						><TabularNum
							:text="
								row.value == null ? '–' : moneyText(row.value)
							"
						/><span
							v-if="row.valueIncomplete"
							class="block text-[13px] text-muted"
							>{{
								t(
									row.value == null
										? 'valuation.without'
										: 'valuation.incomplete'
								)
							}}</span
						></template
					>
					<template #cell-last="{ row }"
						><TabularNum
							:text="
								t('projects.takenBy', {
									date: localDayText(
										row.lastWithdrawal.at,
										locale
									),
									name: row.lastWithdrawal.user.name,
								})
							"
					/></template>
					<template #cell-back="{ row }"
						><Button
							v-if="!row.gone"
							variant="outline"
							size="sm"
							:leading-icon="Undo2"
							:aria-label="
								t('projects.backOf', { name: row.product.name })
							"
							data-testid="project-back"
							@click="returning = row.product"
							>{{ t('projects.back') }}</Button
						></template
					>
				</DataTable>
				<Button
					v-if="hasNextPage"
					variant="outline"
					class="self-center"
					:loading="isFetchingNextPage"
					data-testid="material-more"
					@click="fetchNextPage()"
					>{{ t('projects.more') }}</Button
				>
				<p v-if="material.length" class="text-sm text-muted">
					{{ t('projects.hint') }}
				</p>
				<p
					v-else-if="materialData"
					class="text-muted"
					data-testid="material-none"
				>
					{{ t('projects.materialNone') }}
				</p>
			</section>
			<Alert v-if="deviceError" status="danger">{{
				errorText(deviceError)
			}}</Alert>
			<section
				v-if="devices?.assignments.length || devices?.elsewhere"
				class="flex min-w-0 flex-col gap-3"
				data-testid="project-devices"
			>
				<h3 class="text-base font-semibold">
					{{ t('projects.devices') }}
				</h3>
				<Alert v-if="devices.elsewhere" status="info">{{
					t('projects.devicesElsewhere')
				}}</Alert>
				<DataTable
					v-if="devices.assignments.length"
					:data="devices.assignments"
					:columns="deviceColumns"
					:caption="t('projects.devices')"
					:get-row-id="deviceId"
					:classes="cards"
				>
					<template #cell-device="{ row }"
						>{{ row.product.name
						}}<RouterLink
							:to="lotRoute(space.id, row.lot)"
							class="block w-fit text-[13px] text-muted underline max-sm:flex max-sm:min-h-11 max-sm:items-center"
							>{{ row.lot.code }}</RouterLink
						></template
					>
				</DataTable>
				<p v-if="devices.hasMore" class="text-sm text-muted">
					{{ t('assignments.showFirst', { n: 200 }) }}
				</p>
			</section>
			<TakeDialog
				v-if="taking"
				:space-id="space.id"
				:space-name="space.name.value"
				:locations="space.locations.value"
				@pick="take"
				@cancel="taking = false"
			/>
			<BackDialog
				v-if="returning"
				:space-id="space.id"
				:project="project"
				:product="returning"
				@done="returning = undefined"
				@cancel="returning = undefined"
			/>
			<ProjectDialog
				v-if="editing"
				:space-id="space.id"
				:project="project"
				@done="editing = false"
				@cancel="editing = false"
			/>
		</template>
	</div>
</template>
