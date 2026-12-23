<script setup lang="ts">
	import { computed } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { RouterLink, useRoute } from 'vue-router';
	import { useQuery } from '@tanstack/vue-query';
	import {
		Building2,
		ChevronRight,
		House,
		Plus,
		Shield,
		User,
		Warehouse,
	} from '@lucide/vue';
	import { SidebarNav } from '@wirecore/wirelayer-vue';
	import { sidebarNav } from '@wirecore/wirelayer-recipes';
	import LocationTree from '../locations/LocationTree.vue';
	import { gql } from '../../lib/graphql';
	import { meDocument } from '../../lib/me';
	import {
		effectiveRole,
		spaceQuery,
		useContextSpaces,
	} from '../../lib/spaces';
	import { locationsQuery } from '../../lib/stock';

	const { t } = useI18n();
	const route = useRoute();
	// SidebarNav has no rows that link and expand, so own rows in its look.
	const nav = sidebarNav();

	const { data: me } = useQuery({
		queryKey: ['me'],
		queryFn: () => gql(meDocument),
	});
	const { data } = useContextSpaces();

	// The space whose pages are open; its locations show below it.
	const currentId = computed(() =>
		route.path.startsWith('/spaces/') ? String(route.params.id) : null
	);
	const enabled = computed(() => currentId.value !== null);
	const { data: current } = useQuery({
		queryKey: computed(() => ['space', currentId.value]),
		queryFn: () => gql(spaceQuery, { id: currentId.value! }),
		enabled,
	});
	const { data: locationData } = useQuery({
		queryKey: computed(() => ['locations', currentId.value]),
		queryFn: () => gql(locationsQuery, { spaceId: currentId.value! }),
		enabled,
	});
	const currentSpace = computed(() =>
		current.value?.space?.id === currentId.value
			? current.value?.space
			: undefined
	);
	// A space opened by link from another context still shows.
	const spaces = computed(() => {
		const list = data.value?.spaces ?? [];
		const open = currentSpace.value;
		return open && !list.some((s) => s.id === open.id)
			? [...list, open]
			: list;
	});
	const selected = computed(() =>
		typeof route.params.locationId === 'string'
			? route.params.locationId
			: null
	);

	const footer = computed(() => [
		{ label: t('orgs.title'), to: { name: 'orgs' }, icon: Building2 },
		...(me.value?.me.isInstanceAdmin
			? [{ label: t('admin.title'), to: { name: 'admin' }, icon: Shield }]
			: []),
		{ label: t('app.settings'), to: { name: 'settings' }, icon: User },
	]);
</script>

<template>
	<div class="flex flex-1 flex-col gap-3">
		<nav :aria-label="t('spaces.title')" class="flex flex-col">
			<span class="ws-label px-2.5 py-2">{{ t('spaces.title') }}</span>
			<ul :class="nav.list()">
				<li v-for="space in spaces" :key="space.id">
					<RouterLink
						:to="{ name: 'space', params: { id: space.id } }"
						:class="
							nav.link({
								class:
									space.id === currentId && 'font-semibold',
							})
						"
						style="--depth: 0"
						:aria-current="
							space.id === currentId && !selected
								? 'page'
								: undefined
						"
						:aria-expanded="space.id === currentId"
					>
						<component
							:is="space.mode === 'business' ? Warehouse : House"
							:class="nav.icon()"
							aria-hidden="true"
						/>
						<span :class="nav.label()">{{ space.name }}</span>
						<ChevronRight
							:class="nav.indicator()"
							:data-state="
								space.id === currentId ? 'open' : 'closed'
							"
							aria-hidden="true"
						/>
					</RouterLink>
					<LocationTree
						v-if="space.id === currentSpace?.id"
						:space-id="space.id"
						:space-name="space.name"
						:locations="locationData?.locations ?? []"
						:role="effectiveRole(currentSpace)"
						:selected="selected"
					/>
				</li>
				<li>
					<RouterLink
						:to="{ name: 'home' }"
						:class="nav.link()"
						style="--depth: 0"
					>
						<Plus :class="nav.icon()" aria-hidden="true" />
						<span :class="nav.label({ class: 'text-muted' })">{{
							t('spaces.new')
						}}</span>
					</RouterLink>
				</li>
			</ul>
		</nav>
		<SidebarNav
			class="mt-auto border-t border-line pt-3"
			:label="t('app.morePages')"
			:items="footer"
			:link-as="RouterLink"
		/>
	</div>
</template>
