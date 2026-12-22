<script setup lang="ts">
	import { computed, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { RouterLink } from 'vue-router';
	import { useMutation, useQueryClient } from '@tanstack/vue-query';
	import { Move, Pencil, Plus } from '@lucide/vue';
	import {
		Alert,
		Button,
		IconButton,
		NativeSelect,
	} from '@wirecore/wirelayer-vue';
	import { sidebarNav } from '@wirecore/wirelayer-recipes';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import { newMovementId } from '@wirestock/client';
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
	const { t } = useI18n();
	// Rows look like SidebarNav links; SidebarNav itself has no link rows with actions.
	const nav = sidebarNav();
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
</script>

<template>
	<ul
		:aria-label="t('locations.places')"
		:class="nav.sublist({ class: 'mb-2' })"
	>
		<li
			v-for="{ location, depth } in rows"
			:key="location.id"
			class="flex items-center"
		>
			<RouterLink
				:to="{
					name: 'space',
					params: { id: spaceId },
					query: { location: location.id },
				}"
				:aria-current="selected === location.id ? 'page' : undefined"
				:class="nav.link({ class: 'h-8 min-w-0 flex-1' })"
				:style="{ paddingInlineStart: `${36 + depth * 16}px` }"
				><span :class="nav.label()">{{
					location.name
				}}</span></RouterLink
			>
			<IconButton
				v-if="location.movable && canBook(role)"
				:icon="Move"
				variant="text"
				size="sm"
				:label="t('locations.moveWith', { name: location.name })"
				:data-testid="`move-${location.id}`"
				@click="startMove(location)"
			/>
			<IconButton
				v-if="manager"
				:icon="Pencil"
				variant="text"
				size="sm"
				:label="t('locations.editNamed', { name: location.name })"
				:data-testid="`edit-${location.id}`"
				@click="editing = location"
			/>
		</li>
		<li v-if="manager && !editing">
			<button
				type="button"
				:class="nav.link({ class: 'h-8' })"
				style="--depth: 0"
				data-testid="new-location"
				@click="editing = 'new'"
			>
				<Plus :class="nav.icon()" aria-hidden="true" /><span
					:class="nav.label({ class: 'text-muted' })"
					>{{ t('locations.new') }}</span
				>
			</button>
		</li>
	</ul>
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
</template>
