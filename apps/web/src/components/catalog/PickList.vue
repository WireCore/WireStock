<script setup lang="ts">
	import { Check } from '@lucide/vue';
	import ProductTile from '../stock/ProductTile.vue';

	defineProps<{
		items: {
			key: string;
			name: string;
			detail?: string | null;
			imageUrl?: string | null;
		}[];
		selected?: string;
		label: string;
	}>();
	defineEmits<{ pick: [key: string] }>();
</script>

<template>
	<ul :aria-label="label" class="flex flex-col gap-0.5">
		<li v-for="item in items" :key="item.key">
			<button
				type="button"
				class="flex min-h-14 w-full items-center gap-3 rounded-lg px-2.5 py-1.5 text-left text-sm hover:bg-bg-2"
				:class="{ 'bg-line': item.key === selected }"
				:aria-pressed="item.key === selected"
				data-testid="pick-option"
				@click="$emit('pick', item.key)"
			>
				<ProductTile :image-url="item.imageUrl" />
				<span class="flex min-w-0 flex-1 flex-col wrap-anywhere">
					<span class="font-semibold">{{ item.name }}</span>
					<span v-if="item.detail" class="text-[13px] text-muted">{{
						item.detail
					}}</span>
				</span>
				<Check
					v-if="item.key === selected"
					class="size-4 shrink-0"
					aria-hidden="true"
				/>
			</button>
		</li>
	</ul>
</template>
