<script setup lang="ts">
	import { computed, ref, useId, watch } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { Undo2 } from '@lucide/vue';
	import { newMovementId } from '@wirestock/client';
	import { useMutation, useQueryClient } from '@tanstack/vue-query';
	import {
		Alert,
		Button,
		Dialog,
		DialogContent,
		Field,
		Input,
		NativeSelect,
		toast,
	} from '@wirecore/wirelayer-vue';
	import {
		BOOKED,
		returnDeviceMutation,
		type AssignmentRow,
	} from '../../lib/assignments';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import { dayText } from '../../lib/lots';
	import { locationLabel, type LocationRow } from '../../lib/stock';

	/// Books a device back into a place of its space.
	const props = defineProps<{
		assignment: AssignmentRow;
		locations: LocationRow[];
		/// Where it was found, else where it came from.
		locationId?: string;
		/// When it was found, else now.
		occurredAt?: string;
	}>();
	const emit = defineEmits<{ done: [locationId: string]; cancel: [] }>();
	const { t } = useI18n();
	const queryClient = useQueryClient();
	const formId = useId();
	// Created once per opened dialog and reused on retry.
	const movementId = newMovementId();

	const there = (id?: string) => props.locations.some((l) => l.id === id);
	const before = props.locationId ?? props.assignment.from?.id;
	const location = ref(before && there(before) ? before : '');
	const note = ref('');
	const error = ref('');
	/// Somebody else booked it: nothing left to do here.
	const over = ref(false);
	const missing = ref(false);
	watch(location, () => (missing.value = false));
	const items = computed(() => [
		{ value: '', label: '–' },
		...props.locations.map((l) => ({
			value: l.id,
			label: locationLabel(l),
		})),
	]);

	const refresh = async () => {
		for (const key of BOOKED)
			await queryClient.invalidateQueries({ queryKey: [key] });
	};
	const book = useMutation({
		mutationFn: () =>
			gql(returnDeviceMutation, {
				input: {
					movementId,
					spaceId: props.assignment.spaceId,
					assignmentId: props.assignment.id,
					locationId: location.value,
					...(note.value.trim() && { note: note.value }),
					...(props.occurredAt && { occurredAt: props.occurredAt }),
				},
			}),
		onSuccess: async () => {
			const { product, lot } = props.assignment;
			toast({
				type: 'success',
				title: t('assignments.returned'),
				description: `${product.name}, ${lot.code}`,
			});
			await refresh();
			emit('done', location.value);
		},
		onError: (e) => {
			const { reason } = e as { reason?: string };
			error.value = errorText(e);
			over.value = reason === 'ALREADY_RETURNED';
			if (over.value) void refresh();
			if (reason === 'LOCATION_GONE') {
				location.value = '';
				void queryClient.invalidateQueries({ queryKey: ['locations'] });
			}
		},
	});
	function submit() {
		if (over.value || book.isPending.value) return;
		missing.value = !location.value;
		if (!missing.value) book.mutate();
	}
</script>

<template>
	<Dialog :open="true" @update:open="(open) => !open && emit('cancel')">
		<DialogContent
			:title="t('assignments.returnBook')"
			:description="
				t('assignments.returnText', {
					product: assignment.product.name,
					code: assignment.lot.code,
					name: assignment.person.name,
				})
			"
			:icon="Undo2"
			class="ws-touch"
			scroll-behavior="inside"
		>
			<form
				:id="formId"
				class="flex flex-col gap-4"
				novalidate
				data-testid="return-form"
				@submit.prevent="submit"
			>
				<Alert
					v-if="error"
					status="danger"
					:title="t('stock.bookFailed')"
					data-testid="return-error"
					>{{ error }}</Alert
				>
				<Alert
					v-if="assignment.overdueDays"
					status="warn"
					data-testid="return-due"
					>{{
						t('assignments.wasDue', {
							date: dayText(assignment.dueOn!),
						})
					}}</Alert
				>
				<Field
					:label="t('assignments.backTo')"
					:error="missing ? t('devices.chooseLocation') : undefined"
					><NativeSelect
						v-model="location"
						:items="items"
						data-testid="return-location"
				/></Field>
				<Field :label="t('stock.note')" optional
					><Input
						v-model="note"
						maxlength="1000"
						data-testid="return-note"
				/></Field>
			</form>
			<template #footer>
				<Button variant="outline" @click="emit('cancel')">{{
					t(over ? 'common.close' : 'common.cancel')
				}}</Button>
				<Button
					v-if="!over"
					type="submit"
					:form="formId"
					:disabled="book.isPending.value"
					data-testid="return-submit"
					>{{ t('assignments.returnBook') }}</Button
				>
			</template>
		</DialogContent>
	</Dialog>
</template>
