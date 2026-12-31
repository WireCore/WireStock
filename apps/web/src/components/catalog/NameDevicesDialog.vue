<script setup lang="ts">
	import { computed, ref, useId, watch } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { Barcode } from '@lucide/vue';
	import { formatQuantity, newMovementId } from '@wirestock/client';
	import { useMutation, useQueryClient } from '@tanstack/vue-query';
	import {
		Alert,
		Button,
		Dialog,
		DialogContent,
		toast,
	} from '@wirecore/wirelayer-vue';
	import {
		MAX_SERIALS,
		placeText,
		sameCode,
		takenText,
		type DeviceList,
	} from '../../lib/devices';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import { bookMutation } from '../../lib/stock';
	import SerialNumbers from '../stock/SerialNumbers.vue';

	/// Gives devices that lie there without a serial number theirs. As many as
	/// are entered; the stock stays the same.
	const props = defineProps<{
		spaceId: string;
		product: { id: string; name: string; baseUnit: string };
		row: DeviceList['unnamed'][number];
	}>();
	const emit = defineEmits<{ done: []; cancel: [] }>();
	const { t, locale } = useI18n();
	const queryClient = useQueryClient();
	const formId = useId();
	// Created once per opened dialog and reused on retry.
	const movementId = newMovementId();

	const there = Math.floor(Number(props.row.quantity));
	const serials = ref<string[]>([]);
	const codes = computed(() =>
		serials.value.map((c) => c.trim()).filter(Boolean)
	);
	const taken = ref<string[]>([]);
	const error = ref('');
	const problem = ref('');
	watch(serials, () => (problem.value = ''));

	function submit() {
		const list = codes.value;
		problem.value = !list.length
			? t('devices.enterOne')
			: list.some((c, i) => list.findIndex((o) => sameCode(o, c)) !== i)
				? t('devices.twiceError')
				: list.length > there
					? t('devices.more', { n: list.length, all: there })
					: '';
		if (!problem.value && !name.isPending.value) name.mutate();
	}
	const name = useMutation({
		mutationFn: () =>
			gql(bookMutation, {
				input: {
					movementId,
					spaceId: props.spaceId,
					type: 'identify',
					productId: props.product.id,
					locationId: props.row.location.id,
					stockItemId: props.row.id,
					quantity: String(codes.value.length),
					lotCodes: codes.value,
				},
			}),
		onSuccess: async () => {
			toast({
				type: 'success',
				title: t('devices.named', codes.value.length),
			});
			for (const key of ['stock', 'movements', 'lots'])
				await queryClient.invalidateQueries({ queryKey: [key] });
			emit('done');
		},
		onError: async (e) => {
			const { reason, codes: inStock } = e as {
				reason?: string;
				codes?: string[];
			};
			taken.value = (reason === 'SERIAL_IN_STOCK' && inStock) || [];
			error.value = taken.value.length
				? t('devices.inStock', {
						list: await takenText(
							props.spaceId,
							props.product.id,
							taken.value
						),
					})
				: reason === 'NOT_ENOUGH'
					? t('devices.fewer')
					: errorText(e);
			void queryClient.invalidateQueries({ queryKey: ['stock'] });
		},
	});
</script>

<template>
	<Dialog :open="true" @update:open="(open) => !open && emit('cancel')">
		<DialogContent
			:title="t('devices.name')"
			:description="
				t('devices.nameText', {
					name: product.name,
					place: placeText(row, spaceId),
					quantity: formatQuantity(
						Number(row.quantity),
						product.baseUnit,
						locale
					),
				})
			"
			:icon="Barcode"
			size="lg"
			class="ws-touch"
			scroll-behavior="inside"
		>
			<form
				:id="formId"
				class="flex flex-col gap-4"
				novalidate
				@submit.prevent="submit"
			>
				<Alert
					v-if="error"
					status="danger"
					:title="t('stock.bookFailed')"
					>{{ error }}</Alert
				>
				<SerialNumbers
					v-model="serials"
					:count="Math.min(there, MAX_SERIALS)"
					:taken="taken"
					optional
					fixed
				/>
				<p v-if="problem" role="alert" class="text-sm text-danger">
					{{ problem }}
				</p>
			</form>
			<template #footer>
				<Button variant="outline" @click="emit('cancel')">{{
					t('common.cancel')
				}}</Button>
				<Button
					type="submit"
					:form="formId"
					:disabled="name.isPending.value"
					data-testid="name-submit"
					>{{ t('devices.name') }}</Button
				>
			</template>
		</DialogContent>
	</Dialog>
</template>
