<script setup lang="ts">
	import { computed, inject, ref, watch } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { RouterLink, useRoute, useRouter } from 'vue-router';
	import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
	import {
		ArrowLeft,
		Check,
		CircleCheck,
		FileText,
		PackagePlus,
	} from '@lucide/vue';
	import { formatQuantity, formatUnits } from '@wirestock/client';
	import {
		Alert,
		Badge,
		Button,
		confirm,
		Progress,
	} from '@wirecore/wirelayer-vue';
	import {
		DataTable,
		type DataTableColumn,
	} from '@wirecore/wirelayer-vue/data-table';
	import AddLineDialog from '../../components/counts/AddLineDialog.vue';
	import CountDevices from '../../components/counts/CountDevices.vue';
	import CountIssued from '../../components/counts/CountIssued.vue';
	import CountInput from '../../components/counts/CountInput.vue';
	import TabularNum from '../../components/TabularNum.vue';
	import {
		cards,
		countSessionQuery,
		countSteps,
		differs,
		isBooked,
		keyOf,
		piles,
		rowText,
		signed,
		statusBadge,
		whenText,
		type CountLine,
	} from '../../lib/counts';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import { useLeaveGuard } from '../../lib/leaveGuard';
	import { canBook, locationLabel } from '../../lib/stock';
	import { vTableRoles } from '../../lib/tableRoles';
	import { spaceKey } from './context';

	const { t, locale } = useI18n();
	const space = inject(spaceKey)!;
	const router = useRouter();
	const queryClient = useQueryClient();
	const id = String(useRoute().params.countId);

	const { data, error: loadError } = useQuery({
		queryKey: ['counts', space.id, id],
		queryFn: () => gql(countSessionQuery, { id }),
		// Others count at the same time, and late bookings move a check.
		refetchInterval: (query) =>
			['running', 'submitted'].includes(
				query.state.data?.countSession.status ?? ''
			)
				? 15_000
				: false,
	});
	const session = computed(() => data.value?.countSession);
	const status = computed(() => session.value?.status);
	const manager = computed(() => space.role.value === 'manager');
	const units = computed(() => space.modules.value.includes('units'));
	const counting = computed(
		() => status.value === 'running' && canBook(space.role.value)
	);
	const uncounted = computed(() =>
		session.value
			? session.value.totalLines - session.value.countedLines
			: 0
	);
	const lines = computed(() => session.value?.lines ?? []);
	const booked = computed(() => lines.value.filter(isBooked).length);
	const withheld = computed(
		() => lines.value.filter((l) => l.withheld).length
	);
	const differences = computed(
		() => lines.value.filter((l) => differs(l) || l.withheld).length
	);
	const reload = () =>
		queryClient.invalidateQueries({ queryKey: ['counts'] });

	const people = computed(() => {
		if (!session.value) return '';
		const names = session.value.countedBy.map((p) => p.name).join(', ');
		const time = whenText(session.value.startedAt);
		return names
			? t('counts.countedBy', { names, time })
			: t('counts.startedAt', { time });
	});

	const step = useMutation({
		mutationFn: (name: keyof typeof countSteps) =>
			// eslint-disable-next-line security/detect-object-injection -- closed union
			gql(countSteps[name] as (typeof countSteps)['submit'], {
				id,
				revision: session.value!.revision,
			}),
		onSuccess: async (_, name) => {
			if (name === 'close')
				for (const key of ['stock', 'movements', 'shopping'])
					await queryClient.invalidateQueries({ queryKey: [key] });
			if (name === 'cancel') {
				cancelled = true;
				await router.push({
					name: 'space-counts',
					params: { id: space.id },
				});
			}
		},
		// Also after an error: somebody else may have been faster.
		onSettled: reload,
	});
	const left = () =>
		uncounted.value ? t('counts.left', uncounted.value) : '';
	const notBooked = () =>
		withheld.value ? t('counts.withheld', withheld.value) : '';
	const bookedText = () =>
		differences.value && !booked.value
			? t('counts.bookNothing')
			: t('counts.closeText', booked.value);
	/// The fields of the lines, by line id.
	type Fields = {
		save: () => Promise<boolean>;
		product: string;
		/// Has what only its button stores.
		touched?: boolean;
	};
	const inputs = new Map<string, Fields>();
	const unstored = ref('');
	const touched = () => [...inputs.values()].filter((i) => i.touched);
	let cancelled = false;
	useLeaveGuard(
		() => !cancelled && touched().length > 0,
		() => ({
			title: t('counts.leaveTitle'),
			description: t('counts.leaveText', {
				names: [...new Set(touched().map((i) => i.product))].join(', '),
			}),
			status: 'warn',
			confirmLabel: t('counts.leave'),
			cancelLabel: t('counts.goOn'),
		})
	);
	/// Stores what is typed; names what could not be stored.
	async function storeAll() {
		const names = await Promise.all(
			[...inputs.values()].map(async (input) =>
				(await input.save()) ? '' : input.product
			)
		);
		unstored.value = [...new Set(names.filter(Boolean))].join(', ');
	}
	// Submitted or closed by somebody else: the fields are about to go.
	watch(status, (_, before) => before === 'running' && storeAll());
	async function submit() {
		await storeAll();
		if (unstored.value) return;
		// With what was just stored.
		await reload();
		if (
			!uncounted.value ||
			(await confirm({
				title: t('counts.submitTitle'),
				description: left(),
				confirmLabel: t('counts.submit'),
				cancelLabel: t('counts.goOn'),
			}))
		)
			step.mutate('submit');
	}
	async function close() {
		const ok = await confirm({
			title: t('counts.closeTitle'),
			description: [bookedText(), left(), t('counts.final'), notBooked()]
				.filter(Boolean)
				.join(' '),
			confirmLabel: t('counts.close'),
			cancelLabel: t('common.cancel'),
		});
		if (ok) step.mutate('close');
	}
	async function cancel() {
		const ok = await confirm({
			title: t('counts.cancelTitle'),
			description: t('counts.cancelText'),
			status: 'danger',
			confirmLabel: t('counts.cancel'),
			cancelLabel: t('counts.goOn'),
		});
		if (ok) step.mutate('cancel');
	}

	const adding = ref(false);
	const places = computed(() =>
		space.locations.value.filter((l) =>
			session.value?.locationIds.includes(l.id)
		)
	);
	/// With its path where two places of the count have the same name.
	function placeOf(line: CountLine) {
		const { name } = line.location;
		const known = places.value.find((l) => l.id === line.location.id);
		return known && places.value.filter((l) => l.name === name).length > 1
			? locationLabel(known)
			: name;
	}

	const rowId = (l: CountLine) => l.id;
	const hasDevices = (l: CountLine) =>
		l.product.tracking === 'serial' ||
		l.rows.some((r) => r.lot?.kind === 'serial');
	const amount = (n: string | null | undefined, line: CountLine) =>
		n == null
			? ''
			: formatQuantity(Number(n), line.product.baseUnit, locale.value);
	/// The amount as it was entered, where that was in a unit.
	const entered = (e: CountLine['entries'][number], line: CountLine) =>
		units.value && e.unitName && e.unitQuantity
			? formatUnits(Number(e.unitQuantity), e.unitName, locale.value)
			: amount(e.quantity, line);
	/// What other people counted before, the last amount of each.
	const earlier = (line: CountLine) =>
		line.entries.filter(
			(e, i) =>
				line.entries.findIndex((x) => x.user.id === e.user.id) === i &&
				i > 0
		);
	const single = (line: CountLine) =>
		piles(
			line.rows.filter(
				(r) => r.counted != null && (line.rows.length > 1 || r.lot)
			)
		);

	const product = {
		id: 'product',
		cellClass: 'max-sm:row-start-1 max-sm:wrap-anywhere',
	};
	const location = {
		id: 'location',
		accessor: placeOf,
		cellClass:
			'max-sm:row-start-2 max-sm:col-span-2 max-sm:text-muted max-sm:wrap-anywhere sm:min-w-40',
	};
	const columns = computed<DataTableColumn<CountLine>[]>(() => [
		{ ...product, header: t('stock.product') },
		{ ...location, header: t('stock.location') },
		...(counting.value
			? [
					{
						id: 'count',
						header: t('counts.counted'),
						cellClass: 'max-sm:row-start-3 max-sm:col-span-2',
					},
					{
						id: 'state',
						header: t('counts.result'),
						cellClass: 'max-sm:row-start-1 max-sm:justify-self-end',
					},
				]
			: [
					{
						id: 'expected',
						header: t('counts.expected'),
						align: 'end' as const,
						cellClass:
							'max-sm:row-start-3 max-sm:text-start max-sm:text-muted sm:whitespace-nowrap',
					},
					{
						id: 'counted',
						header: t('counts.actual'),
						align: 'end' as const,
						cellClass: 'max-sm:row-start-3 sm:whitespace-nowrap',
					},
					{
						id: 'difference',
						header: t('counts.difference'),
						align: 'end' as const,
						cellClass: 'max-sm:row-start-1',
					},
				]),
	]);
