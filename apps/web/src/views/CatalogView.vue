<script setup lang="ts">
	import { computed, inject, onMounted, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useQuery } from '@tanstack/vue-query';
	import {
		SegmentedControl,
		SegmentedControlItem,
	} from '@wirecore/wirelayer-vue';
	import ProductDevices from '../components/catalog/ProductDevices.vue';
	import ProductEditor from '../components/catalog/ProductEditor.vue';
	import ProductList from '../components/catalog/ProductList.vue';
	import { catalogProductQuery, type ProductRow } from '../lib/catalog';
	import { devicesQuery } from '../lib/devices';
	import { gql } from '../lib/graphql';
	import type { Tracking } from '../lib/lots';
	import { spaceQuery, spacesQuery } from '../lib/spaces';
	import { canBook } from '../lib/stock';
	import { spaceKey } from './space/context';

	const props = defineProps<{
		/// The product to open at first.
		productId?: string;
		/// `serials`: with its serial numbers.
		view?: string;
	}>();
	// The role is the effective one: a read-only space counts as viewer.
	const space = inject(spaceKey)!;
	const { t } = useI18n();
	const selected = ref<ProductRow | null>(null);
	const editor = ref<{ leave: () => boolean | Promise<boolean> }>();
	async function select(product: ProductRow) {
		if (
			product.id === selected.value?.id ||
			!editor.value ||
			(await editor.value.leave())
		)
			selected.value = product;
	}
	onMounted(async () => {
		if (!props.productId) return;
		// Gone meanwhile: the list without it.
		const found = await gql(catalogProductQuery, {
			spaceId: space.id,
			id: props.productId,
		}).catch(() => null);
		if (found) selected.value ??= found.product;
	});
	const view = ref<'data' | 'serials'>(
		props.view === 'serials' ? 'serials' : 'data'
	);
	const serials = computed(() => space.modules.value.includes('serials'));
	// Devices from before the tracking was changed keep their tab.
	const { data: some } = useQuery({
		queryKey: computed(() => [
			'stock',
			space.id,
			'devices',
			selected.value?.id,
			'any',
		]),
		queryFn: () =>
			gql(devicesQuery, {
				spaceId: space.id,
				productId: selected.value!.id,
				take: 1,
			}),
		enabled: () =>
			serials.value &&
			!!selected.value &&
			selected.value.tracking !== 'serial',
	});
	const hasSerials = computed(
		() =>
			serials.value &&
			(selected.value?.tracking === 'serial' ||
				!!some.value?.devices.devices.length)
	);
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
			@select="select"
			@receive="space.book('receive')"
		/>
		<div v-if="selected" class="flex min-w-0 flex-col gap-5">
			<SegmentedControl
				v-if="hasSerials"
				v-model="view"
				required
				class="self-start"
				:label="t('devices.view', { name: selected.name })"
			>
				<SegmentedControlItem
					value="data"
					:label="t('devices.data')"
					class="max-sm:min-h-11"
					data-testid="view-data"
				/>
				<SegmentedControlItem
					value="serials"
					:label="t('devices.tab')"
					class="max-sm:min-h-11"
					data-testid="view-serials"
				/>
			</SegmentedControl>
			<ProductDevices
				v-if="hasSerials && view === 'serials'"
				:key="selected.id"
				:product="selected"
			/>
			<!-- Kept while the serial numbers are shown, with what was typed. -->
			<!-- On an element: the editor has several roots, v-show needs one. -->
			<div
				v-show="!hasSerials || view === 'data'"
				class="flex min-w-0 flex-col gap-5"
				data-testid="product-data"
			>
				<ProductEditor
					ref="editor"
					:key="selected.id"
					:space-id="space.id"
					:product="selected"
					:can-edit="canEdit"
					:space-name="space.name.value"
					:modules="space.modules.value"
					:locations="space.locations.value"
					:trackings="trackings"
					:prices="space.prices.value"
					:valuation="
						space.manager.value &&
						space.modules.value.includes('valuation')
					"
					@done="selected = null"
					@label="space.printLabels('product', [selected.id])"
				/>
			</div>
		</div>
	</div>
</template>
