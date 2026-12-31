<script setup lang="ts">
	import { computed, provide, ref, watch } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { RouterLink, RouterView, useRoute, useRouter } from 'vue-router';
	import { useQuery, useQueryClient } from '@tanstack/vue-query';
	import {
		ClipboardCheck,
		Download,
		FolderPlus,
		HandHelping,
		PackagePlus,
		QrCode,
		ScanBarcode,
		ShoppingCart,
		Upload,
	} from '@lucide/vue';
	import {
		Alert,
		Badge,
		Button,
		Menu,
		PageHeader,
		toast,
	} from '@wirecore/wirelayer-vue';
	import { tabs as tabsRecipe } from '@wirecore/wirelayer-recipes';
	import { newMovementId } from '@wirestock/client';
	import IssueDialog from '../../components/assignments/IssueDialog.vue';
	import ReturnDialog from '../../components/assignments/ReturnDialog.vue';
	import NewCountDialog from '../../components/counts/NewCountDialog.vue';
	import ProjectDialog from '../../components/projects/ProjectDialog.vue';
	import BookingDialog from '../../components/stock/BookingDialog.vue';
	import DeviceBookingDialog from '../../components/stock/DeviceBookingDialog.vue';
	import OpenDialog from '../../components/stock/OpenDialog.vue';
	import ReceiveDialog from '../../components/stock/ReceiveDialog.vue';
	import type {
		BookingKind,
		StockRow,
		TakeFrom,
	} from '../../components/stock/types';
	import {
		assignmentCountsQuery,
		type AssignmentRow,
	} from '../../lib/assignments';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import {
		projectRoute,
		type ProjectName,
		type ProjectRow,
	} from '../../lib/projects';
	import { addShoppingItemMutation } from '../../lib/shopping';
	import { effectiveRole, spaceQuery } from '../../lib/spaces';
	import { canBook, locationsQuery } from '../../lib/stock';
	import { useSessionStore } from '../../stores/session';
	import { spaceKey, type IssueTarget, type ReturnOptions } from './context';

	const { t } = useI18n();
	const route = useRoute();
	const router = useRouter();
	const session = useSessionStore();
	const id = String(route.params.id);
	const queryClient = useQueryClient();
	// WireLayer Tabs triggers are buttons; the space tabs are links in its look.
	const tabsUi = tabsRecipe();

	const { data, error } = useQuery({
		queryKey: ['space', id],
		queryFn: () => gql(spaceQuery, { id }),
	});
	const { data: locationData } = useQuery({
		queryKey: ['locations', id],
		queryFn: () => gql(locationsQuery, { spaceId: id }),
	});
	const { data: assignmentData } = useQuery({
		// Under the stock, so a booking refreshes it.
		queryKey: ['stock', id, 'assignments', 'counts'],
		queryFn: () => gql(assignmentCountsQuery, { spaceId: id }),
	});
	const out = computed(() => assignmentData.value?.assignments);
	const space = computed(() => data.value?.space);
	const role = computed(() => space.value?.myRole ?? 'viewer');
	const locations = computed(() => locationData.value?.locations ?? []);
	const shopping = computed(
		() => space.value?.modules.includes('shopping') ?? false
	);
	const writable = computed(
		() => canBook(role.value) && !space.value?.readOnlyReason
	);
	// The tabs show no booking or edit controls in a read-only space.
	const tabRole = computed(() =>
		space.value ? effectiveRole(space.value) : 'viewer'
	);

	const issuing = computed(
		() => space.value?.modules.includes('assignments') ?? false
	);
	/// Also with the module off, as long as somebody has a device.
	const assignments = computed(() => issuing.value || !!out.value?.open);
	const orders = computed(
		() => space.value?.modules.includes('orders') ?? false
	);
	const projects = computed(
		() => space.value?.modules.includes('projects') ?? false
	);
	const onProjects = computed(
		() => projects.value || !!space.value?.hasProjects
	);
	const valuation = computed(
		() => space.value?.modules.includes('valuation') ?? false
	);
	const tabs = computed(() => [
		{ name: 'space', label: t('stock.tab') },
		...(shopping.value
			? [{ name: 'space-shopping', label: t('shopping.tab') }]
			: []),
		...(orders.value || space.value?.hasOrders
			? [{ name: 'space-orders', label: t('orders.tab') }]
			: []),
		...(projects.value
			? [{ name: 'space-projects', label: t('projects.tab') }]
			: []),
		...(space.value?.modules.includes('batches')
			? [{ name: 'space-batches', label: t('lots.tab') }]
			: []),
		...(assignments.value
			? [
					{
						name: 'space-assignments',
						label: t('assignments.tab'),
						overdue: out.value?.overdue,
					},
				]
			: []),
		...(space.value?.modules.includes('inventory')
			? [{ name: 'space-counts', label: t('counts.tab') }]
			: []),
		{ name: 'space-history', label: t('history.tab') },
		{ name: 'catalog', label: t('catalog.title') },
		...(role.value === 'manager' && valuation.value
			? [{ name: 'space-value', label: t('valuation.tab') }]
			: []),
		...(role.value === 'manager'
			? [
					{ name: 'space-members', label: t('spaces.members') },
					{ name: 'space-settings', label: t('spaces.settings') },
				]
			: []),
	]);
	// Pages with a task of their own: without the actions of the space.
	const ownPage = computed(() =>
		[
			'space-import',
			'space-labels',
			'space-counts',
			'space-count',
			'space-batch',
			'space-assignments',
			'space-device',
			'space-suppliers',
			'space-orders',
			'space-order-new',
			'space-order',
			'space-receive',
			'space-projects',
			'space-project',
			'space-value',
		].includes(String(route.name))
	);
	const changes = computed(
		() =>
			route.name === 'space-history' &&
			route.query.view === 'changes' &&
			role.value === 'manager'
	);
	const currentTab = computed(() => {
		const name = String(route.name);
		if (name === 'space-count') return 'space-counts';
		if (name === 'space-batch') return 'space-batches';
		if (
			[
				'space-suppliers',
				'space-order-new',
				'space-order',
				'space-receive',
			].includes(name)
		)
			return 'space-orders';
		if (name === 'space-project') return 'space-projects';
		if (name === 'space-device') return 'catalog';
		return ['space-import', 'space-labels', 'space-location'].includes(name)
			? 'space'
			: name;
	});
	const newCount = ref(false);
	const newProject = ref(false);
	function projectCreated({ id: projectId }: ProjectRow) {
		newProject.value = false;
		void router.push(projectRoute(id, projectId));
	}
	// The strip scrolls inside itself on phones; the current tab stays in view.
	const strip = ref<HTMLElement>();
	watch(
		[strip, currentTab, tabs],
		() => {
			const nav = strip.value;
			const tab = nav?.querySelector<HTMLElement>('[aria-current]');
			if (nav && tab)
				nav.scrollLeft =
					tab.offsetLeft - (nav.clientWidth - tab.offsetWidth) / 2;
		},
		{ flush: 'post' }
	);
	const exports = computed(() =>
		(
			[
				'stock',
				'movements',
				'products',
				...(assignments.value ? (['assignments'] as const) : []),
				...(orders.value || space.value?.hasSuppliers
					? (['suppliers'] as const)
					: []),
				...(orders.value || space.value?.hasOrders
					? (['orders'] as const)
					: []),
				...(onProjects.value ? (['projects'] as const) : []),
			] as const
		).map((kind) => ({
			value: kind,
			label: t(`export.${kind}`),
			href: `/api/v1/spaces/${id}/export/${kind}.csv`,
		}))
	);

	const booking = ref<
		| { type: 'receive'; mode: 'search' | 'code' }
		| {
				type: Exclude<BookingKind, 'receive'>;
				item: StockRow;
				take?: TakeFrom;
				project?: ProjectName;
		  }
		| null
	>(null);
	function book(
		type: BookingKind,
		item?: StockRow,
		take?: TakeFrom,
		project?: ProjectName
	) {
		booking.value =
			type === 'receive' || !item
				? { type: 'receive', mode: 'search' }
				: { type, item, take, project };
	}
	function receive(mode: 'search' | 'code') {
		booking.value = { type: 'receive', mode };
	}
	function openDevice(lotId: string) {
		booking.value = null;
		void router.push({ name: 'space-device', params: { id, lotId } });
	}
	const issue = ref<{ device?: IssueTarget }>();
	const returning = ref<{
		assignment: AssignmentRow;
		options: ReturnOptions;
	}>();
	function returned(locationId: string) {
		const { done } = returning.value!.options;
		returning.value = undefined;
		done?.(locationId);
	}
	provide(spaceKey, {
		id,
		name: computed(() => space.value?.name ?? ''),
		role: tabRole,
		manager: computed(() => role.value === 'manager'),
		modules: computed(() => space.value?.modules ?? []),
		prices: computed(() => space.value?.canSeePrices ?? false),
		locations,
		projects: onProjects,
		book,
		issue: (device) => (issue.value = { device }),
		giveBack: (assignment, options = {}) =>
			(returning.value = { assignment, options }),
		printLabels: (kind, ids) =>
			void router.push({
				name: 'space-labels',
				params: { id },
				state: { labels: { kind, ids: [...ids] } },
			}),
	});

	// After "empty" succeeded: a toast whose action puts the product on the
	// shopping list of this space. It may be clicked after leaving the space,
	// so it only adds (once) and confirms; no navigation.
	function done() {
		const b = booking.value;
		booking.value = null;
		if (b?.type !== 'empty' || !b.item) return;
		const product = b.item.product;
		let added = false;
		const toastId = toast({
			type: 'success',
			title: t('stock.emptied', { name: product.name }),
			...(shopping.value && {
				action: {
					label: t('shopping.addEmptied'),
					onClick: () => {
						toast.dismiss(toastId);
						if (added) return;
						added = true;
						void addToShopping(product.id);
					},
				},
			}),
		});
	}
	async function addToShopping(productId: string) {
		try {
			await gql(addShoppingItemMutation, {
				input: { id: newMovementId(), spaceId: id, productId },
			});
			await queryClient.invalidateQueries({ queryKey: ['shopping', id] });
			toast({ type: 'success', title: t('shopping.added') });
		} catch (e) {
			toast({ type: 'error', title: errorText(e) });
		}
	}