</script>

<template>
	<div class="ws-touch flex flex-col gap-5">
		<div>
			<Button as-child variant="text" size="sm"
				><RouterLink
					:to="{ name: 'space-counts', params: { id: space.id } }"
					><ArrowLeft class="size-4" aria-hidden="true" />{{
						t('counts.all')
					}}</RouterLink
				></Button
			>
		</div>
		<Alert v-if="loadError" status="danger">{{
			errorText(loadError)
		}}</Alert>
		<template v-if="session && status">
			<div class="flex flex-col gap-1">
				<div class="flex flex-wrap items-center gap-3">
					<h2
						class="text-lg font-semibold wrap-anywhere"
						data-testid="count-name"
					>
						{{ session.name }}
					</h2>
					<Badge :variant="statusBadge[status]">{{
						t(`counts.statuses.${status}`)
					}}</Badge>
				</div>
				<span class="text-muted text-sm">{{ people }}</span>
			</div>
			<Alert v-if="step.error.value" status="danger">{{
				errorText(step.error.value)
			}}</Alert>

			<Alert
				v-if="unstored"
				status="danger"
				data-testid="count-unstored"
				>{{ t('counts.unstored', { names: unstored }) }}</Alert
			>

			<div
				v-if="status === 'running'"
				class="flex max-w-md flex-col gap-1.5"
			>
				<TabularNum
					class="text-muted text-sm"
					data-testid="count-progress"
					:text="
						t('counts.of', {
							n: session.countedLines,
							all: session.totalLines,
						})
					"
				/>
				<Progress
					size="xs"
					hide-label
					:show-value="false"
					:label="t('counts.progress')"
					:value="
						session.totalLines
							? (session.countedLines / session.totalLines) * 100
							: 0
					"
				/>
			</div>
			<Alert
				v-else-if="status === 'submitted'"
				status="info"
				:title="t('counts.differences', differences)"
				data-testid="count-differences"
			>
				<template v-if="!withheld && booked === differences">{{
					t(differences ? 'counts.check' : 'counts.checkNone')
				}}</template>
				<template v-else
					>{{ bookedText() }} {{ t('counts.final') }}</template
				>
				{{ left() }} {{ notBooked() }}
				<template v-if="!manager">{{ t('counts.managers') }}</template>
			</Alert>
			<Alert
				v-else-if="status === 'closed'"
				:status="withheld ? 'warn' : 'success'"
				:title="t('counts.closedTitle', differences)"
				>{{
					t('counts.closedText', {
						name: session.closedBy?.name,
						time: whenText(session.closedAt!),
					})
				}}
				{{ left() }} {{ notBooked() }}</Alert
			>
			<Alert v-else status="info">{{ t('counts.cancelledText') }}</Alert>

			<div v-if="lines.length" v-table-roles>
				<DataTable
					:data="lines"
					:columns="columns"
					:caption="session.name"
					:get-row-id="rowId"
					:classes="cards"
				>
					<template #cell-product="{ row }">
						<div class="flex flex-col" data-testid="count-line">
							<span class="font-semibold">{{
								row.product.name
							}}</span>
							<span
								v-for="e in earlier(row)"
								:key="e.id"
								class="text-[13px] text-muted"
								data-testid="count-earlier"
								>{{
									t('counts.earlier', {
										quantity: entered(e, row),
										name: e.user.name,
										time: whenText(e.countedAt),
									})
								}}</span
							>
						</div>
					</template>
					<template #cell-count="{ row }">
						<component
							:is="hasDevices(row) ? CountDevices : CountInput"
							:ref="
								(el: unknown) =>
									el
										? inputs.set(row.id, el as Fields)
										: inputs.delete(row.id)
							"
							:space-id="space.id"
							:count-id="id"
							:line="row"
							v-bind="
								hasDevices(row)
									? {}
									: {
											units,
											expiry: space.modules.value.includes(
												'expiry'
											),
										}
							"
							@saved="
								unstored = '';
								reload();
							"
							@stale="reload"
						/>
					</template>
					<template #cell-state="{ row }">
						<Badge v-if="row.counted == null" variant="outline">{{
							t('counts.open')
						}}</Badge>
						<Badge v-else-if="differs(row)" variant="warn">{{
							t('counts.expectedIs', {
								quantity: amount(row.expected, row),
							})
						}}</Badge>
						<Badge v-else variant="success"
							><Check class="size-3" aria-hidden="true" />{{
								t('counts.right')
							}}</Badge
						>
					</template>
					<template #cell-expected="{ row }">
						<div
							v-if="row.expected != null"
							class="flex flex-col sm:items-end"
						>
							<span
								><span class="me-1 sm:hidden"
									>{{ t('counts.expected') }}
								</span>
								<TabularNum :text="amount(row.expected, row)"
							/></span>
							<span
								v-for="r in single(row)"
								:key="keyOf(r)"
								class="text-[13px] text-muted"
								>{{ rowText(r, row.product) }}:
								{{ amount(r.expected, row) }}</span
							>
						</div>
					</template>
					<template #cell-counted="{ row }">
						<span v-if="row.counted == null" class="text-muted">{{
							t('counts.notCounted')
						}}</span>
						<div v-else class="flex flex-col items-end">
							<span
								><span class="me-1 text-muted sm:hidden"
									>{{ t('counts.actual') }}
								</span>
								<TabularNum :text="amount(row.counted, row)"
							/></span>
							<span
								v-for="r in single(row)"
								:key="keyOf(r)"
								class="text-[13px] text-muted"
								>{{ amount(r.counted, row) }}</span
							>
						</div>
					</template>
					<template #cell-difference="{ row }">
						<div
							v-if="row.difference != null"
							class="flex flex-col items-end gap-1"
						>
							<Badge
								v-if="differs(row) || row.withheld"
								variant="warn"
								><TabularNum
									:text="signed(Number(row.difference))"
							/></Badge>
							<span v-else class="text-muted">0</span>
							<span
								v-if="row.withheld"
								class="max-w-60 text-end text-[13px] text-muted max-sm:max-w-40"
								data-testid="count-withheld"
								>{{
									t(
										isBooked(row)
											? 'counts.withheldPart'
											: 'counts.withheldAll',
										{
											quantity: signed(
												Number(row.correction)
											),
										}
									)
								}}</span
							>
							<span
								v-if="
									row.skipped &&
									!(
										row.withheld &&
										row.skipped === 'COUNTED_LATER'
									)
								"
								class="max-w-60 text-end text-[13px] text-muted"
								data-testid="count-skipped"
								>{{
									t(`counts.skipped.${row.skipped}`, {
										quantity: signed(
											Number(row.correction)
										),
									})
								}}</span
							>
							<CountIssued
								v-if="row.skipped === 'SERIAL_ISSUED'"
								:space-id="space.id"
								:line="row"
								:open="status !== 'closed'"
							/>
						</div>
					</template>
				</DataTable>
			</div>
			<p v-else-if="status !== 'cancelled'" class="text-muted">
				{{ t('counts.noLines') }}
			</p>

			<div
				v-if="status !== 'cancelled'"
				class="flex flex-wrap items-center gap-2"
			>
				<template v-if="counting">
					<Button
						:disabled="
							!session.countedLines || step.isPending.value
						"
						data-testid="count-submit"
						@click="submit"
						>{{ t('counts.submit') }}</Button
					>
					<Button
						variant="outline"
						:leading-icon="PackagePlus"
						data-testid="count-add"
						@click="adding = true"
						>{{ t('counts.add') }}</Button
					>
				</template>
				<Button
					v-if="status === 'submitted' && manager"
					:leading-icon="CircleCheck"
					:disabled="step.isPending.value"
					data-testid="count-close"
					@click="close"
					>{{ t(booked ? 'counts.book' : 'counts.close') }}</Button
				>
				<!-- A download by the browser itself, so no error to show. -->
				<Button as-child variant="outline"
					><a
						:href="`/api/v1/counts/${id}/protocol.pdf?locale=${locale}`"
						download
						data-testid="count-pdf"
						><FileText class="size-4" aria-hidden="true" />{{
							t('counts.pdf')
						}}</a
					></Button
				>
				<Button
					v-if="status === 'submitted' && manager"
					variant="text"
					:disabled="step.isPending.value"
					data-testid="count-reopen"
					@click="step.mutate('reopen')"
					>{{ t('counts.reopen') }}</Button
				>
				<Button
					v-if="status === 'running' && manager"
					variant="text"
					color="danger"
					:disabled="step.isPending.value"
					data-testid="count-cancel"
					@click="cancel"
					>{{ t('counts.cancel') }}</Button
				>
			</div>
			<AddLineDialog
				v-if="adding"
				:space-id="space.id"
				:count-id="id"
				:locations="places"
				:listed="lines.map((l) => `${l.location.id}:${l.product.id}`)"
				:units="units"
				@done="
					adding = false;
					reload();
				"
				@cancel="adding = false"
			/>
		</template>
	</div>
</template>
