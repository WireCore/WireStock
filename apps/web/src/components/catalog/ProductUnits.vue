<script setup lang="ts">
	import { computed, nextTick, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useMutation } from '@tanstack/vue-query';
	import { X } from '@lucide/vue';
	import {
		formatQuantity,
		parseQuantity,
		toBaseQuantity,
		unitContent,
	} from '@wirestock/client';
	import {
		Alert,
		Button,
		confirm,
		Field,
		IconButton,
		Input,
		NativeSelect,
	} from '@wirecore/wirelayer-vue';
	import {
		DataTable,
		type DataTableColumn,
	} from '@wirecore/wirelayer-vue/data-table';
	import TabularNum from '../TabularNum.vue';
	import {
		addProductCodeMutation,
		addProductUnitMutation,
		removeProductUnitMutation,
		type ProductRow,
		type ProductUnitRow,
	} from '../../lib/catalog';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';

	const props = defineProps<{
		spaceId: string;
		productId: string;
		baseUnit: string;
		units: ProductUnitRow[];
		/// All codes of the product, those of its units included.
		codes: string[];
		canEdit: boolean;
	}>();
	const emit = defineEmits<{ changed: [product: Partial<ProductRow>] }>();
	const { t, locale } = useI18n();

	const root = ref<HTMLElement>();
	const name = ref('');
	const contains = ref('');
	/// The unit `contains` counts; empty: the base unit.
	const innerId = ref('');
	const code = ref('');
	const error = ref('');

	type Row = { id: string; name: string; content: string; codes: string[] };
	const rows = computed<Row[]>(() => {
		const taken = new Set(props.units.flatMap((u) => u.codes));
		return [
			{
				id: '',
				name: props.baseUnit,
				content: t('catalog.unitBase'),
				codes: props.codes.filter((c) => !taken.has(c)),
			},
			...props.units.map((u) => ({
				id: u.id,
				name: u.name,
				content: unitContent(
					u,
					props.units,
					props.baseUnit,
					locale.value
				),
				codes: u.codes,
			})),
		];
	});
	const columns = computed<DataTableColumn<Row>[]>(() => [
		{
			id: 'name',
			header: t('catalog.unit'),
			accessor: (r) => r.name,
			cellClass: 'font-semibold',
		},
		{ id: 'content', header: t('catalog.unitEquals') },
		{ id: 'codes', header: t('catalog.unitCode') },
		...(props.canEdit && props.units.length
			? [{ id: 'remove', header: '', align: 'end' as const }]
			: []),
	]);
	const rowId = (r: Row) => r.id || 'base';

	// One of the new unit in base units, null while it is not a valid amount.
	const factor = computed(() => {
		const q = parseQuantity(contains.value);
		if (q === null) return null;
		const inner = props.units.find((u) => u.id === innerId.value);
		return toBaseQuantity(q, inner?.factor ?? 1) || null;
	});

	function reset() {
		name.value = '';
		contains.value = '';
		innerId.value = '';
		code.value = '';
	}
	const add = useMutation({
		mutationFn: async () => {
			const { spaceId, productId } = props;
			const own = code.value.replace(/\s+/g, '');
			// A code the product already has cannot come with the new unit; it
			// moves to it afterwards.
			const moves = props.codes.includes(own);
			const known = new Set(props.units.map((u) => u.id));
			const { addProductUnit } = await gql(addProductUnitMutation, {
				spaceId,
				productId,
				input: {
					name: name.value.trim(),
					factor: String(factor.value),
					...(own && !moves && { code: own }),
				},
			});
			emit('changed', addProductUnit);
			const unit = addProductUnit.units.find((u) => !known.has(u.id));
			if (!moves || !unit) return;
			try {
				const { addProductCode } = await gql(addProductCodeMutation, {
					spaceId,
					id: productId,
					code: own,
					unitId: unit.id,
				});
				emit('changed', addProductCode);
			} catch {
				// The unit exists, so this is no failed add.
				error.value = t('catalog.unitCodeFailed', {
					name: unit.name,
					code: own,
				});
			}
		},
		onSuccess: reset,
		onError: (e) =>
			(error.value =
				(e as { code?: string }).code === 'VALIDATION'
					? t('catalog.unitRefused')
					: errorText(e)),
	});
	/// Whether the unit was added; if not, `error` says why.
	async function submit() {
		error.value = '';
		if (add.isPending.value) return false;
		if (!name.value.trim() || !factor.value) {
			error.value = t('catalog.unitInvalid');
			return false;
		}
		return add.mutateAsync().then(
			() => true,
			() => false
		);
	}
	const dirty = () => !!(name.value || contains.value || code.value);
	defineExpose({ submit, dirty, reset });

	const remove = useMutation({
		mutationFn: (unitId: string) =>
			gql(removeProductUnitMutation, {
				spaceId: props.spaceId,
				productId: props.productId,
				unitId,
			}),
		onMutate: () => (error.value = ''),
		onSuccess: async (d) => {
			emit('changed', d.removeProductUnit);
			await nextTick();
			// The focused button went with its row; the confirmation may still
			// be fading out with the focus in it.
			const at = document.activeElement;
			if (at === document.body || at?.closest('[role="alertdialog"]'))
				root.value?.querySelector('input')?.focus();
		},
		onError: (e) => (error.value = errorText(e)),
	});
	async function confirmRemove(row: Row) {
		const ok = await confirm({
			title: t('catalog.unitRemoveTitle', { name: row.name }),
			description: t('catalog.unitRemoveText'),
			status: 'danger',
			confirmLabel: t('catalog.delete'),
			cancelLabel: t('common.cancel'),
		});
		if (ok) remove.mutate(row.id);
	}
