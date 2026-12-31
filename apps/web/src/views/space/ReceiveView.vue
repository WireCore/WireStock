<script setup lang="ts">
	import { computed, inject, nextTick, ref, watch } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { RouterLink, useRoute, useRouter } from 'vue-router';
	import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
	import { ArrowLeft, Check, ScanBarcode, Search } from '@lucide/vue';
	import {
		formatQuantity,
		inUnit,
		newMovementId,
		todayIso,
	} from '@wirestock/client';
	import {
		Alert,
		Button,
		confirm,
		DatePicker,
		Field,
		Input,
		Spinner,
		toast,
	} from '@wirecore/wirelayer-vue';
	import ReceiveLine from '../../components/orders/ReceiveLine.vue';
	import BarcodeScanner from '../../components/scan/BarcodeScanner.vue';
	import { lookupCodeQuery } from '../../lib/catalog';
	import { errorText } from '../../lib/errorText';
	import { gql, type GqlError } from '../../lib/graphql';
	import { useLeaveGuard } from '../../lib/leaveGuard';
	import { dayText } from '../../lib/lots';
	import {
		baseOf,
		lineFactor,
		openText,
		orderQuery,
		receiptKeys,
		receiveOrderMutation,
		typedAmount,
		typedQuantity,
		type OrderLine,
		type ReceiveLineForm,
		type ReceiveRow,
	} from '../../lib/orders';
	import { canBook, locationLabel } from '../../lib/stock';
	import { tellKept } from '../../lib/suppliers';
	import { spaceKey } from './context';

	/// Books in what arrived of an order: all lines or none.
	const { t, locale } = useI18n();
	const space = inject(spaceKey)!;
	const router = useRouter();
	const queryClient = useQueryClient();
	const orderId = String(useRoute().params.orderId);
	const toOrder = {
		name: 'space-order',
		params: { id: space.id, orderId },
	};
	const { data, error, isFetchedAfterMount } = useQuery({
		queryKey: ['orders', space.id, 'one', orderId],
		queryFn: () => gql(orderQuery, { spaceId: space.id, id: orderId }),
	});
	const order = computed(() => data.value?.order);
	const possible = computed(
		() =>
			canBook(space.role.value) &&
			!!order.value?.number &&
			order.value.status !== 'cancelled'
	);

	// Created once for the page, so a retry books once.
	const id = newMovementId();
	const today = todayIso(new Date());
	const deliveryNote = ref('');
	const receivedOn = ref<string | null>(today);
	const rows = ref<ReceiveRow[]>([]);

	/// What is open, in the unit it was ordered in when it is an even number.
	function rowOf(line: OrderLine): ReceiveRow {
		const factor = lineFactor(line);
		const units = factor && inUnit(line.open, factor);
		const open = units || Number(line.open);
		const expires = new Date();
		expires.setDate(expires.getDate() + (line.shelfLifeDays ?? 0));
		return {
			lineId: line.id,
			text: open && !line.gone ? typedAmount(open) : '',
			inUnit: !!units,
			locationId: space.locations.value.some(
				(l) => l.id === line.suggestedLocationId
			)
				? line.suggestedLocationId!
				: '',
			expiresOn: line.shelfLifeDays == null ? null : todayIso(expires),
			close: false,
		};
	}
	// Not from the cache: somebody may have booked since.
	watch(
		() => isFetchedAfterMount.value && order.value,
		(now) => {
			if (!now || rows.value.length) return;
			rows.value = now.lines.filter((l) => Number(l.open)).map(rowOf);
			before = typed();
		}
	);
	const lineOf = (row: ReceiveRow) =>
		order.value!.lines.find((l) => l.id === row.lineId)!;
	const done = computed(() =>
		(order.value?.lines ?? []).filter(
			(l) => !l.gone && !rows.value.some((r) => r.lineId === l.id)
		)
	);
	const show = (lines: OrderLine[]) =>
		rows.value.push(...lines.map((l) => rowOf(l)));
	/// Many go to one place: chosen for one, it is taken for all without any.
	function located(row: ReceiveRow) {
		for (const other of rows.value) other.locationId ||= row.locationId;
	}

	const forms = new Map<string, ReceiveLineForm>();
	const setForm = (lineId: string, form: unknown) =>
		form
			? forms.set(lineId, form as ReceiveLineForm)
			: forms.delete(lineId);

	const typed = () =>
		JSON.stringify([
			deliveryNote.value,
			receivedOn.value,
			rows.value,
			rows.value.flatMap(({ lineId }) => {
				const lot = forms.get(lineId)?.input();
				return lot?.lotCode || lot?.lotCodes ? [[lineId, lot]] : [];
			}),
		]);
	let before = '';
	const leaving = ref(false);
	useLeaveGuard(
		() => !leaving.value && !!rows.value.length && typed() !== before,
		() => ({
			title: t('catalog.unsavedTitle'),
			description: t('receipts.leaveText'),
			status: 'warn',
			confirmLabel: t('catalog.discard'),
			cancelLabel: t('suppliers.stay'),
		})
	);

	const locations = computed(() => [
		{ value: '', label: '–' },
		...space.locations.value.map((l) => ({
			value: l.id,
			label: locationLabel(l),
		})),
	]);
	const amount = (n: number, line: OrderLine) =>
		formatQuantity(n, line.baseUnit, locale.value);
	const arrived = computed(() =>
		rows.value.filter((r) => baseOf(r, lineOf(r)) !== 0)
	);
	/// What is still missing after this, unless it is not expected any more.
	const rests = computed(() =>
		rows.value.flatMap((row) => {
			const line = lineOf(row);
			const base = baseOf(row, line);
			const rest = Number(line.open) - (base ?? 0);
			return base === null || rest <= 0
				? []
				: [{ row, text: `${amount(rest, line)} ${line.name}` }];
		})
	);
	const remaining = computed(() => rests.value.filter((r) => !r.row.close));
	const closeAll = () => {
		for (const { row } of remaining.value) row.close = true;
	};

	const future = computed(
		() => !!receivedOn.value && receivedOn.value > today
	);
	const inputOf = (over: string[]) => ({
		id,
		deliveryNote: deliveryNote.value.trim() || null,
		// Today is what the space calls so.
		receivedOn: receivedOn.value === today ? null : receivedOn.value,
		lines: arrived.value.map((row) => ({
			lineId: row.lineId,
			open: lineOf(row).open,
			quantity: typedQuantity(row)!,
			inUnit: row.inUnit,
			over: over.includes(row.lineId),
			locationId: row.locationId,
			expiresOn: row.expiresOn,
			...forms.get(row.lineId)!.input(),
		})),
		closeLineIds: rests.value
			.filter((r) => r.row.close)
			.map((r) => r.row.lineId),
	});
	type Sent = { form: string; input: ReturnType<typeof inputOf> };
	/// Sent without an answer: it may be booked, and what is open may have
	/// changed by it, so the unchanged form sends the same again.
	let unanswered: Sent | undefined;
	const checked = ref(false);
	const problem = ref('');
	/// The open amounts after a refusal because they had changed.
	const changed = ref('');
	const save = useMutation({
		mutationFn: ({ input }: Sent) =>
			gql(receiveOrderMutation, {
				spaceId: space.id,
				id: orderId,
				input,
			}),
		onSuccess: async ({ receiveOrder }) => {
			leaving.value = true;
			tellKept(receiveOrder.keptSuppliers);
			toast({ type: 'success', title: t('receipts.done') });
			for (const queryKey of receiptKeys(space.id))
				void queryClient.invalidateQueries({ queryKey });
			await router.push(toOrder);
		},
		onError: async (e: GqlError, sent) => {
			unanswered = e.reason ? undefined : sent;
			const line = order.value!.lines.find((l) => l.id === e.lineId);
			if (e.reason === 'LOCATION_GONE')
				void queryClient.invalidateQueries({ queryKey: ['locations'] });
			if (e.reason && e.reason !== 'LOCATION_GONE')
				await queryClient.invalidateQueries({
					queryKey: ['orders', space.id],
				});
			if (line) {
				problem.value = t('receipts.refused', { name: line.name });
				const form = forms.get(line.id);
				await form?.refuse(e);
				await nextTick();
				form?.focus();
			} else if (e.reason === 'RECEIPT_OPEN_CHANGED')
				changed.value =
					order
						.value!.lines.filter((l) => Number(l.open))
						.map((l) => `${openText(l)} ${l.name}`)
						.join(', ') || t('receipts.nothingOpen');
			else problem.value = errorText(e);
		},
	});
	/// It is booked, with other content than the form has now.
	const stored = computed(() => {
		const receipt = save.error.value?.receipt;
		return (
			receipt &&
			[
				receipt.deliveryNote
					? t('receipts.note', { number: receipt.deliveryNote })
					: t('receipts.noNote'),
				t('receipts.arrivedOn', { date: dayText(receipt.receivedOn) }),
			].join(', ')
		);
	});

	async function submit() {
		if (save.isPending.value || stored.value) return;
		problem.value = changed.value = '';
		if (unanswered?.form === typed()) {
			save.mutate(unanswered);
			return;
		}
		checked.value = true;
		if (!arrived.value.length) {
			problem.value = t('receipts.nothing');
			return;
		}
		const wrong = arrived.value.filter(
			(r) => !forms.get(r.lineId)!.check()
		);
		if (wrong.length || future.value) {
			problem.value = wrong.length ? t('receipts.check') : '';
			forms.get(wrong[0]?.lineId ?? '')?.focus();
			return;
		}
		const over = arrived.value.flatMap((row) => {
			const line = lineOf(row);
			const base = baseOf(row, line)!;
			return base > Number(line.open)
				? [
						{
							id: line.id,
							text: t('receipts.overItem', {
								name: line.name,
								amount: amount(base, line),
								open: amount(Number(line.open), line),
							}),
						},
					]
				: [];
		});
		if (
			over.length &&
			!(await confirm({
				title: t('receipts.overTitle'),
				description: t('receipts.overText', {
					items: over.map((o) => o.text).join('; '),
				}),
				status: 'warn',
				confirmLabel: t('receipts.overYes'),
				cancelLabel: t('common.cancel'),
			}))
		)
			return;
		save.mutate({ form: typed(), input: inputOf(over.map((o) => o.id)) });
	}

	const code = ref('');
	const scanning = ref(false);
	const looking = ref(false);
	const heard = ref<{ text: string; status: 'info' | 'warn' }>();
	/// A code goes to its line and changes no amount.
	async function find(text: string) {
		const wanted = text.trim();
		if (!wanted) return;
		code.value = '';
		looking.value = true;
		try {
			const { lookupCode } = await gql(lookupCodeQuery, {
				spaceId: space.id,
				code: wanted,
			});
			const productId = (lookupCode.product ?? lookupCode.device?.product)
				?.id;
			const lines = order.value!.lines.filter(
				(l) => l.productId === productId && !l.gone
			);
			const line = lines.find((l) => Number(l.open)) ?? lines[0];
			heard.value = line
				? { status: 'info', text: t('receipts.found', line) }
				: {
						status: 'warn',
						text: t('receipts.notHere', { code: wanted }),
					};
			if (!line) return;
			if (!forms.has(line.id)) show([line]);
			await nextTick();
			forms.get(line.id)?.focus();
		} catch (e) {
			heard.value = { status: 'warn', text: errorText(e) };
		} finally {
			looking.value = false;
		}
	}
