<script setup lang="ts">
	import { computed, ref, watch } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { RouterLink } from 'vue-router';
	import {
		Check,
		ChevronDown,
		ChevronUp,
		Plus,
		ShoppingCart,
		X,
	} from '@lucide/vue';
	import {
		formatQuantity,
		newMovementId,
		parseQuantity,
	} from '@wirestock/client';
	import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
	import {
		Alert,
		Badge,
		Button,
		Card,
		DatePicker,
		EmptyState,
		Field,
		IconButton,
		Input,
		NativeSelect,
		Switch,
	} from '@wirecore/wirelayer-vue';
	import { errorText } from '../../lib/errorText';
	import LotError from '../stock/LotError.vue';
	import LotFields from '../stock/LotFields.vue';
	import TabularNum from '../TabularNum.vue';
	import ReorderTable from './ReorderTable.vue';
	import { gql } from '../../lib/graphql';
	import { useLotEntry } from '../../lib/lotEntry';
	import {
		addShoppingItemMutation,
		checkShoppingItemMutation,
		clearCheckedShoppingItemsMutation,
		removeShoppingItemMutation,
		SHOPPING_UNITS,
		shoppingListQuery,
		uncheckShoppingItemMutation,
		type ShoppingRow,
	} from '../../lib/shopping';
	import {
		canBook,
		locationLabel,
		productsQuery,
		type LocationRow,
	} from '../../lib/stock';
	import { tellKept } from '../../lib/suppliers';
	import { defaultLocation, useEntryUnit } from '../../lib/units';

	const props = defineProps<{
		spaceId: string;
		role: string;
		locations: LocationRow[];
		spaceName?: string;
		/// The space has the module `units`: a receipt can be in a unit.
		units?: boolean;
		/// The space has the module `minStock`.
		minStock?: boolean;
		/// The modules `batches` and `serials`: new ones can come in.
		batches?: boolean;
		serials?: boolean;
		/// The module `orders`: a batch can say who it came from.
		orders?: boolean;
	}>();
	const { t, locale } = useI18n();
	const queryClient = useQueryClient();
	const editable = computed(() => canBook(props.role));

	const error = ref('');
	const name = ref('');
	const quantity = ref('');
	const productId = ref('');
	const unit = ref('');
	const showDone = ref(true);

	const { data } = useQuery({
		queryKey: computed(() => ['shopping', props.spaceId]),
		queryFn: () =>
			gql(shoppingListQuery, {
				spaceId: props.spaceId,
				includeChecked: true,
			}),
	});
	const rows = computed(() => data.value?.shoppingList ?? []);
	const open = computed(() => rows.value.filter((r) => !r.checkedAt));
	const done = computed(() => rows.value.filter((r) => r.checkedAt));

	const { data: found } = useQuery({
		queryKey: computed(() => ['products', props.spaceId, name.value]),
		queryFn: () =>
			gql(productsQuery, {
				spaceId: props.spaceId,
				search: name.value,
			}),
		enabled: computed(() => editable.value && !!name.value.trim()),
	});
	const products = computed(() => found.value?.products ?? []);

	const refresh = () =>
		queryClient.invalidateQueries({
			queryKey: ['shopping', props.spaceId],
		});
	const failed = (e: unknown) => (error.value = errorText(e));

	const add = useMutation({
		mutationFn: () => {
			const q = quantity.value.trim()
				? parseQuantity(quantity.value)
				: null;
			if (quantity.value.trim() && (q === null || Number(q) === 0))
				throw Object.assign(new Error('quantity'), {
					code: 'VALIDATION',
				});
			return gql(addShoppingItemMutation, {
				input: {
					id: newMovementId(),
					spaceId: props.spaceId,
					...(productId.value
						? { productId: productId.value }
						: {
								name: name.value,
								...(unit.value && { unit: unit.value }),
							}),
					...(q && { quantity: q }),
				},
			});
		},
		onSuccess: async () => {
			name.value = '';
			quantity.value = '';
			productId.value = '';
			unit.value = '';
			error.value = '';
			await refresh();
		},
		onError: failed,
	});

	const simple = useMutation({
		mutationFn: (run: () => Promise<unknown>) => run(),
		onSuccess: refresh,
		onError: failed,
	});
	const uncheck = (id: string) =>
		simple.mutate(() => gql(uncheckShoppingItemMutation, { id }));
	const remove = (id: string) =>
		simple.mutate(() => gql(removeShoppingItemMutation, { id }));
	const clear = () =>
		simple.mutate(() =>
			gql(clearCheckedShoppingItemsMutation, { spaceId: props.spaceId })
		);

	// The item being checked off, with the form for the receipt.
	const checking = ref<ShoppingRow | null>(null);
	// Created once per opened form, so a retry books once.
	const movementId = ref('');
	const receive = ref(true);
	const location = ref('');
	const receiveQuantity = ref('');
	const expiresOn = ref<string | null>(null);
	const receiveError = ref(false);
	const entry = useEntryUnit(
		() => checking.value?.product,
		() => props.units
	);
	const { unitId } = entry;
	const lot = useLotEntry({
		spaceId: props.spaceId,
		product: () => checking.value?.product,
		batches: () => props.batches,
		serials: () => props.serials,
		orders: () => props.orders,
		expiresOn,
		count: () => {
			const q = parseQuantity(receiveQuantity.value);
			return q === null ? null : entry.toBase(Number(q));
		},
		setCount: (n) => {
			unitId.value = '';
			receiveQuantity.value = String(n);
		},
	});
	/// Why the receipt was refused; beside the form, which keeps what was typed.
	const refusal = ref('');
	// Typed form ("1,5" in German); no grouping, which would parse as decimals.
	const typedForm = (n: number | null) =>
		n === null
			? ''
			: new Intl.NumberFormat(locale.value, {
					useGrouping: false,
					maximumFractionDigits: 3,
				}).format(n);
	// The line's amount is in base units; until something is typed it follows
	// the unit.
	let filled = '';
	watch(unitId, () => {
		const row = checking.value;
		if (!row?.quantity || receiveQuantity.value !== filled) return;
		filled = receiveQuantity.value = typedForm(
			entry.fromBase(Number(row.quantity))
		);
	});
	const unitSum = computed(() => {
		const q = parseQuantity(receiveQuantity.value);
		return entry.sum(q === null ? null : Number(q));
	});

	// Removed or checked off elsewhere: nothing left to check off here.
	watch(open, (rows) => {
		if (checking.value && !rows.some((r) => r.id === checking.value!.id))
			checking.value = null;
	});

	function startCheck(row: ShoppingRow) {
		lot.reset();
		refusal.value = '';
		checking.value = row;
		movementId.value = newMovementId();
		receive.value = true;
		location.value = '';
		unitId.value = '';
		filled = receiveQuantity.value = typedForm(
			row.quantity ? Number(row.quantity) : null
		);
		expiresOn.value = null;
		receiveError.value = false;
		if (props.minStock && row.product) void presetLocation(row);
	}
	async function presetLocation(row: ShoppingRow) {
		const id = await defaultLocation(
			queryClient,
			props.spaceId,
			row.product!.id,
			props.locations
		);
		if (checking.value?.id === row.id && !location.value)
			location.value = id;
	}

	const check = useMutation({
		mutationFn: (input: Record<string, unknown>) =>
			gql(checkShoppingItemMutation, { input: input as never }),
		onSuccess: async ({ checkShoppingItem }) => {
			tellKept(checkShoppingItem.keptSuppliers);
			checking.value = null;
			error.value = '';
			await refresh();
			await queryClient.invalidateQueries({ queryKey: ['stock'] });
			await queryClient.invalidateQueries({ queryKey: ['movements'] });
			await queryClient.invalidateQueries({ queryKey: ['lots'] });
		},
		onError: async (e) => (refusal.value = await lot.refuse(e)),
	});

	function submitCheck() {
		const row = checking.value!;
		receiveError.value = false;
		if (!receive.value) return check.mutate({ id: row.id });
		const q = parseQuantity(receiveQuantity.value);
		const lotOk = lot.check();
		receiveError.value = q === null || Number(q) === 0 || !location.value;
		if (receiveError.value || !lotOk) return;
		check.mutate({
			id: row.id,
			receive: {
				movementId: movementId.value,
				locationId: location.value,
				quantity: q,
				...entry.input.value,
				...lot.input(),
				...(expiresOn.value && { expiresOn: expiresOn.value }),
			},
		});
	}

	const locationItems = computed(() => [
		{ value: '', label: '–' },
		...props.locations.map((l) => ({
			value: l.id,
			label: locationLabel(l),
		})),
	]);
	const unitOf = (r: ShoppingRow) => r.product?.baseUnit ?? r.unit ?? '';
	// "1,5 kg", or just "2" for a line without a unit.
	const amount = (r: ShoppingRow) =>
		r.quantity
			? formatQuantity(Number(r.quantity), unitOf(r), locale.value).trim()
			: '';
	const automatic = (r: ShoppingRow) => !!r.source && r.source !== 'manual';
	/// Why an automatic line is on the list, and what is on its way.
	const about = (r: ShoppingRow) =>
		[
			reason(r),
			r.onOrder &&
				t('orders.onOrder', {
					amount: formatQuantity(
						Number(r.onOrder),
						unitOf(r),
						locale.value
					),
				}),
			r.clientName && t('history.via', { client: r.clientName }),
		]
			.filter(Boolean)
			.join(', ');
	function reason(r: ShoppingRow) {
		if (r.source === 'almostEmpty') return t('shopping.almostEmpty');
		if (r.source !== 'minStock' || r.minQuantity == null) return '';
		const have = Number(r.onHand);
		const min = Number(r.minQuantity);
		return have > 0
			? t('shopping.low', {
					have: formatQuantity(have, unitOf(r), locale.value),
					min: formatQuantity(min, '', locale.value).trim(),
				})
			: t('shopping.lowEmpty', {
					min: formatQuantity(min, unitOf(r), locale.value),
				});
	}
