<script setup lang="ts">
	import { computed, ref, useId } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useMutation, useQueryClient } from '@tanstack/vue-query';
	import { ClipboardCheck } from '@lucide/vue';
	import { newMovementId } from '@wirestock/client';
	import {
		Alert,
		Button,
		Checkbox,
		Dialog,
		DialogContent,
	} from '@wirecore/wirelayer-vue';
	import { startCountMutation } from '../../lib/counts';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import { locationTree, type LocationRow } from '../../lib/stock';

	const props = defineProps<{ spaceId: string; locations: LocationRow[] }>();
	const emit = defineEmits<{ done: []; cancel: [] }>();
	const { t } = useI18n();
	const queryClient = useQueryClient();
	const formId = useId();
	const labelId = useId();

	// Created once per opened dialog and reused on retry.
	const id = newMovementId();
	const ticked = ref<string[]>([]);
	// A place brings everything below it.
	const rows = computed(() =>
		locationTree(props.locations).map(({ location, depth }) => ({
			id: location.id,
			name: location.name,
			depth,
			inside:
				location.path?.some((p) => ticked.value.includes(p.id)) ??
				false,
		}))
	);
	const chosen = computed(() =>
		rows.value
			.filter((r) => ticked.value.includes(r.id) && !r.inside)
			.map((r) => r.id)
	);
	function tick(location: string, on: boolean) {
		ticked.value = on
			? [...ticked.value, location]
			: ticked.value.filter((x) => x !== location);
	}

	const start = useMutation({
		mutationFn: () =>
			gql(startCountMutation, {
				id,
				spaceId: props.spaceId,
				locationIds: chosen.value,
			}),
		onSuccess: async () => {
			await queryClient.invalidateQueries({ queryKey: ['counts'] });
			emit('done');
		},
	});
</script>

<template>
	<Dialog :open="true" @update:open="(open) => !open && emit('cancel')">
		<DialogContent
			:title="t('counts.new')"
			:description="t('counts.newText')"
			:icon="ClipboardCheck"
			size="lg"
			class="ws-touch"
		>
			<form
				:id="formId"
				class="flex flex-col gap-4"
				@submit.prevent="start.mutate()"
			>
				<Alert v-if="start.error.value" status="danger">{{
					errorText(start.error.value)
				}}</Alert>
				<div
					role="group"
					:aria-labelledby="labelId"
					class="flex flex-col"
					data-testid="count-places"
				>
					<span :id="labelId" class="mb-1 text-sm font-medium">{{
						t('locations.places')
					}}</span>
					<Checkbox
						v-for="row in rows"
						:key="row.id"
						:checked="row.inside || ticked.includes(row.id)"
						:disabled="row.inside"
						:classes="{
							base: 'min-h-10 shrink-0 items-center max-sm:min-h-11',
							label: 'min-w-0 wrap-anywhere',
						}"
						:style="{
							paddingInlineStart: `${Math.min(row.depth, 8) * 24}px`,
						}"
						@update:checked="(on) => tick(row.id, on === true)"
						>{{ row.name }}</Checkbox
					>
					<p v-if="!rows.length" class="text-muted">
						{{ t('labels.noLocations') }}
					</p>
				</div>
			</form>
			<template #footer>
				<Button variant="outline" @click="emit('cancel')">{{
					t('common.cancel')
				}}</Button>
				<Button
					type="submit"
					:form="formId"
					:disabled="!chosen.length || start.isPending.value"
					data-testid="count-start"
					>{{ t('counts.start') }}</Button
				>
			</template>
		</DialogContent>
	</Dialog>
</template>