</script>

<template>
	<div class="ws-touch flex min-w-0 flex-col gap-6">
		<div>
			<Button as-child variant="text" size="sm"
				><RouterLink :to="toOrder" data-testid="receive-back"
					><ArrowLeft class="size-4" aria-hidden="true" />{{
						order?.number
							? t('orders.title', { number: order.number })
							: t('orders.one')
					}}</RouterLink
				></Button
			>
		</div>
		<Alert v-if="error" status="danger">{{ errorText(error) }}</Alert>
		<Alert
			v-if="order && !possible"
			status="info"
			data-testid="receive-not"
			>{{ t('errors.reasons.ORDER_NOT_PLACED') }}</Alert
		>
		<form
			v-else-if="order && isFetchedAfterMount"
			class="flex flex-col gap-6"
			novalidate
			@submit.prevent="submit"
		>
			<div class="flex flex-wrap items-baseline justify-between gap-3">
				<h2 class="text-lg font-semibold">{{ t('receipts.title') }}</h2>
				<span class="text-sm text-muted wrap-anywhere">{{
					order.supplier.name
				}}</span>
			</div>
			<div class="grid gap-3 sm:max-w-lg sm:grid-cols-2">
				<Field :label="t('receipts.deliveryNote')" optional
					><Input
						v-model="deliveryNote"
						maxlength="255"
						autocomplete="off"
						data-testid="receive-note"
				/></Field>
				<Field
					:label="t('receipts.receivedOn')"
					:error="future ? t('receipts.future') : undefined"
				>
					<DatePicker v-model="receivedOn" :locale="locale" />
				</Field>
			</div>
			<div class="flex flex-col gap-3 sm:max-w-lg">
				<div class="flex items-center gap-2">
					<!-- Hand scanners end with Enter: it finds, it never books. -->
					<Input
						v-model="code"
						type="search"
						class="min-w-0 flex-1"
						:leading-icon="Search"
						:placeholder="t('receipts.findHint')"
						:aria-label="t('receipts.find')"
						autocomplete="off"
						data-testid="receive-find"
						@keydown.enter.prevent="find(code)"
					/>
					<Button
						type="button"
						variant="outline"
						:leading-icon="ScanBarcode"
						:aria-expanded="scanning"
						data-testid="receive-scan"
						@click="scanning = !scanning"
						>{{
							t(scanning ? 'devices.scanClose' : 'devices.scan')
						}}</Button
					>
				</div>
				<BarcodeScanner v-if="scanning" @detected="find" />
				<Spinner
					v-if="looking"
					size="sm"
					:label="t('stock.searching')"
				/>
				<div aria-live="polite">
					<Alert
						v-if="heard"
						:status="heard.status"
						data-testid="receive-heard"
						>{{ heard.text }}</Alert
					>
				</div>
			</div>
			<p v-if="!rows.length" class="text-muted">
				{{ t('receipts.noneOpen') }}
			</p>
			<ul
				v-else
				class="flex flex-col border-t border-line"
				:aria-label="t('receipts.linesOf', { number: order.number })"
			>
				<ReceiveLine
					v-for="row in rows"
					:key="row.lineId"
					:ref="(form) => setForm(row.lineId, form)"
					:row="row"
					:space-id="space.id"
					:line="lineOf(row)"
					:locations="locations"
					:expiry="space.modules.value.includes('expiry')"
					:batches="space.modules.value.includes('batches')"
					:serials="space.modules.value.includes('serials')"
					:checked="checked"
					@located="located(row)"
					@without="submit"
				/>
			</ul>
			<div v-if="done.length">
				<Button
					type="button"
					variant="outline"
					size="sm"
					data-testid="receive-show-done"
					@click="show(done)"
					>{{ t('receipts.showDone', { n: done.length }) }}</Button
				>
			</div>
			<Alert
				v-if="remaining.length"
				status="info"
				data-testid="receive-remains"
				:title="
					t('receipts.remains', {
						items: remaining.map((r) => r.text).join(', '),
					})
				"
				>{{ t('receipts.remainsText') }}
				<template #actions>
					<Button
						type="button"
						variant="outline"
						size="sm"
						data-testid="receive-close-all"
						@click="closeAll"
						>{{ t('receipts.close') }}</Button
					>
				</template></Alert
			>
			<Alert
				v-if="stored"
				status="warn"
				:title="t('receipts.storedTitle')"
				data-testid="receive-stored"
				>{{ t('receipts.stored', { receipt: stored }) }}
				<template #actions>
					<Button as-child variant="outline" size="sm"
						><RouterLink
							:to="toOrder"
							@click.capture="leaving = true"
							>{{ t('receipts.toOrder') }}</RouterLink
						></Button
					>
				</template></Alert
			>
			<Alert
				v-else-if="changed"
				status="warn"
				:title="t('receipts.changedTitle')"
				data-testid="receive-changed"
				>{{ t('receipts.changed', { items: changed }) }}</Alert
			>
			<Alert
				v-else-if="problem"
				status="danger"
				data-testid="receive-problem"
				>{{ problem }}</Alert
			>
			<div class="flex flex-wrap items-center gap-2">
				<Button
					type="submit"
					:leading-icon="Check"
					:disabled="save.isPending.value || !!stored"
					data-testid="receive-submit"
					>{{ t('receipts.submit', arrived.length) }}</Button
				>
				<Button as-child variant="outline"
					><RouterLink :to="toOrder">{{
						t('common.cancel')
					}}</RouterLink></Button
				>
			</div>
		</form>
	</div>
</template>
