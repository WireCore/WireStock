<script setup lang="ts">
	import { computed, watch } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { RouterLink, useRoute, useRouter } from 'vue-router';
	import { useQuery } from '@tanstack/vue-query';
	import { House, QrCode, Warehouse } from '@lucide/vue';
	import { Button, Spinner } from '@wirecore/wirelayer-vue';
	import { errorText } from '../lib/errorText';
	import { gql } from '../lib/graphql';
	import { labelTargetQuery } from '../lib/labels';

	// The link in a printed QR code: on to the location or the product.
	const { t } = useI18n();
	const route = useRoute();
	const router = useRouter();
	const { data, error } = useQuery({
		queryKey: computed(() => [
			'labelTarget',
			route.params.kind,
			route.params.code,
		]),
		queryFn: () =>
			gql(labelTargetQuery, {
				kind: route.params.kind === 'l' ? 'location' : 'product',
				code: String(route.params.code),
			}),
		retry: false,
		// Scanned again later it may have moved or be gone.
		gcTime: 0,
	});
	const target = computed(() => data.value?.labelTarget);
	const inSpace = (spaceId: string) => ({
		name: 'catalog',
		params: { id: spaceId },
		query: { product: target.value?.product?.id },
	});
	watch(
		target,
		(found) => {
			const [space, another] = found?.spaces ?? [];
			if (!found || !space || another) return;
			void router.replace(
				found.location
					? {
							name: 'space-location',
							params: {
								id: space.id,
								locationId: found.location.id,
							},
						}
					: inSpace(space.id)
			);
		},
		{ immediate: true }
	);
	const unknown = computed(
		() => (error.value as { code?: string } | null)?.code === 'NOT_FOUND'
	);
</script>

<template>
	<section
		class="mx-auto flex max-w-md flex-col items-center gap-6 px-6 py-16 text-center"
	>
		<template v-if="error">
			<span class="ws-tile size-14 rounded-2xl">
				<QrCode class="size-6.5" aria-hidden="true" />
			</span>
			<h1 class="text-lg font-semibold" data-testid="label-unknown">
				{{ unknown ? t('labels.unknown') : errorText(error) }}
			</h1>
			<Button as-child size="lg"
				><RouterLink :to="{ name: 'home' }">{{
					t('labels.home')
				}}</RouterLink></Button
			>
		</template>
		<template v-else-if="target && target.spaces.length > 1">
			<div class="flex flex-col gap-2">
				<h1 class="text-2xl font-semibold wrap-anywhere">
					{{ target.product?.name }}
				</h1>
				<p class="text-muted">{{ t('labels.chooseSpace') }}</p>
			</div>
			<ul class="flex w-full flex-col gap-3">
				<li v-for="space in target.spaces" :key="space.id">
					<Button
						as-child
						block
						size="lg"
						variant="outline"
						data-testid="label-space"
						><RouterLink :to="inSpace(space.id)"
							><component
								:is="
									space.mode === 'business'
										? Warehouse
										: House
								"
								class="size-4 shrink-0"
								aria-hidden="true"
							/><span class="truncate">{{
								space.name
							}}</span></RouterLink
						></Button
					>
				</li>
			</ul>
		</template>
		<Spinner v-else :label="t('labels.opening')" />
	</section>
</template>