</script>

<template>
	<div class="ws-touch flex flex-col gap-6">
		<Alert v-if="error" status="danger">{{ error }}</Alert>
		<form
			v-if="editable"
			class="flex flex-wrap items-end gap-3"
			@submit.prevent="add.mutate()"
		>
			<Field
				:label="t('shopping.name')"
				class="min-w-40 flex-[1_1_13rem]"
			>
				<Input
					v-model="name"
					required
					:placeholder="t('shopping.namePlaceholder')"
					data-testid="shopping-name"
					@update:model-value="productId = ''"
				/>
			</Field>
			<Field :label="t('shopping.quantity')" class="w-28">
				<Input
					v-model="quantity"
					inputmode="decimal"
					data-testid="shopping-quantity"
				/>
			</Field>
			<!-- A catalog product brings its own unit. -->
			<Field v-if="!productId" :label="t('shopping.unit')" class="w-36">
				<NativeSelect
					v-model="unit"
					data-testid="shopping-unit"
					:items="[
						{ value: '', label: t('shopping.noUnit') },
						...SHOPPING_UNITS.map((u) => ({ value: u, label: u })),
					]"
				/>
			</Field>
			<NativeSelect
				v-if="products.length"
				v-model="productId"
				:aria-label="t('shopping.noProduct')"
				data-testid="shopping-product"
				:items="[
					{ value: '', label: t('shopping.noProduct') },
					...products.map((p) => ({ value: p.id, label: p.name })),
				]"
			/>
			<Button
				type="submit"
				:leading-icon="Plus"
				:disabled="add.isPending.value"
				>{{ t('shopping.add') }}</Button
			>
		</form>

		<ReorderTable
			v-if="minStock && data"
			:space-id="spaceId"
			:space-name="spaceName ?? ''"
			:editable="editable"
			:units="!!units"
			:open="open"
			:locations="locations"
		/>
		<div v-if="data" :class="{ 'ws-two': rows.length || minStock }">
			<EmptyState
				v-if="!rows.length"
				variant="dashed"
				:icon="ShoppingCart"
				:heading-level="2"
				:title="t('shopping.none')"
				:description="editable ? t('shopping.emptyText') : undefined"
			/>
			<div v-else class="flex min-w-0 flex-col gap-6">
				<ul v-if="open.length" class="ws-list">
					<li
						v-for="row in open"
						:key="row.id"
						class="flex min-h-14 items-center gap-3 py-2"
						:class="{ 'max-sm:flex-wrap': automatic(row) }"
						data-testid="shopping-item"
					>
						<!-- On phones an automatic line takes two rows. -->
						<span
							class="flex min-w-0 flex-1 flex-col"
							:class="{ 'max-sm:basis-full': automatic(row) }"
						>
							<span class="font-semibold">{{ row.name }}</span>
							<TabularNum
								v-if="about(row)"
								class="text-[13px] text-muted"
								data-testid="shopping-about"
								:text="about(row)"
							/>
						</span>
						{{ ' ' }}
						<Badge v-if="automatic(row)" variant="info">{{
							t('shopping.auto')
						}}</Badge>
						<TabularNum
							class="text-muted"
							:class="{ 'max-sm:flex-1': automatic(row) }"
							:text="amount(row)"
						/>
						<template v-if="editable">
							<Button
								size="sm"
								:variant="
									checking?.id === row.id
										? undefined
										: 'outline'
								"
								:leading-icon="Check"
								data-testid="check-off"
								@click="startCheck(row)"
								>{{ t('shopping.checkOff') }}</Button
							>
							<IconButton
								:icon="X"
								variant="text"
								size="sm"
								:label="
									t('shopping.removeItem', { name: row.name })
								"
								@click="remove(row.id)"
							/>
						</template>
					</li>
				</ul>
				<section v-if="done.length" class="flex flex-col gap-1">
					<div
						class="flex flex-wrap items-center justify-between gap-3"
					>
						<h2 class="text-base font-semibold">
							<Button
								variant="text"
								size="sm"
								:trailing-icon="
									showDone ? ChevronUp : ChevronDown
								"
								:aria-expanded="showDone"
								data-testid="toggle-checked"
								@click="showDone = !showDone"
								>{{ t('shopping.checked') }}</Button
							>
						</h2>
						<Button
							v-if="editable"
							size="sm"
							variant="text"
							data-testid="clear-checked"
							@click="clear()"
							>{{ t('shopping.clear') }}</Button
						>
					</div>
					<ul v-if="showDone" class="ws-list">
						<li
							v-for="row in done"
							:key="row.id"
							class="flex min-h-14 items-center gap-3 py-2"
						>
							<Check
								class="size-4 text-muted"
								aria-hidden="true"
							/>
							<span
								class="min-w-0 flex-1 text-muted line-through"
								>{{ row.name }}</span
							>
							{{ ' ' }}
							<TabularNum
								class="text-muted"
								:text="amount(row)"
							/>
							<Button
								v-if="editable"
								size="sm"
								variant="text"
								@click="uncheck(row.id)"
								>{{ t('shopping.uncheck') }}</Button
							>
						</li>
					</ul>
				</section>
			</div>

			<div
				v-if="checking || minStock"
				class="flex min-w-0 flex-col gap-6 self-start"
			>
				<form
					v-if="checking"
					:aria-label="
						t('shopping.checkTitle', { name: checking.name })
					"
					data-testid="check-form"
					@submit.prevent="submitCheck"
				>
					<Card
						:title="
							t('shopping.checkTitle', { name: checking.name })
						"
						title-tag="h2"
					>
						<div class="flex flex-col gap-4">
							<Switch
								v-model:checked="receive"
								:description="t('shopping.receiveHint')"
								data-testid="check-receive"
								>{{ t('shopping.receive') }}</Switch
							>
							<LotError
								v-if="refusal"
								:entry="lot"
								:title="t('stock.bookFailed')"
								@solved="(left) => (refusal = left)"
								@without="submitCheck"
								>{{ refusal }}</LotError
							>
							<template v-if="receive">
								<Field :label="t('stock.location')">
									<NativeSelect
										v-model="location"
										data-testid="check-location"
										:items="locationItems"
									/>
								</Field>
								<div class="flex items-start gap-3">
									<Field
										:label="t('stock.quantity')"
										:helper-text="unitSum || undefined"
										class="min-w-0 flex-1"
									>
										<Input
											v-model="receiveQuantity"
											inputmode="decimal"
											:suffix="
												entry.units.value.length
													? undefined
													: unitOf(checking) ||
														undefined
											"
											data-testid="check-quantity"
										/>
									</Field>
									<Field
										v-if="entry.units.value.length"
										:label="t('stock.unit')"
										class="w-36 shrink-0"
									>
										<NativeSelect
											v-model="unitId"
											data-testid="check-unit"
											:items="entry.items.value"
										/>
									</Field>
								</div>
								<LotFields :entry="lot" leave-out />
								<Field
									:label="t('stock.bestBefore')"
									:helper-text="
										lot.dateOf
											? t('lots.dateTaken', {
													code: lot.dateOf,
												})
											: undefined
									"
								>
									<DatePicker
										:model-value="expiresOn"
										:locale="locale"
										clearable
										@update:model-value="lot.setExpiresOn"
									/>
								</Field>
								<p
									v-if="receiveError"
									role="alert"
									class="text-danger"
								>
									{{ t('shopping.receiveInvalid') }}
								</p>
							</template>
						</div>
						<template #footer>
							<div class="flex flex-wrap gap-2">
								<Button
									type="submit"
									:leading-icon="Check"
									:disabled="check.isPending.value"
									>{{ t('shopping.checkOff') }}</Button
								>
								<Button
									type="button"
									variant="outline"
									@click="checking = null"
									>{{ t('common.cancel') }}</Button
								>
							</div>
						</template>
					</Card>
				</form>
				<Card
					v-if="minStock"
					:title="t('shopping.autoTitle')"
					title-tag="h2"
					data-testid="auto-box"
				>
					<div class="flex flex-col gap-3.5">
						<dl class="flex flex-col gap-3.5">
							<div>
								<dt class="font-semibold">
									{{ t('shopping.autoMin') }}
								</dt>
								<dd class="text-sm text-muted">
									{{ t('shopping.autoMinText') }}
								</dd>
							</div>
							<div>
								<dt class="font-semibold">
									{{ t('shopping.autoEmpty') }}
								</dt>
								<dd class="text-sm text-muted">
									{{ t('shopping.autoEmptyText') }}
								</dd>
							</div>
						</dl>
						<p class="text-[13px] text-muted">
							{{ t('shopping.autoEnds') }}
						</p>
						<!-- as-child renders no icon prop, so the link has none. -->
						<Button
							v-if="role === 'manager'"
							as-child
							variant="outline"
							class="self-start"
							><RouterLink
								:to="{
									name: 'space-settings',
									params: { id: spaceId },
								}"
								data-testid="auto-settings"
								>{{ t('shopping.autoSettings') }}</RouterLink
							></Button
						>
					</div>
				</Card>
			</div>
		</div>
	</div>
</template>
