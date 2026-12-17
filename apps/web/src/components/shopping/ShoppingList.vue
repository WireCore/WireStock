<script setup lang="ts">
	import { computed, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { parseQuantity } from '@wirestock/client';
	import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
	import {
		Alert,
		Button,
		Field,
		Input,
		NativeSelect,
	} from '@wirecore/wirelayer-vue';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import { newMovementId } from '../../lib/movementId';
	import {
		addShoppingItemMutation,
		checkShoppingItemMutation,
		clearCheckedShoppingItemsMutation,
		removeShoppingItemMutation,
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

	const props = defineProps<{
		spaceId: string;
		role: string;
		locations: LocationRow[];
	}>();
	const { t } = useI18n();
	const queryClient = useQueryClient();
	const editable = computed(() => canBook(props.role));

	const error = ref('');
	const name = ref('');
	const quantity = ref('');
	const productId = ref('');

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
						: { name: name.value }),
					...(q && { quantity: q }),
				},
			});
		},
		onSuccess: async () => {
			name.value = '';
			quantity.value = '';
			productId.value = '';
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
	const expiresOn = ref('');
	const receiveError = ref(false);

	function startCheck(row: ShoppingRow) {
		checking.value = row;
		movementId.value = newMovementId();
		receive.value = true;
		location.value = '';
		receiveQuantity.value = row.quantity ?? '';
		expiresOn.value = '';
		receiveError.value = false;
	}

	const check = useMutation({
		mutationFn: (input: Record<string, unknown>) =>
			gql(checkShoppingItemMutation, { input: input as never }),
		onSuccess: async () => {
			checking.value = null;
			error.value = '';
			await refresh();
			await queryClient.invalidateQueries({ queryKey: ['stock'] });
			await queryClient.invalidateQueries({ queryKey: ['movements'] });
		},
		onError: failed,
	});

	function submitCheck() {
		const row = checking.value!;
		if (!receive.value) return check.mutate({ id: row.id });
		const q = parseQuantity(receiveQuantity.value);
		if (q === null || Number(q) === 0 || !location.value) {
			receiveError.value = true;
			return;
		}
		check.mutate({
			id: row.id,
			receive: {
				movementId: movementId.value,
				locationId: location.value,
				quantity: q,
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
	const line = (r: ShoppingRow) =>
		r.quantity
			? `${r.name} (${r.quantity}${r.product ? ` ${r.product.baseUnit}` : ''})`
			: r.name;
</script>

<template>
	<div class="flex flex-col gap-3">
		<Alert v-if="error" status="danger">{{ error }}</Alert>
		<form
			v-if="editable"
			class="flex flex-wrap items-end gap-2"
			@submit.prevent="add.mutate()"
		>
			<Field :label="t('shopping.name')" class="min-w-40 flex-1">
				<Input
					v-model="name"
					required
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
			<NativeSelect
				v-if="products.length"
				v-model="productId"
				data-testid="shopping-product"
				:items="[
					{ value: '', label: t('shopping.noProduct') },
					...products.map((p) => ({ value: p.id, label: p.name })),
				]"
			/>
			<Button type="submit" :disabled="add.isPending.value">{{
				t('shopping.add')
			}}</Button>
		</form>

		<form
			v-if="checking"
			class="flex flex-col gap-3 rounded border p-3"
			role="dialog"
			data-testid="check-form"
			@submit.prevent="submitCheck"
		>
			<h2 class="text-lg font-semibold">{{ checking.name }}</h2>
			<label class="flex items-center gap-1">
				<input
					v-model="receive"
					type="checkbox"
					data-testid="check-receive"
				/>
				{{ t('shopping.receive') }}
			</label>
			<template v-if="receive">
				<Field :label="t('stock.location')">
					<NativeSelect
						v-model="location"
						data-testid="check-location"
						:items="locationItems"
					/>
				</Field>
				<Field :label="t('stock.quantity')">
					<Input
						v-model="receiveQuantity"
						inputmode="decimal"
						data-testid="check-quantity"
					/>
				</Field>
				<Field :label="t('stock.bestBefore')">
					<Input
						v-model="expiresOn"
						type="date"
						data-testid="check-expires-on"
					/>
				</Field>
				<p v-if="receiveError" role="alert" class="text-danger">
					{{ t('shopping.receiveInvalid') }}
				</p>
			</template>
			<div class="flex gap-2">
				<Button type="submit" :disabled="check.isPending.value">{{
					t('shopping.checkOff')
				}}</Button>
				<Button
					type="button"
					variant="secondary"
					@click="checking = null"
					>{{ t('common.cancel') }}</Button
				>
			</div>
		</form>

		<p v-if="data && !rows.length">{{ t('shopping.none') }}</p>
		<ul class="flex flex-col divide-y">
			<li
				v-for="row in open"
				:key="row.id"
				class="flex flex-wrap items-center gap-2 py-2"
				data-testid="shopping-item"
			>
				<span class="min-w-40 flex-1 font-semibold">{{
					line(row)
				}}</span>
				<template v-if="editable">
					<Button
						size="sm"
						data-testid="check-off"
						@click="startCheck(row)"
						>{{ t('shopping.checkOff') }}</Button
					>
					<Button
						size="sm"
						variant="secondary"
						@click="remove(row.id)"
						>{{ t('shopping.remove') }}</Button
					>
				</template>
			</li>
		</ul>
		<template v-if="done.length">
			<div class="flex items-center justify-between">
				<h2 class="font-semibold">{{ t('shopping.checked') }}</h2>
				<Button
					v-if="editable"
					size="sm"
					variant="secondary"
					data-testid="clear-checked"
					@click="clear()"
					>{{ t('shopping.clear') }}</Button
				>
			</div>
			<ul class="flex flex-col divide-y opacity-70">
				<li
					v-for="row in done"
					:key="row.id"
					class="flex flex-wrap items-center gap-2 py-2"
				>
					<span class="min-w-40 flex-1 line-through">{{
						line(row)
					}}</span>
					<Button
						v-if="editable"
						size="sm"
						variant="secondary"
						@click="uncheck(row.id)"
						>{{ t('shopping.uncheck') }}</Button
					>
				</li>
			</ul>
		</template>
	</div>
</template>
