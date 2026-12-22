<script setup lang="ts">
	import { ref, watch } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { RouterLink, RouterView, useRoute } from 'vue-router';
	import { AppShell } from '@wirecore/wirelayer-vue';
	import ContextSwitcher from './ContextSwitcher.vue';
	import AccountMenu from './shell/AccountMenu.vue';
	import SpaceNav from './shell/SpaceNav.vue';

	const { t } = useI18n();
	const route = useRoute();
	// The drawer on small screens closes once a link in it was followed.
	const navbarOpen = ref(false);
	watch(
		() => route.fullPath,
		() => (navbarOpen.value = false)
	);
</script>

<template>
	<AppShell
		v-model:navbar-open="navbarOpen"
		:navbar-label="t('app.navigation')"
		:classes="{ main: 'pt-7 pb-10' }"
	>
		<template #header>
			<RouterLink
				:to="{ name: 'home' }"
				:aria-label="t('app.allSpaces')"
				class="flex items-center gap-2.5 font-semibold tracking-tight"
				><img src="/favicon.svg" alt="" class="size-[30px]" /><span
					class="hidden sm:inline"
					>{{ t('app.name') }}</span
				></RouterLink
			>
			<ContextSwitcher />
			<div class="ms-auto">
				<AccountMenu />
			</div>
		</template>
		<template #navbar>
			<SpaceNav />
		</template>
		<!-- A new page per path (per space for its tabs): views read their route params once. -->
		<RouterView v-slot="{ Component, route: r }">
			<component
				:is="Component"
				:key="r.path.startsWith('/spaces/') ? r.params.id : r.path"
			/>
		</RouterView>
	</AppShell>
</template>
