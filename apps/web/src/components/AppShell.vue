<script setup lang="ts">
	import { useI18n } from 'vue-i18n';
	import { RouterView, useRouter } from 'vue-router';
	import { AppShell, Button } from '@wirecore/wirelayer-vue';
	import ContextSwitcher from './ContextSwitcher.vue';
	import { useSessionStore } from '../stores/session';

	const { t } = useI18n();
	const router = useRouter();
	const session = useSessionStore();

	async function signOut() {
		await session.signOut();
		await router.push({ name: 'login' });
	}
</script>

<template>
	<AppShell>
		<template #header>
			<div class="flex w-full items-center justify-between gap-4 px-4">
				<strong>{{ t('app.name') }}</strong>
				<div class="flex items-center gap-4">
					<ContextSwitcher />
					<Button variant="secondary" @click="signOut">{{
						t('app.signOut')
					}}</Button>
				</div>
			</div>
		</template>
		<RouterView />
	</AppShell>
</template>
