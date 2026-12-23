<script setup lang="ts">
	import { computed, ref, useId } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
	import { Move } from '@lucide/vue';
	import { newMovementId } from '@wirestock/client';
	import {
		Alert,
		Button,
		Dialog,
		DialogContent,
		Field,
		Input,
		NativeSelect,
	} from '@wirecore/wirelayer-vue';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import {
		locationLabel,
		moveLocationMutation,
		stockQuery,
		type LocationRow,
	} from '../../lib/stock';

	const props = defineProps<{
		spaceId: string;
		locations: LocationRow[];
		/// The movable location that moves with its content.
		container: LocationRow;
	}>();
	const emit = defineEmits<{ done: [] }>();
	const { t } = useI18n();
	const queryClient = useQueryClient();
	const formId = useId();

	// Created once per opened dialog and reused on retry.
	const movementId = newMovementId();
	const from = props.container.parent?.id ?? '';
	const target = ref(from);
	const error = ref('');

	const fromLabel = computed(() => {
		const l = props.locations.find((l) => l.id === from);
		return l ? locationLabel(l) : t('locations.topLevel');
	});
	// Not into itself or below itself.
	const targets = computed(() => [
		{ value: '', label: t('locations.topLevel') },
		...props.locations
			.filter(
				(l) =>
					l.id !== props.container.id &&
					!l.path?.some((p) => p.id === props.container.id)
			)
			.map((l) => ({ value: l.id, label: locationLabel(l) })),
	]);

	// The stock inside it (with sub-locations) moves along; counted as
	// distinct products.
	const { data: stock } = useQuery({
		queryKey: ['stock', props.spaceId, props.container.id, 'move'],
		queryFn: () =>
			gql(stockQuery, {
				spaceId: props.spaceId,
				locationId: props.container.id,
			}),
	});

	const productCount = computed(() =>
		stock.value
			? new Set(stock.value.stock.map((r) => r.product.id)).size
			: undefined
	);

	const move = useMutation({
		mutationFn: () =>
			gql(moveLocationMutation, {
				input: {
					id: props.container.id,
					movementId,
					toParentId: target.value || null,
				},
			}),
		onSuccess: async () => {
			await queryClient.invalidateQueries({ queryKey: ['locations'] });
			await queryClient.invalidateQueries({ queryKey: ['stock'] });
			await queryClient.invalidateQueries({ queryKey: ['movements'] });
			emit('done');
		},
		onError: (e) => (error.value = errorText(e)),
	});
</script>

<template>
	<Dialog :open="true" @update:open="(open) => !open && emit('done')">
		<DialogContent
			:title="t('locations.moveTitle', { name: container.name })"
			:description="
				productCount === undefined
					? undefined
					: t('locations.moveCount', productCount)
			"
			:icon="Move"
			size="lg"
		>
			<form
				:id="formId"
				class="flex flex-col gap-4"
				@submit.prevent="move.mutate()"
			>
				<Alert
					v-if="error"
					status="danger"
					:title="t('locations.moveFailed')"
					>{{ error }}</Alert
				>
				<Field :label="t('stock.fromLocation')" disabled
					><Input :model-value="fromLabel" data-testid="move-from"
				/></Field>
				<Field :label="t('stock.toLocation')">
					<NativeSelect
						v-model="target"
						data-testid="move-target"
						data-autofocus
						:items="targets"
					/>
				</Field>
			</form>
			<template #footer>
				<Button variant="outline" @click="emit('done')">{{
					t('common.cancel')
				}}</Button>
				<Button
					type="submit"
					:form="formId"
					:disabled="move.isPending.value"
					data-testid="move-confirm"
					>{{ t('locations.move') }}</Button
				>
			</template>
		</DialogContent>
	</Dialog>
</template>
