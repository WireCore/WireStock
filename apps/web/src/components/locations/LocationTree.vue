<script setup lang="ts">
	import { computed, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useMutation, useQueryClient } from '@tanstack/vue-query';
	import { Alert, Button, NativeSelect } from '@wirecore/wirelayer-vue';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import { newMovementId } from '../../lib/movementId';
	import {
		canBook,
		locationLabel,
		moveLocationMutation,
		type LocationRow,
	} from '../../lib/stock';
	import LocationForm from './LocationForm.vue';

	const props = defineProps<{
		spaceId: string;
		locations: LocationRow[];
		role: string;
		selected: string | null;
	}>();
	const emit = defineEmits<{ select: [id: string | null] }>();
	const { t } = useI18n();
	const queryClient = useQueryClient();

	type Node = { location: LocationRow; depth: number };
	// Flat list in tree order with the depth for indenting.
	const rows = computed(() => {
		const out: Node[] = [];
		const walk = (parent: string | null, depth: number) => {
			for (const location of props.locations.filter(
				(l) => (l.parent?.id ?? null) === parent
			)) {
				out.push({ location, depth });
				walk(location.id, depth + 1);
			}
		};
		walk(null, 0);
		return out;
	});

	const manager = computed(() => props.role === 'manager');
	const moving = ref<LocationRow | null>(null);
	const target = ref('');
	const error = ref('');
	const editing = ref<LocationRow | 'new' | null>(null);

	// A container cannot go into itself or below itself.
	const targets = computed(() => {
		const m = moving.value;
		if (!m) return [];
		return props.locations.filter(
			(l) => l.id !== m.id && !l.path?.some((p) => p.id === m.id)
		);
	});

	let movementId = '';
	function startMove(location: LocationRow) {
		// A new id per move dialog; a retry inside it reuses it.
		movementId = newMovementId();
		moving.value = location;
		target.value = '';
		error.value = '';
	}

	const move = useMutation({
		mutationFn: (vars: { id: string; movementId: string; to: string }) =>
			gql(moveLocationMutation, {
				input: {
					id: vars.id,
					movementId: vars.movementId,
					toParentId: vars.to || null,
				},
			}),
		onSuccess: async () => {
			moving.value = null;
			await queryClient.invalidateQueries({ queryKey: ['locations'] });
			await queryClient.invalidateQueries({ queryKey: ['stock'] });
		},
		onError: (e) => (error.value = errorText(e)),
	});
	function confirmMove() {
		if (!moving.value) return;
		move.mutate({
			id: moving.value.id,
			movementId,
			to: target.value,
		});
	}
	function cancelMove() {
		moving.value = null;
	}

	// Narrow screens act on the location chosen in the select.
	const selectedLocation = computed(() =>
		props.locations.find((l) => l.id === props.selected)
	);

	const options = computed(() => [
		{ value: '', label: t('locations.all') },
		...rows.value.map(({ location }) => ({
			value: location.id,
			label: locationLabel(location),
		})),
	]);
</script>

<template>
	<div class="flex flex-col gap-2">
		<!-- Narrow screens: a select instead of the tree. -->
		<div class="md:hidden">
			<NativeSelect
				:model-value="selected ?? ''"
				:items="options"
				@update:model-value="(v: string) => emit('select', v || null)"
			/>
		</div>
		<div v-if="selectedLocation" class="flex gap-2 md:hidden">
			<Button
				v-if="selectedLocation.movable && canBook(role)"
				size="sm"
				variant="secondary"
				data-testid="sel-move"
				@click="startMove(selectedLocation)"
				>{{ t('locations.move') }}</Button
			>
			<Button
				v-if="manager"
				size="sm"
				variant="secondary"
				data-testid="sel-edit"
				@click="editing = selectedLocation"
				>{{ t('locations.edit') }}</Button
			>
		</div>
		<ul class="hidden flex-col gap-1 md:flex">
			<li>
				<button
					type="button"
					class="w-full rounded px-2 py-1 text-left"
					:class="
						selected === null ? 'bg-primary/10 font-semibold' : ''
					"
					@click="emit('select', null)"
				>
					{{ t('locations.all') }}
				</button>
			</li>
			<li
				v-for="{ location, depth } in rows"
				:key="location.id"
				class="flex items-center gap-1"
				:style="{ paddingLeft: `${depth}rem` }"
			>
				<button
					type="button"
					class="flex-1 rounded px-2 py-1 text-left"
					:class="
						selected === location.id
							? 'bg-primary/10 font-semibold'
							: ''
					"
					@click="emit('select', location.id)"
				>
					{{ location.name }}
				</button>
				<Button
					v-if="location.movable && canBook(role)"
					size="sm"
					variant="secondary"
					:data-testid="`move-${location.id}`"
					@click="startMove(location)"
					>{{ t('locations.move') }}</Button
				>
				<Button
					v-if="manager"
					size="sm"
					variant="secondary"
					:data-testid="`edit-${location.id}`"
					@click="editing = location"
					>{{ t('locations.edit') }}</Button
				>
			</li>
		</ul>
		<Button
			v-if="manager && !editing"
			variant="secondary"
			data-testid="new-location"
			@click="editing = 'new'"
			>{{ t('locations.new') }}</Button
		>
		<LocationForm
			v-if="editing"
			:key="editing === 'new' ? 'new' : editing.id"
			:space-id="spaceId"
			:locations="locations"
			:location="editing === 'new' ? null : editing"
			:parent-id="selected"
			@done="editing = null"
		/>
		<div
			v-if="moving"
			class="flex flex-col gap-2 rounded border p-2"
			role="dialog"
		>
			<p class="font-semibold">
				{{ t('locations.moveTitle', { name: moving.name }) }}
			</p>
			<Alert v-if="error" status="danger">{{ error }}</Alert>
			<NativeSelect
				v-model="target"
				data-testid="move-target"
				:items="[
					{ value: '', label: t('locations.topLevel') },
					...targets.map((l) => ({
						value: l.id,
						label: locationLabel(l),
					})),
				]"
			/>
			<div class="flex gap-2">
				<Button
					data-testid="move-confirm"
					:disabled="move.isPending.value"
					@click="confirmMove"
					>{{ t('locations.move') }}</Button
				>
				<Button variant="secondary" @click="cancelMove">{{
					t('common.cancel')
				}}</Button>
			</div>
		</div>
	</div>
</template>
