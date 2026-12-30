<script setup lang="ts">
	import { computed, inject, onMounted, ref } from 'vue';
	import { useQuery } from '@tanstack/vue-query';
	import ProductEditor from '../components/catalog/ProductEditor.vue';
	import ProductList from '../components/catalog/ProductList.vue';
	import { catalogProductQuery, type ProductRow } from '../lib/catalog';
	import { gql } from '../lib/graphql';
	import type { Tracking } from '../lib/lots';
	import { spaceQuery, spacesQuery } from '../lib/spaces';
	import { canBook } from '../lib/stock';
	import { spaceKey } from './space/context';

	const props = defineProps<{
		/// The product to open at first.
		productId?: string;
	}>();
	// The role is the effective one: a read-only space counts as viewer.
	const space = inject(spaceKey)!;
	const selected = ref<ProductRow | null>(null);
	onMounted(async () => {
		if (!props.productId) return;
		// Gone meanwhile: the list without it.
		const found = await gql(catalogProductQuery, {
			spaceId: space.id,
			id: props.productId,
		}).catch(() => null);
		if (found) selected.value ??= found.product;
	});
	const canEdit = computed(() => space.role.value === 'manager');

	// Tracking belongs to the catalog: a module that is on in any space of it
	// that the person manages counts, as on the server.
	const { data: current } = useQuery({
		queryKey: ['space', space.id],
		queryFn: () => gql(spaceQuery, { id: space.id }),
	});
	const owner = computed(() => current.value?.space?.owner);
	const organizationId = computed(() =>
		owner.value?.kind === 'organization' ? owner.value.id : undefined
	);
	const { data: spaces } = useQuery({
		queryKey: computed(() => ['spaces', organizationId.value ?? null]),
		queryFn: () =>
			gql(spacesQuery, { organizationId: organizationId.value }),
		enabled: () => canEdit.value && !!owner.value,
	});
	const trackings = computed<Tracking[]>(() => {
		const modules = (spaces.value?.spaces ?? [])
			.filter(
				(s) => s.owner.id === owner.value?.id && s.myRole === 'manager'
			)
			.flatMap((s) => s.modules);
		return [
			...(modules.includes('batches') ? (['batch'] as const) : []),
			...(modules.includes('serials') ? (['serial'] as const) : []),
		];
	});
</script>

<template>
	<div class="grid grid-cols-1 gap-7 lg:grid-cols-[18rem_minmax(0,1fr)]">
		<ProductList
			:space-id="space.id"
			:selected="selected?.id ?? null"
			:can-receive="canBook(space.role.value)"
			@select="selected = $event"
			@receive="space.book('receive')"
		/>
		<ProductEditor
			v-if="selected"
			:key="selected.id"
			:space-id="space.id"
			:product="selected"
			:can-edit="canEdit"
			:space-name="space.name.value"
			:modules="space.modules.value"
			:locations="space.locations.value"
			:trackings="trackings"
			@done="selected = null"
			@label="space.printLabels('product', [selected.id])"
		/>
	</div>
</template>
