<script setup lang="ts">
	import { ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useMutation, useQueryClient } from '@tanstack/vue-query';
	import {
		Alert,
		Button,
		Field,
		Input,
		NativeSelect,
		Switch,
	} from '@wirecore/wirelayer-vue';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import {
		createLocationMutation,
		deleteLocationMutation,
		updateLocationMutation,
		locationLabel,
		type LocationRow,
	} from '../../lib/stock';

	const TYPES = [
		'room',
		'fridge',
		'freezer',
		'shelf',
		'bin',
		'vehicle',
		'warehouse',
		'container',
		'other',
	] as const;

	const props = defineProps<{
		spaceId: string;
		locations: LocationRow[];
		/// The location to edit; null creates a new one.
		location: LocationRow | null;
		/// The parent of a new location.
		parentId: string | null;
	}>();
	const emit = defineEmits<{ done: [] }>();
	const { t } = useI18n();
	const queryClient = useQueryClient();

	const name = ref(props.location?.name ?? '');
	const type = ref(props.location?.type ?? 'room');
	const movable = ref(props.location?.movable ?? false);
	const parentId = ref(props.parentId ?? '');
	const error = ref('');

	const save = useMutation({
		mutationFn: (): Promise<unknown> =>
			props.location
				? gql(updateLocationMutation, {
						id: props.location.id,
						input: {
							name: name.value,
							type: type.value as (typeof TYPES)[number],
							movable: movable.value,
							revision: props.location.revision,
						},
					})
				: gql(createLocationMutation, {
						input: {
							spaceId: props.spaceId,
							parentId: parentId.value || null,
							name: name.value,
							type: type.value as (typeof TYPES)[number],
							movable: movable.value,
						},
					}),
		onSuccess: finish,
		onError: (e) => (error.value = errorText(e)),
	});
	const remove = useMutation({
		mutationFn: (l: LocationRow) =>
			gql(deleteLocationMutation, { id: l.id, revision: l.revision }),
		onSuccess: finish,
		onError: (e) => (error.value = errorText(e)),
	});

	async function finish() {
		await queryClient.invalidateQueries({ queryKey: ['locations'] });
		emit('done');
	}
</script>

<template>
	<form
		class="flex flex-col gap-2 rounded border p-2"
		@submit.prevent="save.mutate()"
	>
		<Alert v-if="error" status="danger">{{ error }}</Alert>
		<Field :label="t('locations.name')"
			><Input v-model="name" required
		/></Field>
		<Field :label="t('locations.type')">
			<NativeSelect
				v-model="type"
				:items="
					TYPES.map((v) => ({
						value: v,
						label: t(`locations.types.${v}`),
					}))
				"
			/>
		</Field>
		<Field v-if="!location" :label="t('locations.parent')">
			<NativeSelect
				v-model="parentId"
				:items="[
					{ value: '', label: t('locations.topLevel') },
					...locations.map((l) => ({
						value: l.id,
						label: locationLabel(l),
					})),
				]"
			/>
		</Field>
		<Switch v-model:checked="movable">{{ t('locations.movable') }}</Switch>
		<div class="flex gap-2">
			<Button type="submit" :disabled="save.isPending.value">{{
				t('common.save')
			}}</Button>
			<Button variant="secondary" type="button" @click="emit('done')">{{
				t('common.cancel')
			}}</Button>
			<Button
				v-if="location"
				variant="danger"
				type="button"
				@click="remove.mutate(location)"
				>{{ t('locations.delete') }}</Button
			>
		</div>
	</form>
</template>
