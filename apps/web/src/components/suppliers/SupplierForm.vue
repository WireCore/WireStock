<script setup lang="ts">
	import { computed, onMounted, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import {
		useInfiniteQuery,
		useMutation,
		useQueryClient,
	} from '@tanstack/vue-query';
	import { Plus, Trash2 } from '@lucide/vue';
	import {
		Alert,
		Button,
		confirm,
		Field,
		Input,
		NumberInput,
		toast,
	} from '@wirecore/wirelayer-vue';
	import { errorText } from '../../lib/errorText';
	import { gql, type GqlError } from '../../lib/graphql';
	import {
		createSupplierMutation,
		deleteSupplierMutation,
		SUPPLIER_KEYS,
		supplierCountQuery,
		supplierProductsQuery,
		updateSupplierMutation,
		type SupplierEntry,
		type SupplierRow,
	} from '../../lib/suppliers';
	import EntryDialog from './EntryDialog.vue';
	import EntryTable from './EntryTable.vue';

	const props = defineProps<{
		spaceId: string;
		/// None: a new one.
		supplier?: SupplierRow;
		/// Managers edit; everyone else only reads.
		canEdit: boolean;
		prices: boolean;
	}>();
	const emit = defineEmits<{ saved: [supplier: SupplierRow]; done: [] }>();
	const { t, locale } = useI18n();
	const queryClient = useQueryClient();

	/// As saved, to tell what was typed since; a CONFLICT replaces it.
	const saved = ref(props.supplier);
	const name = ref('');
	const customerNumber = ref('');
	const email = ref('');
	const leadTimeDays = ref<number | null>(null);
	function show() {
		const s = saved.value;
		name.value = s?.name ?? '';
		customerNumber.value = s?.customerNumber ?? '';
		email.value = s?.email ?? '';
		leadTimeDays.value = s?.leadTimeDays ?? null;
	}
	show();
	const assigning = ref<{ entry?: SupplierEntry }>();
	const dialog = ref<{ dirty: () => boolean }>();
	const dirty = () =>
		props.canEdit &&
		(name.value !== (saved.value?.name ?? '') ||
			customerNumber.value !== (saved.value?.customerNumber ?? '') ||
			email.value !== (saved.value?.email ?? '') ||
			leadTimeDays.value !== (saved.value?.leadTimeDays ?? null) ||
			!!dialog.value?.dirty());
	defineExpose({ dirty });

	const root = ref<HTMLFormElement>();
	// Opened below the list on narrow screens: bring it into view.
	onMounted(() => {
		root.value?.scrollIntoView?.({ block: 'nearest' });
		root.value?.querySelector<HTMLElement>('input:not(:disabled)')?.focus();
	});

	const nameMissing = ref(false);
	const conflict = ref(false);
	const failure = ref<GqlError>();
	const at = (reason: string) =>
		failure.value?.reason === reason ? errorText(failure.value) : undefined;
	const nameError = computed(() =>
		nameMissing.value ? t('stock.nameMissing') : at('SUPPLIER_TAKEN')
	);
	/// What no field shows.
	const error = computed(() =>
		failure.value && !at('SUPPLIER_TAKEN') && !at('EMAIL')
			? errorText(failure.value)
			: ''
	);
	const refresh = async () => {
		for (const key of SUPPLIER_KEYS)
			await queryClient.invalidateQueries({ queryKey: [key] });
	};
	async function onError(e: Error) {
		const { code, current } = e as GqlError;
		if (code !== 'CONFLICT' || !current) {
			failure.value = e as GqlError;
			return;
		}
		// Shows what is saved now; the next save goes against its revision.
		saved.value = { ...saved.value!, ...(current as Partial<SupplierRow>) };
		show();
		conflict.value = true;
		await refresh();
	}
	function clear() {
		nameMissing.value = conflict.value = false;
		failure.value = undefined;
	}

	const save = useMutation({
		mutationFn: async () => {
			const { spaceId } = props;
			const input = {
				name: name.value.trim(),
				customerNumber: customerNumber.value.trim() || null,
				email: email.value.trim() || null,
				leadTimeDays: leadTimeDays.value,
			};
			if (!saved.value)
				return (await gql(createSupplierMutation, { spaceId, input }))
					.createSupplier;
			const { id, revision } = saved.value;
			return (
				await gql(updateSupplierMutation, {
					spaceId,
					id,
					input: { ...input, revision },
				})
			).updateSupplier;
		},
		onSuccess: async (supplier) => {
			saved.value = supplier;
			show();
			toast({
				type: 'success',
				title: t('suppliers.saved', { name: supplier.name }),
			});
			await refresh();
			emit('saved', supplier);
		},
		onError,
	});
	function submit() {
		if (save.isPending.value) return;
		clear();
		nameMissing.value = !name.value.trim();
		if (!nameMissing.value) save.mutate();
	}
	const remove = useMutation({
		mutationFn: () =>
			gql(deleteSupplierMutation, {
				spaceId: props.spaceId,
				id: saved.value!.id,
				revision: saved.value!.revision,
			}),
		onSuccess: async () => {
			emit('done');
			await refresh();
		},
		onError,
	});
	async function confirmDelete() {
		clear();
		let n: number;
		try {
			const { supplier } = await gql(supplierCountQuery, {
				spaceId: props.spaceId,
				id: saved.value!.id,
			});
			n = supplier.productCount;
		} catch (e) {
			failure.value = e as GqlError;
			return;
		}
		const ok = await confirm({
			title: t('catalog.deleteTitle', { name: saved.value!.name }),
			description: t('suppliers.deleteText', n),
			status: 'danger',
			confirmLabel: t('catalog.delete'),
			cancelLabel: t('common.cancel'),
		});
		if (ok) remove.mutate();
	}

	const TAKE = 50;
	const {
		data,
		error: entriesError,
		hasNextPage,
		isFetchingNextPage,
		fetchNextPage,
	} = useInfiniteQuery({
		queryKey: computed(() => [
			'supplierProducts',
			props.spaceId,
			'of',
			saved.value?.id,
		]),
		queryFn: ({ pageParam }) =>
			gql(supplierProductsQuery, {
				spaceId: props.spaceId,
				supplierId: saved.value!.id,
				take: TAKE,
				skip: pageParam,
			}),
		initialPageParam: 0,
		getNextPageParam: (page, _, skip) =>
			page.supplierProducts.hasMore ? skip + TAKE : null,
		enabled: () => !!saved.value,
	});
	const entries = computed(() =>
		(data.value?.pages ?? []).flatMap((p) => p.supplierProducts.entries)
	);
</script>

<template>
	<form
		ref="root"
		class="ws-touch flex min-w-0 flex-col gap-6"
		:aria-label="
			saved ? t('catalog.edit', { name: saved.name }) : t('suppliers.new')
		"
		novalidate
		data-testid="supplier-form"
		@submit.prevent="submit"
	>
		<div class="flex flex-wrap items-center justify-between gap-3">
			<h3 class="text-base font-semibold wrap-anywhere">
				{{ saved?.name ?? t('suppliers.new') }}
			</h3>
			<Button
				v-if="canEdit && saved"
				type="button"
				variant="text"
				color="danger"
				size="sm"
				:leading-icon="Trash2"
				:disabled="remove.isPending.value"
				data-testid="supplier-delete"
				@click="confirmDelete"
				>{{ t('catalog.delete') }}</Button
			>
		</div>
		<Alert v-if="error" status="danger" data-testid="supplier-error">{{
			error
		}}</Alert>
		<Alert
			v-if="conflict"
			status="info"
			:title="t('suppliers.conflictTitle')"
			data-testid="supplier-conflict"
			>{{ t('catalog.conflict') }}</Alert
		>
		<div class="ws-half">
			<Field
				:label="t('stock.name')"
				:error="nameError"
				class="max-sm:col-span-2"
				><Input
					v-model="name"
					required
					maxlength="255"
					autocomplete="off"
					:disabled="!canEdit"
					data-testid="supplier-name"
			/></Field>
			<Field
				:label="t('suppliers.customerNumber')"
				optional
				class="max-sm:col-span-2"
				><Input
					v-model="customerNumber"
					maxlength="255"
					autocomplete="off"
					:disabled="!canEdit"
					data-testid="supplier-customer-number"
			/></Field>
			<Field
				:label="t('suppliers.email')"
				optional
				:error="at('EMAIL')"
				class="max-sm:col-span-2"
				><Input
					v-model="email"
					type="email"
					maxlength="255"
					autocomplete="off"
					:disabled="!canEdit"
					data-testid="supplier-email"
			/></Field>
			<Field
				:label="t('suppliers.usualLeadTime')"
				optional
				class="max-sm:col-span-2"
				><NumberInput
					v-model="leadTimeDays"
					:min="0"
					:max="365"
					:allow-negative="false"
					:allow-decimal="false"
					:suffix="t('catalog.days')"
					:locale="locale"
					:disabled="!canEdit"
					class="ws-num"
					:classes="{ button: 'max-sm:w-11' }"
					data-testid="supplier-lead-time"
			/></Field>
		</div>

		<section
			v-if="saved"
			class="flex min-w-0 flex-col gap-3.5"
			:aria-label="t('suppliers.products')"
			data-testid="supplier-products"
		>
			<h4 class="text-base font-semibold">
				{{ t('suppliers.products') }}
			</h4>
			<Alert v-if="entriesError" status="danger">{{
				errorText(entriesError)
			}}</Alert>
			<EntryTable
				v-if="entries.length"
				of="supplier"
				:entries="entries"
				:caption="t('suppliers.products')"
				:can-edit="canEdit"
				:prices="prices"
				@edit="(entry) => (assigning = { entry })"
			/>
			<p v-else-if="data" class="text-sm text-muted">
				{{ t('suppliers.productsNone') }}
			</p>
			<Button
				v-if="hasNextPage"
				type="button"
				variant="outline"
				class="self-center"
				:loading="isFetchingNextPage"
				data-testid="entries-more"
				@click="fetchNextPage()"
				>{{ t('suppliers.more') }}</Button
			>
			<Button
				v-if="canEdit"
				type="button"
				variant="outline"
				size="sm"
				class="self-start"
				:leading-icon="Plus"
				data-testid="assign"
				@click="assigning = {}"
				>{{ t('suppliers.assign') }}</Button
			>
		</section>
		<p v-else class="text-sm text-muted">
			{{ t('suppliers.saveFirst') }}
		</p>

		<div class="flex flex-wrap items-center gap-2">
			<Button
				v-if="canEdit"
				type="submit"
				:disabled="save.isPending.value"
				data-testid="supplier-save"
				>{{ t('common.save') }}</Button
			>
			<Button
				variant="outline"
				type="button"
				data-testid="supplier-close"
				@click="emit('done')"
				>{{ t(canEdit ? 'common.cancel' : 'common.close') }}</Button
			>
		</div>
	</form>
	<EntryDialog
		v-if="assigning && saved"
		ref="dialog"
		:space-id="spaceId"
		:supplier="saved"
		:product="assigning.entry?.product"
		:entry="assigning.entry"
		:prices="prices"
		@done="assigning = undefined"
		@cancel="assigning = undefined"
	/>
</template>
