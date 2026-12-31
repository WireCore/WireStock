<script setup lang="ts">
	import { computed, inject } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { Button } from '@wirecore/wirelayer-vue';
	import type { AssignmentRow } from '../../lib/assignments';
	import { canBook } from '../../lib/stock';
	import { spaceKey } from '../../views/space/context';

	/// Offers the return of a device that is in the way because somebody has it:
	/// the first of them that comes back to this space.
	const props = defineProps<{
		issued: readonly AssignmentRow[];
		/// Known beforehand, else where it came from.
		locationId?: string;
		occurredAt?: string;
	}>();
	const emit = defineEmits<{
		returned: [assignment: AssignmentRow, locationId: string];
	}>();
	const { t } = useI18n();
	const space = inject(spaceKey, null);
	const next = computed(() =>
		space && canBook(space.role.value)
			? props.issued.find((a) => a.spaceId === space.id)
			: undefined
	);
	function open(assignment: AssignmentRow) {
		space?.giveBack(assignment, {
			locationId: props.locationId,
			occurredAt: props.occurredAt,
			done: (to) => emit('returned', assignment, to),
		});
	}
</script>

<template>
	<Button
		v-if="next"
		type="button"
		variant="outline"
		size="sm"
		data-testid="return-issued"
		@click="open(next)"
		>{{
			issued.length > 1
				? t('assignments.returnOf', { code: next.lot.code })
				: t('assignments.returnBook')
		}}</Button
	>
</template>
