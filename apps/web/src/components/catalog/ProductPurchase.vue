<script setup lang="ts">
	import { computed, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
	import { Plus } from '@lucide/vue';
	import { Alert, Button } from '@wirecore/wirelayer-vue';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import {
		setPreferredSupplierMutation,
		supplierProductsQuery,
		type SupplierEntry,
	} from '../../lib/suppliers';
	import EntryDialog from '../suppliers/EntryDialog.vue';
	import EntryTable from '../suppliers/EntryTable.vue';

	/// Where the product is bought.
	const props = defineProps<{
		spaceId: string;
		product: SupplierEntry['product'];
		canEdit: boolean;
		prices: boolean;
	}>();
	const { t } = useI18n();
	const queryClient = useQueryClient();

	const { data, error } = useQuery({
		queryKey: computed(() => [
			'supplierProducts',
			props.spaceId,
			'for',
			props.product.id,
		]),
		queryFn: () =>
			gql(supplierProductsQuery, {
				spaceId: props.spaceId,
				productId: props.product.id,
				// shortcut: 200 suppliers of one product, paging beyond that.
				take: 200,
			}),
	});
	const entries = computed(() => data.value?.supplierProducts.entries ?? []);
	const prefer = useMutation({
		mutationFn: (entry: SupplierEntry) =>
			gql(setPreferredSupplierMutation, {
				spaceId: props.spaceId,
				supplierId: entry.supplier.id,
				productId: props.product.id,
			}),
		onSettled: () =>
			queryClient.invalidateQueries({ queryKey: ['supplierProducts'] }),
	});
	const open = ref<{ entry?: SupplierEntry }>();
	const dialog = ref<{ dirty: () => boolean }>();
	defineExpose({ dirty: () => !!dialog.value?.dirty() });
	const problem = computed(() => prefer.error.value ?? error.value);
</script>

<template>
	<section
		class="flex min-w-0 flex-col gap-3.5"
		:aria-label="t('suppliers.purchase')"
		data-testid="product-purchase"
	>
		<h3 class="text-base font-semibold">{{ t('suppliers.purchase') }}</h3>
		<Alert v-if="problem" status="danger">{{ errorText(problem) }}</Alert>
		<EntryTable
			v-if="entries.length"
			of="product"
			:entries="entries"
			:caption="t('suppliers.purchase')"
			:can-edit="canEdit"
			:prices="prices"
			:busy="prefer.isPending.value"
			@edit="(entry) => (open = { entry })"
			@prefer="(entry) => prefer.mutate(entry)"
		/>
		<p v-else-if="data" class="text-sm text-muted">
			{{ t('suppliers.purchaseNone') }}
		</p>
		<Button
			v-if="canEdit"
			type="button"
			variant="outline"
			size="sm"
			class="self-start"
			:leading-icon="Plus"
			data-testid="assign-supplier"
			@click="open = {}"
			>{{ t('suppliers.assignSupplier') }}</Button
		>
	</section>
	<EntryDialog
		v-if="open"
		ref="dialog"
		:space-id="spaceId"
		:product="product"
		:supplier="open.entry?.supplier"
		:entry="open.entry"
		:prices="prices"
		@done="open = undefined"
		@cancel="open = undefined"
	/>
</template>
