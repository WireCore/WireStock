<script setup lang="ts">
	import { ref, useId } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useMutation, useQueryClient } from '@tanstack/vue-query';
	import { Move } from '@lucide/vue';
	import { newMovementId } from '@wirestock/client';
	import {
		Alert,
		Button,
		Dialog,
		DialogContent,
		Field,
		NativeSelect,
		toast,
	} from '@wirecore/wirelayer-vue';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import {
		locationLabel,
		moveStockMutation,
		type LocationRow,
	} from '../../lib/stock';

	const props = defineProps<{
		spaceId: string;
		stockItemIds: string[];
		locations: LocationRow[];
	}>();
	const emit = defineEmits<{ done: []; cancel: [] }>();
	const { t } = useI18n();
	const queryClient = useQueryClient();
	const formId = useId();

	// Created once per opened dialog and reused on retry.
	const items = props.stockItemIds.map((stockItemId) => ({
		movementId: newMovementId(),
		stockItemId,
	}));
	const target = ref('');

	const move = useMutation({
		mutationFn: () =>
			gql(moveStockMutation, {
				input: {
					spaceId: props.spaceId,
					toLocationId: target.value,
					items,
				},
			}),
		onSuccess: async ({ moveStock }) => {
			const moved = moveStock.movements.length;
			const skipped = moveStock.skippedStockItemIds.length;
			toast({
				type: moved ? 'success' : 'info',
				title: t('bulk.moved', moved),
				...(skipped && { description: t('bulk.skipped', skipped) }),
			});
			await queryClient.invalidateQueries({ queryKey: ['stock'] });
			await queryClient.invalidateQueries({ queryKey: ['movements'] });
			emit('done');
		},
	});
</script>

<template>
	<Dialog :open="true" @update:open="(open) => !open && emit('cancel')">
		<DialogContent
			:title="t('bulk.moveTitle', items.length)"
			:description="t('bulk.moveText')"
			:icon="Move"
			size="lg"
			class="ws-touch"
		>
			<form
				:id="formId"
				class="flex flex-col gap-4"
				@submit.prevent="target && move.mutate()"
			>
				<Alert
					v-if="move.error.value"
					status="danger"
					:title="t('locations.moveFailed')"
					>{{ errorText(move.error.value) }}</Alert
				>
				<Field :label="t('stock.toLocation')">
					<NativeSelect
						v-model="target"
						data-testid="bulk-target"
						data-autofocus
						:items="[
							{ value: '', label: '–' },
							...locations.map((l) => ({
								value: l.id,
								label: locationLabel(l),
							})),
						]"
					/>
				</Field>
			</form>
			<template #footer>
				<Button variant="outline" @click="emit('cancel')">{{
					t('common.cancel')
				}}</Button>
				<Button
					type="submit"
					:form="formId"
					:disabled="!target || move.isPending.value"
					data-testid="bulk-move"
					>{{ t('stock.move') }}</Button
				>
			</template>
		</DialogContent>
	</Dialog>
</template>
