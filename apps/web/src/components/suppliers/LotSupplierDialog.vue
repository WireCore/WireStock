<script setup lang="ts">
	import { computed, ref, useId } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
	import { Truck } from '@lucide/vue';
	import {
		Alert,
		Button,
		Dialog,
		DialogContent,
		Field,
		NativeSelect,
	} from '@wirecore/wirelayer-vue';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import {
		setLotSupplierMutation,
		suppliersQuery,
	} from '../../lib/suppliers';

	/// Corrects who a batch or a device came from.
	const props = defineProps<{
		spaceId: string;
		lot: {
			id: string;
			code: string;
			supplier?: { id: string; name: string } | null;
		};
	}>();
	const emit = defineEmits<{ done: [] }>();
	const { t } = useI18n();
	const queryClient = useQueryClient();
	const formId = useId();
	const chosen = ref(props.lot.supplier?.id ?? '');

	/// shortcut: the first 200 by name, a search once catalogs have more.
	const { data, error: loadError } = useQuery({
		queryKey: ['suppliers', props.spaceId, 'choose'],
		queryFn: () =>
			gql(suppliersQuery, { spaceId: props.spaceId, take: 200 }),
	});
	const items = computed(() => {
		const all = data.value?.suppliers.suppliers ?? [];
		// The present one may be deleted.
		const now = all.some((s) => s.id === props.lot.supplier?.id)
			? null
			: props.lot.supplier;
		return [
			{ value: '', label: t('suppliers.none') },
			...[...(now ? [now] : []), ...all].map((s) => ({
				value: s.id,
				label: s.name,
			})),
		];
	});

	const save = useMutation({
		mutationFn: () =>
			gql(setLotSupplierMutation, {
				spaceId: props.spaceId,
				lotId: props.lot.id,
				supplierId: chosen.value || null,
			}),
		onSuccess: async () => {
			emit('done');
			for (const key of ['movements', 'lots', 'stock'])
				await queryClient.invalidateQueries({ queryKey: [key] });
		},
		onError: () =>
			queryClient.invalidateQueries({ queryKey: ['suppliers'] }),
	});
	function submit() {
		if (chosen.value === (props.lot.supplier?.id ?? '')) emit('done');
		else save.mutate();
	}
	const error = computed(() => save.error.value ?? loadError.value);
</script>

<template>
	<Dialog :open="true" @update:open="(open) => !open && emit('done')">
		<DialogContent
			:title="t('suppliers.ofLot', { code: lot.code })"
			:description="t('suppliers.ofLotText')"
			:icon="Truck"
			class="ws-touch"
		>
			<form
				:id="formId"
				class="flex flex-col gap-4"
				data-testid="lot-supplier-form"
				@submit.prevent="submit"
			>
				<Alert v-if="error" status="danger">{{
					errorText(error)
				}}</Alert>
				<Field :label="t('suppliers.one')"
					><NativeSelect
						v-model="chosen"
						:items="items"
						data-testid="lot-supplier"
				/></Field>
			</form>
			<template #footer>
				<Button variant="outline" @click="emit('done')">{{
					t('common.cancel')
				}}</Button>
				<Button
					type="submit"
					:form="formId"
					:disabled="save.isPending.value"
					data-testid="lot-supplier-save"
					>{{ t('common.save') }}</Button
				>
			</template>
		</DialogContent>
	</Dialog>
</template>