</script>

<template>
	<section
		ref="root"
		class="flex min-w-0 flex-col gap-3.5"
		:aria-label="t('catalog.units')"
		data-testid="product-units"
	>
		<h3 class="text-base font-semibold">{{ t('catalog.units') }}</h3>
		<DataTable
			:data="rows"
			:columns="columns"
			:caption="t('catalog.units')"
			:get-row-id="rowId"
		>
			<template #cell-content="{ row }">
				<span v-if="!row.id" class="text-muted">{{ row.content }}</span>
				<TabularNum v-else :text="row.content" />
			</template>
			<template #cell-codes="{ row }">
				<span class="font-mono text-[13px]">{{
					row.codes.join(', ')
				}}</span>
			</template>
			<template #cell-remove="{ row }">
				<IconButton
					v-if="row.id"
					type="button"
					variant="text"
					size="sm"
					:icon="X"
					:label="t('catalog.unitRemove', { name: row.name })"
					:disabled="remove.isPending.value"
					@click="confirmRemove(row)"
				/>
			</template>
		</DataTable>
		<Alert v-if="error" status="danger">{{ error }}</Alert>
		<!-- Inside the product's form: Enter adds the unit instead of saving. -->
		<div v-if="canEdit" class="flex flex-wrap items-end gap-2">
			<Field :label="t('catalog.unitNew')" class="min-w-36 flex-1"
				><Input
					v-model="name"
					maxlength="32"
					:placeholder="t('catalog.unitPlaceholder')"
					data-testid="unit-name"
					@keydown.enter.prevent="submit"
			/></Field>
			<Field :label="t('catalog.unitContains')" class="w-32"
				><Input
					v-model="contains"
					inputmode="decimal"
					:suffix="units.length ? undefined : baseUnit"
					data-testid="unit-contains"
					@keydown.enter.prevent="submit"
			/></Field>
			<Field v-if="units.length" :label="t('catalog.unit')" class="w-36"
				><NativeSelect
					v-model="innerId"
					data-testid="unit-inner"
					:items="rows.map((r) => ({ value: r.id, label: r.name }))"
			/></Field>
			<Field
				:label="t('catalog.unitCode')"
				optional
				class="min-w-36 flex-1"
				><Input
					v-model="code"
					mono
					data-testid="unit-code"
					@keydown.enter.prevent="submit"
			/></Field>
			<Button
				type="button"
				variant="outline"
				:disabled="add.isPending.value"
				data-testid="unit-add"
				@click="submit"
				>{{ t('catalog.unitAdd') }}</Button
			>
		</div>
		<p
			v-if="innerId && factor"
			class="text-sm text-muted"
			data-testid="unit-sum"
		>
			{{
				t('catalog.unitSum', {
					base: formatQuantity(factor, baseUnit, locale),
				})
			}}
		</p>
	</section>
</template>
