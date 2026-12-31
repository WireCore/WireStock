<script setup lang="ts">
	import {
		type Component,
		computed,
		inject,
		ref,
		shallowRef,
		watch,
	} from 'vue';
	import { useI18n } from 'vue-i18n';
	import { RouterLink, useRoute, useRouter } from 'vue-router';
	import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
	import {
		ArrowLeft,
		CircleX,
		FilePlus,
		FileText,
		PackageCheck,
		PackagePlus,
		PackageX,
		ShoppingCart,
		Trash2,
	} from '@lucide/vue';
	import { formatQuantity } from '@wirestock/client';
	import {
		Alert,
		Badge,
		Button,
		confirm,
		Timeline,
		toast,
	} from '@wirecore/wirelayer-vue';
	import {
		DataTable,
		type DataTableColumn,
	} from '@wirecore/wirelayer-vue/data-table';
	import OrderEditor from '../../components/orders/OrderEditor.vue';
	import TabularNum from '../../components/TabularNum.vue';
	import { cards } from '../../lib/counts';
	import { errorText } from '../../lib/errorText';
	import { gql, type GqlError } from '../../lib/graphql';
	import { useLeaveGuard } from '../../lib/leaveGuard';
	import { byLot, dayText } from '../../lib/lots';
	import {
		cancelOrderMutation,
		closeOrderLinesMutation,
		deleteOrderMutation,
		moneyText,
		orderBadge,
		orderedText,
		orderKeys,
		orderQuery,
		pdfLink,
		typedAmount,
		type DraftLine,
		type Order,
		type OrderLine,
		type Receipt,
	} from '../../lib/orders';
	import { priceText } from '../../lib/prices';
	import { canBook, dateTimeText, locationLabel } from '../../lib/stock';
	import { vTableRoles } from '../../lib/tableRoles';
	import { spaceKey } from './context';

	const { t, locale } = useI18n();
	const space = inject(spaceKey)!;
	const router = useRouter();
	const queryClient = useQueryClient();
	const orderId = String(useRoute().params.orderId);
	const { data, error } = useQuery({
		// Under the orders, so whatever changes one reloads it.
		queryKey: ['orders', space.id, 'one', orderId],
		queryFn: () => gql(orderQuery, { spaceId: space.id, id: orderId }),
	});
	const order = computed(() => data.value?.order);
	const writable = computed(() => canBook(space.role.value));
	const draft = computed(() => order.value?.status === 'draft');
	const editable = computed(
		() =>
			draft.value &&
			writable.value &&
			space.modules.value.includes('orders')
	);

	/// A line of a draft as it is typed.
	function lineOf(l: OrderLine): DraftLine {
		// The person may not see the product: then only the unit it has is known.
		const units =
			l.product?.units ??
			(l.unitId
				? [
						{
							id: l.unitId,
							name: l.unitName!,
							factor: String(
								Number(l.quantity) / Number(l.unitQuantity)
							),
						},
					]
				: []);
		const unit = units.find((u) => u.id === l.unitId);
		return {
			productId: l.productId,
			name: l.name,
			baseUnit: l.baseUnit,
			units,
			gone: l.gone,
			on: !l.gone,
			text: typedAmount(Number(unit ? l.unitQuantity : l.quantity)),
			unitId: unit?.id ?? '',
		};
	}
	/// The draft as it was opened: a later answer of the server does not replace
	/// what is typed, saving then tells what changed.
	const editing = shallowRef<{ order: Order; n: number }>();
	const lines = ref<DraftLine[]>([]);
	const editor = ref<{ dirty: () => boolean }>();
	watch(
		order,
		(now) => {
			if (!now || now.status !== 'draft') return;
			const seen = editing.value;
			if (
				seen &&
				(seen.order.revision === now.revision || editor.value?.dirty())
			)
				return;
			lines.value = now.lines.map(lineOf);
			editing.value = { order: now, n: (seen?.n ?? 0) + 1 };
		},
		{ immediate: true }
	);
	/// Typed, but not in the order: it was ordered already.
	const missed = ref<{ number?: string | null; values: string }>();
	const leaving = ref(false);
	useLeaveGuard(
		() => !leaving.value && editable.value && !!editor.value?.dirty(),
		() => ({
			title: t('catalog.unsavedTitle'),
			description: t('orders.leaveText'),
			status: 'warn',
			confirmLabel: t('catalog.discard'),
			cancelLabel: t('suppliers.stay'),
		})
	);

	const reload = async () => {
		for (const queryKey of orderKeys(space.id))
			await queryClient.invalidateQueries({ queryKey });
	};
	const remove = useMutation({
		mutationFn: () =>
			gql(deleteOrderMutation, {
				spaceId: space.id,
				id: orderId,
				revision: order.value!.revision,
			}),
		onSuccess: async () => {
			leaving.value = true;
			toast({ type: 'success', title: t('orders.deleted') });
			await router.push({
				name: 'space-orders',
				params: { id: space.id },
			});
			queryClient.removeQueries({
				queryKey: ['orders', space.id, 'one', orderId],
			});
			await reload();
		},
		onError: reload,
	});
	const cancel = useMutation({
		mutationFn: () =>
			gql(cancelOrderMutation, {
				spaceId: space.id,
				id: orderId,
				revision: order.value!.revision,
			}),
		onSettled: reload,
	});
	/// The rest is not expected any more, or is again; null: of all lines.
	const close = useMutation({
		mutationFn: (of: { lineIds: string[] | null; closed: boolean }) =>
			gql(closeOrderLinesMutation, {
				spaceId: space.id,
				id: orderId,
				revision: order.value!.revision,
				...of,
			}),
		onSettled: reload,
	});
	async function askRemove() {
		if (
			await confirm({
				title: t('orders.deleteTitle'),
				description: t('orders.deleteText'),
				status: 'danger',
				confirmLabel: t('orders.delete'),
				cancelLabel: t('common.cancel'),
			})
		)
			remove.mutate();
	}
	async function askCancel() {
		if (
			await confirm({
				title: t('orders.cancelTitle', { number: order.value!.number }),
				description: t('orders.cancelText'),
				status: 'danger',
				confirmLabel: t('orders.cancel'),
				cancelLabel: t('orders.keep'),
			})
		) {
			close.reset();
			cancel.mutate();
		}
	}
	const canCancel = computed(
		() =>
			space.role.value === 'manager' &&
			order.value?.status === 'ordered' &&
			order.value.lines.every((l) => !Number(l.received))
	);

	const canReceive = computed(
		() =>
			writable.value &&
			['ordered', 'partial', 'delivered'].includes(order.value!.status)
	);
	/// "50 m, Halle, L26-1207"
	const positionText = (p: Receipt['positions'][number]) =>
		[
			orderedText({ ...p.movement, baseUnit: p.baseUnit }),
			p.movement.toLocation?.name,
			...byLot(p.movement.parts).flatMap((part) => part.lot?.code ?? []),
			Number(p.over) &&
				t('receipts.over', {
					amount: formatQuantity(
						Number(p.over),
						p.baseUnit,
						locale.value
					),
				}),
		]
			.filter(Boolean)
			.join(', ');

	const facts = computed(() => {
		const o = order.value!;
		return [
			{ label: t('suppliers.one'), text: o.supplier.name },
			{
				label: t('suppliers.customerNumber'),
				text: o.supplier.customerNumber,
			},
			{
				label: t('orders.deliveryOn'),
				text: o.deliveryOn && dayText(o.deliveryOn),
				overdue: o.overdue,
			},
			{
				label: t('orders.location'),
				text: o.location && locationLabel(o.location),
			},
			{ label: t('stock.note'), text: o.note },
		].map((f) => ({ ...f, text: f.text || '–' }));
	});
	const noteText = (r: Receipt) =>
		r.deliveryNote
			? t('receipts.note', { number: r.deliveryNote })
			: t('receipts.noNote');
	type Event = {
		at?: string | null;
		by?: { name: string } | null;
		key: string;
		icon: Component;
		more?: string;
	};
	const course = computed(() => {
		const o = order.value!;
		return [
			{
				at: o.cancelledAt,
				by: o.cancelledBy,
				key: 'cancelled',
				icon: CircleX,
			},
			...o.closings.map((c) => ({
				at: c.at,
				by: c.user,
				key: c.closed ? 'closed' : 'reopened',
				icon: c.closed ? PackageX : PackagePlus,
				more: c.lines.join(', '),
			})),
			...o.receipts.map((r) => ({
				at: r.createdAt,
				by: r.user,
				key: 'received',
				icon: PackageCheck,
				more: noteText(r),
			})),
			{
				at: o.orderedAt,
				by: o.orderedBy,
				key: 'ordered',
				icon: ShoppingCart,
			},
			{
				at: o.createdAt,
				by: o.createdBy,
				key: 'created',
				icon: FilePlus,
			},
		]
			.flatMap(({ at, by, key, icon, more }: Event) =>
				at
					? [
							{
								time: dateTimeText(at, locale.value),
								datetime: at,
								icon,
								title: t(`orders.course.${key}`),
								description:
									[by?.name, more]
										.filter(Boolean)
										.join(', ') || undefined,
							},
						]
					: []
			)
			.sort((a, b) => Date.parse(b.datetime) - Date.parse(a.datetime));
	});

	const rowId = (l: OrderLine) => l.id;
	/// Without headers on phones, a dash would say nothing.
	const unpriced = (l: OrderLine) =>
		l.price == null ? 'max-sm:hidden!' : '';
	const columns = computed<DataTableColumn<OrderLine>[]>(() => [
		{
			id: 'name',
			header: t('stock.product'),
			cellClass: 'max-sm:row-start-1 max-sm:col-span-2 wrap-anywhere',
		},
		{
			id: 'quantity',
			header: t('orders.ordered'),
			cellClass: 'max-sm:row-start-2 max-sm:col-span-2',
		},
		...(draft.value
			? []
			: [
					{
						id: 'received',
						header: t('orders.received'),
						cellClass: 'max-sm:row-start-3 max-sm:col-span-2',
					},
				]),
		...(space.prices.value
			? [
					{
						id: 'price',
						header: t('suppliers.price'),
						cellClass: (l: OrderLine) =>
							`max-sm:row-start-4 sm:whitespace-nowrap ${unpriced(l)}`,
					},
					{
						id: 'sum',
						header: t('orders.sum'),
						align: 'end' as const,
						cellClass: (l: OrderLine) =>
							`max-sm:row-start-4 max-sm:col-start-2 whitespace-nowrap ${unpriced(l)}`,
					},
				]
			: []),
	]);
	const receivedText = (l: OrderLine) =>
		t('orders.partOf', {
			have: formatQuantity(Number(l.received), '', locale.value).trim(),
			all: formatQuantity(Number(l.quantity), l.baseUnit, locale.value),
		});
	const actionError = computed(
		() => remove.error.value ?? cancel.error.value ?? close.error.value
	);
