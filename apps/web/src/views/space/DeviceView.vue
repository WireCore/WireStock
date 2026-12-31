<script setup lang="ts">
	import { computed, inject, ref, useId, type Component } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { RouterLink, useRoute } from 'vue-router';
	import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
	import {
		ArrowLeft,
		ArrowRightLeft,
		Barcode,
		ClipboardCheck,
		ClipboardList,
		HandHelping,
		Import,
		PackageMinus,
		PackageOpen,
		PackagePlus,
		Pencil,
		QrCode,
		Undo2,
	} from '@lucide/vue';
	import {
		Alert,
		Badge,
		Button,
		Dialog,
		DialogContent,
		Field,
		IconButton,
		Input,
		Menu,
		Timeline,
	} from '@wirecore/wirelayer-vue';
	import ProductTile from '../../components/stock/ProductTile.vue';
	import LotSupplierDialog from '../../components/suppliers/LotSupplierDialog.vue';
	import { dueText } from '../../lib/assignments';
	import {
		deviceQuery,
		oneCodeProblem,
		placeText,
		renameDeviceMutation,
		splitCodes,
	} from '../../lib/devices';
	import { errorText } from '../../lib/errorText';
	import { gql, type GqlError } from '../../lib/graphql';
	import { download } from '../../lib/imports';
	import { labelsPdf, type LabelFormat } from '../../lib/labels';
	import { dayText, isNaming, lotTraceQuery } from '../../lib/lots';
	import { receiptText } from '../../lib/orders';
	import { projectText } from '../../lib/projects';
	import { canBook, dateTimeText, localDayText } from '../../lib/stock';
	import { spaceKey } from './context';

	const { t, locale } = useI18n();
	const space = inject(spaceKey)!;
	const queryClient = useQueryClient();
	const lotId = String(useRoute().params.lotId);

	const { data, error } = useQuery({
		// Under the stock, so a booking refreshes it.
		queryKey: ['stock', space.id, 'devices', 'one', lotId],
		queryFn: () => gql(deviceQuery, { spaceId: space.id, lotId }),
		retry: false,
	});
	const device = computed(() => data.value?.device);
	const { data: traceData, error: traceError } = useQuery({
		queryKey: ['movements', space.id, 'lot', lotId],
		queryFn: () => gql(lotTraceQuery, { spaceId: space.id, lotId }),
		enabled: () => !!device.value,
	});
	const trace = computed(() => traceData.value?.lotTrace);

	const item = computed(() => device.value?.stockItem);
	const inThisSpace = computed(() => item.value?.spaceId === space.id);
	const booking = computed(
		() => inThisSpace.value && canBook(space.role.value)
	);
	const assignment = computed(() => device.value?.assignment);
	/// It comes back to the space it was handed out from.
	const returning = computed(
		() =>
			assignment.value?.spaceId === space.id && canBook(space.role.value)
	);
	const spaces = computed(() => trace.value?.spaces ?? []);
	/// The other space it is in, or was handed out from.
	const otherSpace = computed(() => {
		const id = item.value?.spaceId ?? assignment.value?.spaceId;
		return id === space.id ? undefined : id;
	});
	const badge = {
		available: 'success',
		issued: 'warn',
		elsewhere: 'info',
		gone: 'outline',
	} as const;

	const canCorrect = computed(
		() =>
			space.role.value === 'manager' &&
			space.modules.value.includes('orders')
	);
	const correcting = ref(false);

	const facts = computed(() => {
		const first = trace.value?.steps[0]?.movement;
		const a = assignment.value;
		return [
			...(a
				? [
						{
							label: t('assignments.with'),
							text: a.person.name,
							testId: 'device-person',
						},
						{
							label: t('assignments.issuedAt'),
							text: localDayText(a.issuedAt, locale.value),
							testId: 'device-issued',
						},
						{
							label: t('assignments.dueOn'),
							text: a.dueOn
								? dayText(a.dueOn)
								: t('assignments.noDate'),
							testId: 'device-due',
						},
						...(a.project
							? [
									{
										label: t('projects.one'),
										text: projectText(a.project),
										testId: 'device-project',
									},
								]
							: []),
						...(a.note
							? [
									{
										label: t('stock.note'),
										text: a.note,
										testId: 'device-note',
									},
								]
							: []),
					]
				: [
						{
							label: t('stock.location'),
							text: item.value
								? placeText(item.value, space.id, spaces.value)
								: t(`devices.${device.value!.status}`),
							testId: 'device-place',
						},
					]),
			...(first
				? [
						{
							label: t('devices.firstIn'),
							text: localDayText(first.occurredAt, locale.value),
							testId: 'device-first',
						},
					]
				: []),
			...(device.value!.lot.expiresOn
				? [
						{
							label: t('stock.bestBefore'),
							text: dayText(device.value!.lot.expiresOn),
							testId: 'device-until',
						},
					]
				: []),
			...(trace.value && (trace.value.lot.supplier || canCorrect.value)
				? [
						{
							label: t('suppliers.one'),
							text:
								trace.value.lot.supplier?.name ??
								t('suppliers.none'),
							testId: 'device-supplier',
							edit: canCorrect.value,
						},
					]
				: []),
		];
	});

	const icons = new Map<string, Component>([
		['receive', PackagePlus],
		['move', ArrowRightLeft],
		['count', ClipboardCheck],
		['identify', Barcode],
		['adjust', ClipboardList],
		['migration', Import],
		['open', PackageOpen],
		['issue', HandHelping],
		['return', Undo2],
	]);
	function inSpace(spaceId: string, place: string) {
		const name = spaces.value.find((s) => s.id === spaceId)?.name;
		return spaces.value.length > 1 && name ? `${name} / ${place}` : place;
	}
	const way = computed(() =>
		(trace.value?.steps ?? []).map(({ movement: m, quantity }, i, all) => {
			const q = Number(quantity);
			const from = m.fromLocation?.name;
			const to = m.toLocation?.name;
			const kind = m.countSessionId
				? 'count'
				: isNaming(m, q !== 0)
					? 'identify'
					: m.type;
			// It was here before, so it came back.
			const again = i > 0 && all.slice(0, i).some((s) => +s.quantity > 0);
			const who = m.assignment?.person.name;
			const due = m.type === 'issue' && m.assignment?.dueOn;
			const title =
				kind === 'issue' || kind === 'return'
					? // A deleted account leaves no name behind.
						who
						? `${kind}Named`
						: kind
					: kind === 'identify' || kind === 'move' || kind === 'open'
						? kind
						: kind === 'count' || kind === 'adjust'
							? q > 0
								? 'found'
								: q < 0
									? 'missing'
									: 'counted'
							: q > 0
								? again
									? 'back'
									: 'in'
								: 'out';
			return {
				time: dateTimeText(m.occurredAt, locale.value),
				datetime: m.occurredAt,
				icon: icons.get(kind) ?? PackageMinus,
				title: t(`devices.steps.${title}`, { name: who }),
				description: [
					inSpace(
						m.spaceId,
						from && to && from !== to
							? t('lots.fromTo', { from, to })
							: (to ?? from ?? '')
					),
					m.receipt && receiptText(m.receipt),
					m.project &&
						t('projects.named', { name: projectText(m.project) }),
					due && t('assignments.until', { date: dayText(due) }),
					m.user.name,
					m.note && `„${m.note}“`,
				]
					.filter(Boolean)
					.join(', '),
			};
		})
	);

	const renaming = ref(false);
	const formId = useId();
	const code = ref('');
	const renameError = ref('');
	function startRename() {
		code.value = device.value!.lot.code;
		renameError.value = '';
		renaming.value = true;
	}
	const rename = useMutation({
		mutationFn: () =>
			gql(renameDeviceMutation, {
				spaceId: space.id,
				lotId,
				code: splitCodes(code.value)[0]!,
			}),
		onSuccess: async () => {
			for (const key of ['stock', 'movements', 'lots', 'counts'])
				await queryClient.invalidateQueries({ queryKey: [key] });
			renaming.value = false;
		},
		onError: (e) => (renameError.value = errorText(e)),
	});
	function submitRename() {
		renameError.value = oneCodeProblem(code.value);
		if (!renameError.value && !rename.isPending.value) rename.mutate();
	}

	const labelError = ref('');
	async function printLabel(format: string) {
		labelError.value = '';
		try {
			download(
				`${t('labels.one')} ${device.value!.lot.code}.pdf`,
				await labelsPdf(space.id, {
					kind: 'device',
					ids: [lotId],
					format: format as LabelFormat,
					locale: locale.value,
				})
			);
		} catch (e) {
			labelError.value = errorText(e);
		}
	}
