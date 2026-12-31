<script setup lang="ts">
	import { computed, inject, ref, watch } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { RouterLink, useRoute, useRouter } from 'vue-router';
	import { useQuery } from '@tanstack/vue-query';
	import { List, Move, Pencil, QrCode } from '@lucide/vue';
	import {
		Breadcrumb,
		BreadcrumbItem,
		Button,
	} from '@wirecore/wirelayer-vue';
	import LocationDialog from '../../components/locations/LocationDialog.vue';
	import MoveContainerDialog from '../../components/locations/MoveContainerDialog.vue';
	import StockList from '../../components/stock/StockList.vue';
	import { gql } from '../../lib/graphql';
	import { canBook, locationsQuery } from '../../lib/stock';
	import { spaceKey } from './context';

	const { t } = useI18n();
	const route = useRoute();
	const router = useRouter();
	const space = inject(spaceKey)!;
	const locationId = String(route.params.locationId);
	const editing = ref(false);
	const moving = ref(false);

	// Own query (shared cache) to tell "still loading" from "gone".
	const { data } = useQuery({
		queryKey: ['locations', space.id],
		queryFn: () => gql(locationsQuery, { spaceId: space.id }),
	});
	const location = computed(() =>
		data.value?.locations.find((l) => l.id === locationId)
	);
	// The space, then the places above this one.
	const steps = computed(() => [
		{
			id: space.id,
			name: space.name.value,
			to: { name: 'space', params: { id: space.id } },
		},
		...(location.value?.path ?? []).map((p) => ({
			id: p.id,
			name: p.name,
			to: {
				name: 'space-location',
				params: { id: space.id, locationId: p.id },
			},
		})),
	]);
	// Deleted or an old link: back to the whole stock.
	watch(
		() => data.value && !location.value,
		(gone) => {
			if (gone)
				void router.replace({
					name: 'space',
					params: { id: space.id },
				});
		},
		{ immediate: true }
	);
</script>

<template>
	<StockList
		v-if="location"
		:space-id="space.id"
		:location-id="locationId"
		:role="space.role.value"
		:expiry="space.modules.value.includes('expiry')"
		:shopping="space.modules.value.includes('shopping')"
		:serials="space.modules.value.includes('serials')"
		:locations="space.locations.value"
		:space-name="space.name.value"
		@book="space.book"
		@labels="(ids) => space.printLabels('product', ids)"
	>
		<div class="flex flex-col gap-4">
			<div class="flex flex-wrap items-center justify-between gap-2">
				<Breadcrumb :label="t('locations.path')">
					<!-- BreadcrumbItem as-child drops the href of a RouterLink: custom links. -->
					<RouterLink
						v-for="step in steps"
						:key="step.id"
						v-slot="{ href, navigate }"
						:to="step.to"
						custom
						><BreadcrumbItem :href="href" @click="navigate">{{
							step.name
						}}</BreadcrumbItem></RouterLink
					>
					<BreadcrumbItem current>{{ location.name }}</BreadcrumbItem>
				</Breadcrumb>
				<div class="ws-touch flex flex-wrap gap-2">
					<Button
						v-if="space.role.value === 'manager'"
						variant="outline"
						size="sm"
						:leading-icon="Pencil"
						data-testid="edit-location"
						@click="editing = true"
						>{{ t('locations.editThis') }}</Button
					>
					<Button
						v-if="location.movable && canBook(space.role.value)"
						variant="outline"
						size="sm"
						:leading-icon="Move"
						data-testid="move-location"
						@click="moving = true"
						>{{ t('locations.move') }}</Button
					>
					<Button
						variant="outline"
						size="sm"
						:leading-icon="QrCode"
						data-testid="label-location"
						@click="space.printLabels('location', [locationId])"
						>{{ t('labels.one') }}</Button
					>
					<!-- as-child renders no icon prop, so the icon sits in the link. -->
					<Button as-child variant="text" size="sm"
						><RouterLink
							:to="{ name: 'space', params: { id: space.id } }"
							><List class="size-4" aria-hidden="true" />{{
								t('locations.all')
							}}</RouterLink
						></Button
					>
				</div>
			</div>
			<LocationDialog
				v-if="editing"
				:space-id="space.id"
				:space-name="space.name.value"
				:locations="data?.locations ?? []"
				:location="location"
				:parent-id="null"
				@done="editing = false"
			/>
			<MoveContainerDialog
				v-if="moving"
				:space-id="space.id"
				:locations="data?.locations ?? []"
				:container="location"
				@done="moving = false"
			/>
		</div>
	</StockList>
</template>