</script>

<template>
	<!-- A reload that fails must not take the page below, with what is typed. -->
	<Alert v-if="data ? !space : error" status="danger">{{
		t('errors.NOT_FOUND')
	}}</Alert>
	<div v-else-if="space" class="flex flex-col gap-4">
		<PageHeader
			:title="space.name"
			:status="t(`spaces.${space.mode}`)"
			status-variant="outline"
			:classes="{
				heading: 'flex-row flex-nowrap items-center gap-x-3',
				titleRow: 'min-w-0 flex-nowrap',
				title: 'truncate',
				meta: 'shrink-0',
				actions: 'ws-touch',
			}"
		>
			<!-- PageHeader has one status badge; the second (meta) stays on the
				title line, and a long title is cut instead. -->
			<template v-if="space.readOnlyReason || role === 'viewer'" #meta>
				<Badge v-if="space.readOnlyReason" variant="warn">{{
					t('spaces.readOnly')
				}}</Badge>
				<Badge v-else variant="outline">{{ t('roles.viewer') }}</Badge>
			</template>
			<template
				v-if="
					!ownPage ||
					(route.name === 'space-counts' &&
						tabRole === 'manager' &&
						space.modules.includes('inventory')) ||
					(route.name === 'space-assignments' &&
						writable &&
						issuing) ||
					(route.name === 'space-orders' && writable && orders) ||
					(route.name === 'space-projects' && writable && projects)
				"
				#actions
			>
				<!-- AuditList puts its export here. -->
				<div v-if="changes" id="space-actions" />
				<Button
					v-else-if="route.name === 'space-assignments'"
					:leading-icon="HandHelping"
					data-testid="issue-device"
					@click="issue = {}"
					>{{ t('assignments.issueTitle') }}</Button
				>
				<Button
					v-else-if="route.name === 'space-projects'"
					:leading-icon="FolderPlus"
					data-testid="project-new"
					@click="newProject = true"
					>{{ t('projects.new') }}</Button
				>
				<Button v-else-if="route.name === 'space-orders'" as-child
					><RouterLink
						:to="{ name: 'space-order-new', params: { id } }"
						data-testid="order-new"
						><ShoppingCart class="size-4" aria-hidden="true" />{{
							t('orders.new')
						}}</RouterLink
					></Button
				>
				<Button
					v-else-if="ownPage"
					:leading-icon="ClipboardCheck"
					data-testid="new-count"
					@click="newCount = true"
					>{{ t('counts.new') }}</Button
				>
				<template v-else>
					<Button as-child variant="outline"
						><RouterLink
							:to="{ name: 'space-labels', params: { id } }"
							data-testid="labels"
							><QrCode class="size-4" aria-hidden="true" /><span
								class="max-sm:sr-only"
								>{{ t('labels.tab') }}</span
							></RouterLink
						></Button
					>
					<Button v-if="writable" as-child variant="outline"
						><RouterLink
							:to="{ name: 'space-import', params: { id } }"
							data-testid="import"
							><Upload class="size-4" aria-hidden="true" />{{
								t('spaces.import')
							}}</RouterLink
						></Button
					>
					<Menu :items="exports" placement="bottom-end">
						<Button
							variant="outline"
							:leading-icon="Download"
							data-testid="export"
							>{{ t('spaces.export') }}</Button
						>
					</Menu>
					<template v-if="writable">
						<Button
							:leading-icon="PackagePlus"
							data-testid="book-receive"
							@click="receive('search')"
							>{{ t('stock.title.receive') }}</Button
						>
						<Button
							:leading-icon="ScanBarcode"
							:classes="{
								base: 'bg-accent text-on-accent hover:bg-accent hover:opacity-90',
							}"
							data-testid="book-scan"
							@click="receive('code')"
							>{{ t('spaces.scan') }}</Button
						>
					</template>
				</template>
			</template>
			<template #tabs>
				<div :class="tabsUi.scroller()">
					<nav
						ref="strip"
						:aria-label="t('spaces.tabsOf', { name: space.name })"
						:class="tabsUi.list({ class: tabsUi.scrollList() })"
					>
						<RouterLink
							v-for="tab in tabs"
							:key="tab.name"
							:to="{ name: tab.name, params: { id } }"
							:class="
								tabsUi.trigger({
									class: 'mb-0 focus-visible:-outline-offset-2',
								})
							"
							:data-selected="
								currentTab === tab.name || undefined
							"
							:aria-current="
								currentTab === tab.name ? 'page' : undefined
							"
							:data-testid="
								tab.name === 'space-shopping'
									? 'tab-shopping'
									: undefined
							"
							>{{ tab.label
							}}<template v-if="'overdue' in tab && tab.overdue"
								>{{ ' '
								}}<Badge
									variant="danger"
									data-testid="tab-overdue"
									><span aria-hidden="true">{{
										tab.overdue
									}}</span
									><span class="sr-only">{{
										t(
											'assignments.overdueCount',
											tab.overdue
										)
									}}</span></Badge
								></template
							></RouterLink
						>
					</nav>
				</div>
			</template>
		</PageHeader>
		<Alert
			v-if="space.readOnlyReason"
			status="warn"
			:title="t('wirecloud.readOnlyTitle')"
		>
			{{
				t(
					space.readOnlyReason === 'SUSPENDED'
						? 'wirecloud.readOnlySuspended'
						: 'wirecloud.readOnlyPrivate'
				)
			}}
			<template v-if="session.instance?.wirecloudUrl" #actions>
				<Button as-child variant="outline" size="sm"
					><a :href="session.instance.wirecloudUrl">{{
						t('wirecloud.manage')
					}}</a></Button
				>
			</template>
		</Alert>
		<ReceiveDialog
			v-if="booking?.type === 'receive'"
			:key="`receive:${booking.mode}`"
			:space-id="id"
			:initial-mode="booking.mode"
			:location-id="
				typeof route.params.locationId === 'string'
					? route.params.locationId
					: null
			"
			:units="space.modules.includes('units')"
			:min-stock="space.modules.includes('minStock')"
			:batches="space.modules.includes('batches')"
			:serials="space.modules.includes('serials')"
			:orders="orders"
			:prices="space.canSeePrices && valuation"
			:locations="locations"
			@done="done"
			@cancel="booking = null"
			@device="openDevice"
		/>
		<OpenDialog
			v-else-if="booking?.type === 'open'"
			:key="`open:${booking.item.id}`"
			:space-id="id"
			:item="booking.item"
			:timezone="space.timezone"
			:units="space.modules.includes('units')"
			:can-save-days="tabRole === 'manager'"
			@done="done"
			@cancel="booking = null"
		/>
		<DeviceBookingDialog
			v-else-if="
				booking &&
				(booking.type === 'consume' || booking.type === 'move') &&
				(booking.item.product.tracking === 'serial' ||
					booking.item.lot?.kind === 'serial')
			"
			:key="`devices:${booking.type}:${booking.item.id}`"
			:space-id="id"
			:type="booking.type"
			:item="booking.item"
			:projects="projects"
			:project="booking.project"
			:locations="locations"
			@done="done"
			@cancel="booking = null"
		/>
		<BookingDialog
			v-else-if="booking"
			:key="`${booking.type}:${booking.item.id}`"
			:space-id="id"
			:type="booking.type"
			:item="booking.item"
			:take="booking.take"
			:shopping="shopping"
			:units="space.modules.includes('units')"
			:projects="projects"
			:project="booking.project"
			:locations="locations"
			@done="done"
			@cancel="booking = null"
		/>
		<IssueDialog
			v-if="issue"
			:space-id="id"
			:locations="locations"
			:device="issue.device"
			:projects="projects"
			@done="issue = undefined"
			@cancel="issue = undefined"
		/>
		<!-- After the others: it opens on top of the one it was in the way of. -->
		<ReturnDialog
			v-if="returning"
			:key="returning.assignment.id"
			:assignment="returning.assignment"
			:locations="locations"
			:location-id="returning.options.locationId"
			:occurred-at="returning.options.occurredAt"
			@done="returned"
			@cancel="returning = undefined"
		/>
		<NewCountDialog
			v-if="newCount"
			:space-id="id"
			:locations="locations"
			@done="newCount = false"
			@cancel="newCount = false"
		/>
		<ProjectDialog
			v-if="newProject"
			:space-id="id"
			@done="projectCreated"
			@cancel="newProject = false"
		/>
		<!-- A new tab page per path: tabs read their route params once. -->
		<RouterView v-slot="{ Component, route: r }">
			<component :is="Component" :key="r.path" />
		</RouterView>
	</div>
</template>