</script>

<template>
	<div class="ws-touch flex min-w-0 flex-col gap-6">
		<div>
			<Button as-child variant="text" size="sm"
				><RouterLink
					:to="{
						name: 'catalog',
						params: { id: space.id },
						query: device && {
							product: device.product.id,
							view: 'serials',
						},
					}"
					data-testid="device-back"
					><ArrowLeft class="size-4" aria-hidden="true" />{{
						device ? t('devices.all') : t('catalog.title')
					}}</RouterLink
				></Button
			>
		</div>
		<Alert v-if="error" status="danger" data-testid="device-error">{{
			(error as GqlError).code === 'NOT_FOUND'
				? t('devices.hidden')
				: errorText(error)
		}}</Alert>
		<template v-if="device">
			<div class="flex flex-wrap items-start justify-between gap-4">
				<div class="flex min-w-0 items-center gap-4">
					<ProductTile :image-url="device.product.imageUrl" />
					<div class="flex min-w-0 flex-col">
						<span class="text-sm text-muted wrap-anywhere">{{
							device.product.name
						}}</span>
						<div
							class="flex flex-wrap items-center gap-x-3 gap-y-1"
						>
							<h2
								class="text-lg font-semibold wrap-anywhere"
								data-testid="device-code"
							>
								{{ device.lot.code }}
							</h2>
							<Badge
								:variant="badge[device.status]"
								data-testid="device-status"
								>{{
									t(`devices.statuses.${device.status}`)
								}}</Badge
							>
							<Badge
								v-if="assignment?.overdueDays"
								variant="danger"
								data-testid="device-overdue"
								>{{ dueText(assignment) }}</Badge
							>
						</div>
					</div>
				</div>
				<div class="flex flex-wrap gap-2">
					<Button
						v-if="returning"
						:leading-icon="Undo2"
						data-testid="device-return"
						@click="space.giveBack(assignment!)"
						>{{ t('assignments.return') }}</Button
					>
					<template v-if="booking && item">
						<Button
							v-if="space.modules.value.includes('assignments')"
							:leading-icon="HandHelping"
							data-testid="device-issue"
							@click="space.issue(device)"
							>{{ t('assignments.issue') }}</Button
						>
						<Button
							:variant="
								space.modules.value.includes('assignments')
									? 'outline'
									: undefined
							"
							:leading-icon="PackageMinus"
							data-testid="device-consume"
							@click="space.book('consume', item)"
							>{{ t('lots.withdraw') }}</Button
						>
						<Button
							variant="outline"
							:leading-icon="ArrowRightLeft"
							data-testid="device-move"
							@click="space.book('move', item)"
							>{{ t('stock.move') }}</Button
						>
					</template>
					<Menu
						:items="[
							{ value: 'a4', label: t('labels.a4') },
							{ value: 'roll62', label: t('labels.roll62') },
						]"
						placement="bottom-end"
						@select="printLabel"
					>
						<Button
							variant="outline"
							:leading-icon="QrCode"
							data-testid="device-label"
							>{{ t('labels.one') }}</Button
						>
					</Menu>
					<Button
						v-if="space.role.value === 'manager'"
						variant="outline"
						:leading-icon="Pencil"
						data-testid="device-rename"
						@click="startRename"
						>{{ t('devices.rename') }}</Button
					>
				</div>
			</div>
			<Alert v-if="labelError" status="danger">{{ labelError }}</Alert>
			<Alert
				v-if="device.status !== 'available' && !assignment"
				status="info"
				data-testid="device-not-here"
				>{{ t(`devices.statusText.${device.status}`) }}</Alert
			>
			<Alert v-else-if="otherSpace" status="info"
				>{{
					t(
						assignment
							? 'assignments.otherSpace'
							: 'devices.otherSpace',
						{
							name: spaces.find((s) => s.id === otherSpace)?.name,
						}
					)
				}}
				<template #actions>
					<!-- Another space: its layout has to load anew. -->
					<Button as-child variant="outline" size="sm"
						><a
							:href="`/spaces/${otherSpace}/devices/${lotId}`"
							data-testid="device-open-space"
							>{{ t('devices.openThere') }}</a
						></Button
					>
				</template></Alert
			>
			<dl
				class="grid grid-cols-1 gap-x-6 gap-y-4 border-y border-line py-4 sm:flex sm:flex-wrap sm:gap-x-10"
			>
				<div
					v-for="f in facts"
					:key="f.testId"
					class="flex min-w-0 flex-col"
					:data-testid="f.testId"
				>
					<dt class="text-sm text-muted">{{ f.label }}</dt>
					<dd
						class="flex items-center gap-1 font-semibold wrap-anywhere"
					>
						{{ f.text }}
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
			<section class="flex min-w-0 flex-col gap-3" data-testid="way">
				<h3 class="text-base font-semibold">{{ t('history.tab') }}</h3>
				<Alert v-if="traceError" status="danger">{{
					errorText(traceError)
				}}</Alert>
				<Alert
					v-if="trace?.elsewhere"
					status="info"
					data-testid="elsewhere"
					>{{ t('devices.wayElsewhere') }}</Alert
				>
				<Timeline
					v-if="way.length"
					:items="way"
					:label="t('history.tab')"
				/>
			</section>
		</template>
		<LotSupplierDialog
			v-if="correcting && trace"
			:space-id="space.id"
			:lot="trace.lot"
			@done="correcting = false"
		/>
		<Dialog
			v-if="renaming"
			:open="true"
			@update:open="(open) => !open && (renaming = false)"
		>
			<DialogContent
				:title="t('devices.rename')"
				:description="t('devices.renameText')"
				:icon="Pencil"
				class="ws-touch"
			>
				<form
					:id="formId"
					novalidate
					class="flex flex-col gap-4"
					@submit.prevent="submitRename"
				>
					<Field
						:label="t('devices.one')"
						:error="renameError || undefined"
						><Input
							v-model="code"
							required
							maxlength="64"
							autocomplete="off"
							data-autofocus
							data-testid="rename-code"
					/></Field>
				</form>
				<template #footer>
					<Button variant="outline" @click="renaming = false">{{
						t('common.cancel')
					}}</Button>
					<Button
						type="submit"
						:form="formId"
						:disabled="rename.isPending.value"
						data-testid="rename-submit"
						>{{ t('common.save') }}</Button
					>
				</template>
			</DialogContent>
		</Dialog>
	</div>
</template>
