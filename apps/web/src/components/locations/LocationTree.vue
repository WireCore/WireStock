<script setup lang="ts">
	import { computed, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { RouterLink } from 'vue-router';
	import { Move, Plus } from '@lucide/vue';
	import { IconButton } from '@wirecore/wirelayer-vue';
	import { sidebarNav } from '@wirecore/wirelayer-recipes';
	import { canBook, type LocationRow } from '../../lib/stock';
	import LocationDialog from './LocationDialog.vue';
	import MoveContainerDialog from './MoveContainerDialog.vue';

	const props = defineProps<{
		spaceId: string;
		spaceName: string;
		locations: LocationRow[];
		role: string;
		selected: string | null;
	}>();
	const { t } = useI18n();
	// Rows look like SidebarNav links; SidebarNav itself has no link rows with actions.
	const nav = sidebarNav();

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

	const moving = ref<LocationRow | null>(null);
	const creating = ref(false);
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
					name: 'space-location',
					params: { id: spaceId, locationId: location.id },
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
				@click="moving = location"
			/>
		</li>
		<li v-if="role === 'manager'">
			<button
				type="button"
				:class="nav.link({ class: 'h-8' })"
				style="--depth: 0"
				data-testid="new-location"
				@click="creating = true"
			>
				<Plus :class="nav.icon()" aria-hidden="true" /><span
					:class="nav.label({ class: 'text-muted' })"
					>{{ t('locations.new') }}</span
				>
			</button>
		</li>
	</ul>
	<LocationDialog
		v-if="creating"
		:space-id="spaceId"
		:space-name="spaceName"
		:locations="locations"
		:location="null"
		:parent-id="selected"
		@done="creating = false"
	/>
	<MoveContainerDialog
		v-if="moving"
		:key="moving.id"
		:space-id="spaceId"
		:locations="locations"
		:container="moving"
		@done="moving = null"
	/>
</template>