</script>

<template>
	<div class="ws-touch flex min-w-0 flex-col gap-6">
		<div>
			<Button as-child variant="text" size="sm"
				><RouterLink
					:to="{ name: 'space-orders', params: { id: space.id } }"
					><ArrowLeft class="size-4" aria-hidden="true" />{{
						t('orders.all')
					}}</RouterLink
				></Button
			>
		</div>
		<Alert v-if="error" status="danger">{{ errorText(error) }}</Alert>
		<template v-if="order">
			<div class="flex flex-wrap items-start justify-between gap-3">
				<div class="flex min-w-0 flex-wrap items-center gap-3">
					<h2 class="text-lg font-semibold wrap-anywhere">
						{{
							order.number
								? t('orders.title', { number: order.number })
								: t('orders.draftFor', {
										name: order.supplier.name,
									})
						}}
					</h2>
					<Badge
						:variant="orderBadge[order.status]"
						data-testid="order-state"
						>{{ t(`orders.statuses.${order.status}`) }}</Badge
					>
				</div>
				<div v-if="!editable" class="flex flex-wrap gap-2">
					<Button
						v-if="canReceive"
						as-child
						:variant="
							order.status === 'delivered' ? 'outline' : undefined
						"
						><RouterLink
							:to="{
								name: 'space-receive',
								params: { id: space.id, orderId: order.id },
							}"
							data-testid="order-receive"
							><PackagePlus class="size-4" aria-hidden="true" />{{
								t('receipts.book')
							}}</RouterLink
						></Button
					>
					<Button
						v-if="canReceive && order.status === 'partial'"
						variant="outline"
						:disabled="close.isPending.value"
						data-testid="order-close"
						@click="close.mutate({ lineIds: null, closed: true })"
						>{{ t('receipts.close') }}</Button
					>
					<!-- Downloads by the browser itself, so no error to show. -->
					<Button as-child variant="outline"
						><a
							:href="pdfLink(space.id, order.id)"
							download
							data-testid="order-pdf"
							><FileText class="size-4" aria-hidden="true" />{{
								t('orders.pdf')
							}}</a
						></Button
					>
					<Button
						v-if="canCancel"
						variant="outline"
						:leading-icon="CircleX"
						:disabled="cancel.isPending.value"
						data-testid="order-cancel"
						@click="askCancel"
						>{{ t('orders.cancel') }}</Button
					>
					<Button
						v-if="draft && writable"
						variant="outline"
						:leading-icon="Trash2"
						:disabled="remove.isPending.value"
						data-testid="order-delete"
						@click="askRemove"
						>{{ t('orders.delete') }}</Button
					>
				</div>
			</div>
			<Alert v-if="missed" status="warn" data-testid="order-missed">{{
				t('orders.missed', missed)
			}}</Alert>
			<Alert v-if="actionError" status="danger"
				>{{ errorText(actionError) }}
				<template
					v-if="
						canCancel &&
						(close.error.value as GqlError | null)?.reason ===
							'ORDER_NOTHING_CAME'
					"
					#actions
				>
					<Button
						variant="outline"
						size="sm"
						:disabled="cancel.isPending.value"
						data-testid="order-cancel-instead"
						@click="askCancel"
						>{{ t('orders.cancel') }}</Button
					>
				</template></Alert
			>
			<template v-if="editable">
				<OrderEditor
					v-if="editing"
					:key="editing.n"
					ref="editor"
					v-model:lines="lines"
					:space-id="space.id"
					:supplier="editing.order.supplier"
					:order="editing.order"
					:prices="space.prices.value"
					:units="space.modules.value.includes('units')"
					:shopping="space.modules.value.includes('shopping')"
					:locations="space.locations.value"
					@saved="
						({ number }, values) =>
							(missed = values ? { number, values } : undefined)
					"
				>
					<template #actions>
						<Button
							variant="outline"
							:leading-icon="Trash2"
							:disabled="remove.isPending.value"
							data-testid="order-delete"
							@click="askRemove"
							>{{ t('orders.delete') }}</Button
						>
					</template>
				</OrderEditor>
			</template>
			<div v-else class="grid gap-8 lg:grid-cols-[minmax(0,1fr)_18rem]">
				<div v-table-roles class="flex min-w-0 flex-col gap-4">
					<DataTable
						:data="order.lines"
						:columns="columns"
						:caption="
							t('orders.linesOf', { name: order.supplier.name })
						"
						:get-row-id="rowId"
						:classes="cards"
					>
						<template #cell-name="{ row }">
							<span class="flex flex-col items-start">
								<span class="font-semibold">{{
									row.name
								}}</span>
								<span
									v-if="row.orderNumber"
									class="text-[13px] text-muted"
									>{{ row.orderNumber }}</span
								>
								<Badge v-if="row.gone" variant="outline">{{
									t('orders.gone')
								}}</Badge>
							</span>
						</template>
						<!-- On phones the headers are not visible. -->
						<template #cell-quantity="{ row }">
							<span
								class="text-muted sm:hidden"
								aria-hidden="true"
								>{{ t('orders.ordered') }}{{ ' ' }}</span
							><TabularNum :text="orderedText(row)" />
						</template>
						<template #cell-received="{ row }">
							<span
								class="text-muted sm:hidden"
								aria-hidden="true"
								>{{ t('orders.received') }}{{ ' ' }}</span
							><TabularNum :text="receivedText(row)" />
							<span
								v-if="row.closed"
								class="block text-[13px] text-muted"
								>{{ t('receipts.closed') }}</span
							>
							<Button
								v-if="
									canReceive &&
									(row.closed ? !row.gone : Number(row.open))
								"
								variant="text"
								size="sm"
								class="-ms-2.5 block"
								:disabled="close.isPending.value"
								:aria-label="
									t(
										row.closed
											? 'receipts.reopenOf'
											: 'receipts.closeLineOf',
										{ name: row.name }
									)
								"
								data-testid="line-close"
								@click="
									close.mutate({
										lineIds: [row.id],
										closed: !row.closed,
									})
								"
								>{{
									t(
										row.closed
											? 'receipts.reopen'
											: 'receipts.closeLine'
									)
								}}</Button
							>
						</template>
						<template #cell-price="{ row }">
							<TabularNum
								:text="
									row.price == null
										? '–'
										: priceText(row.price, row.baseUnit)
								"
							/>
						</template>
						<template #cell-sum="{ row }">
							<TabularNum
								:text="
									row.sum == null ? '–' : moneyText(row.sum)
								"
							/>
						</template>
					</DataTable>
					<p
						v-if="space.prices.value"
						class="flex flex-col items-end"
					>
						<span
							>{{ t('orders.total') }}{{ ' '
							}}<TabularNum
								class="font-semibold"
								data-testid="order-total"
								:text="
									order.total == null
										? '–'
										: moneyText(order.total)
								"
						/></span>
						<span
							v-if="order.unpricedLines"
							class="text-[13px] text-muted"
							>{{
								t('orders.unpriced', order.unpricedLines)
							}}</span
						>
					</p>
					<section
						v-if="order.status !== 'cancelled' && !draft"
						:aria-label="t('receipts.list')"
						class="flex flex-col gap-3"
					>
						<h3 class="text-base font-semibold">
							{{ t('receipts.list') }}
						</h3>
						<p v-if="!order.receipts.length" class="text-muted">
							{{ t('receipts.none') }}
						</p>
						<template v-else>
							<ul class="flex flex-col gap-4">
								<li
									v-for="r in order.receipts"
									:key="r.id"
									class="text-sm wrap-anywhere"
									data-testid="order-receipt"
								>
									<p class="font-semibold">
										<TabularNum
											:text="`${t('receipts.receivedOn')} ${dayText(r.receivedOn)}`"
										/>,
										{{ noteText(r) }}
									</p>
									<p class="text-[13px] text-muted">
										{{ r.user.name }},
										<TabularNum
											:text="
												dateTimeText(
													r.createdAt,
													locale
												)
											"
										/>
									</p>
									<ul class="mt-1">
										<li
											v-for="p in r.positions"
											:key="p.movement.id"
										>
											{{ p.name }}:
											<TabularNum
												:text="positionText(p)"
											/>
										</li>
									</ul>
								</li>
							</ul>
							<p class="text-[13px] text-muted">
								{{ t('receipts.corrected') }}
							</p>
						</template>
					</section>
				</div>
				<div class="flex flex-col gap-6">
					<section :aria-label="t('orders.delivery')">
						<h3 class="mb-2 text-base font-semibold">
							{{ t('orders.delivery') }}
						</h3>
						<dl class="flex flex-col gap-2 text-sm">
							<div v-for="f in facts" :key="f.label">
								<dt class="text-muted">{{ f.label }}</dt>
								<dd class="whitespace-pre-line wrap-anywhere">
									{{ f.text }}
									<Badge v-if="f.overdue" variant="danger">{{
										t('orders.overdue')
									}}</Badge>
								</dd>
							</div>
						</dl>
					</section>
					<section :aria-label="t('orders.courseTitle')">
						<h3 class="mb-2 text-base font-semibold">
							{{ t('orders.courseTitle') }}
						</h3>
						<Timeline
							:items="course"
							:label="t('orders.courseTitle')"
							data-testid="order-course"
						/>
					</section>
				</div>
			</div>
		</template>
	</div>
</template>
