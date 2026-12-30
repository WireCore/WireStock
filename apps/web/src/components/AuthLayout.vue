<script setup lang="ts">
	import { provide, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { AuthLayout } from '@wirecore/wirelayer-blocks-vue';
	import AuthScene from './AuthScene.vue';
	import { authHeadingKey, type AuthHeading } from '../lib/authHeading';
	import { authStage } from '../lib/authStage';

	defineProps<{
		title: string;
		subtitle: string;
		teaserTitle?: string;
		teaserText?: string;
	}>();

	const { t } = useI18n();
	const heading = ref<AuthHeading | null>(null);
	provide(authHeadingKey, heading);
	authStage.value = 'idle';
</script>

<template>
	<!-- The picture is dark in both modes; static, so it fills the whole side. -->
	<AuthLayout
		:classes="{ aside: 'bg-[#0b0e14] text-[#f4f4f4]', teaser: 'static' }"
	>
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
			<AuthScene />
			<div class="shade" aria-hidden="true" />
			<div class="relative">
				<p
					class="text-[36px]/[40px] font-semibold tracking-[-0.045em] whitespace-pre-line"
				>
					{{ teaserTitle ?? t('auth.teaserTitle') }}
				</p>
				<p class="mt-3.5 text-base/6 text-[#a7adb8]">
					{{ teaserText ?? t('auth.teaserText') }}
				</p>
			</div>
		</template>
	</AuthLayout>
</template>

<style scoped>
	/* Keeps the text readable over the conveyors. */
	.shade {
		position: absolute;
		inset: auto 0 0;
		height: min(320px, 40%);
		background: linear-gradient(180deg, rgb(11 14 20 / 0), #0b0e14 52%);
	}
</style>
