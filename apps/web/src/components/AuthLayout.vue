<script setup lang="ts">
	import { provide, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { AuthLayout } from '@wirecore/wirelayer-blocks-vue';
	import { authHeadingKey, type AuthHeading } from '../lib/authHeading';

	defineProps<{ title: string; subtitle: string }>();

	const { t } = useI18n();
	const heading = ref<AuthHeading | null>(null);
	provide(authHeadingKey, heading);
</script>

<template>
	<AuthLayout>
		<template #brand>
			<div
				class="mx-auto flex w-full max-w-sm items-center gap-2.5 text-base font-semibold"
			>
				<img src="/favicon.svg" alt="" class="size-9" />WireStock
			</div>
		</template>
		<div class="flex flex-col gap-6">
			<header class="flex flex-col gap-1.5">
				<h1
					class="text-[28px]/[34px] font-semibold tracking-[-0.035em] text-balance"
				>
					{{ heading?.title ?? title }}
				</h1>
				<p class="text-muted text-[15px]/[22px]">
					{{ heading?.subtitle ?? subtitle }}
				</p>
			</header>
			<slot />
		</div>
		<template #footer><slot name="footer" /></template>
		<template #teaser>
			<img src="/favicon.svg" alt="" class="mx-auto mb-16 size-80" />
			<p
				class="text-[36px]/[40px] font-semibold tracking-[-0.045em] whitespace-pre-line"
			>
				{{ t('auth.teaserTitle') }}
			</p>
			<p class="mt-3.5 text-base/6 opacity-70">
				{{ t('auth.teaserText') }}
			</p>
		</template>
	</AuthLayout>
</template>
