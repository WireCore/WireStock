<script setup lang="ts">
	import { useI18n } from 'vue-i18n';
	import { RouterLink, RouterView, useRouter } from 'vue-router';
	import { useQuery } from '@tanstack/vue-query';
	import { AppShell, Button } from '@wirecore/wirelayer-vue';
	import ContextSwitcher from './ContextSwitcher.vue';
	import { gql } from '../lib/graphql';
	import { meDocument } from '../lib/me';
	import { useSessionStore } from '../stores/session';

	const { t } = useI18n();
	const router = useRouter();
	const session = useSessionStore();

	const { data: me } = useQuery({
		queryKey: ['me'],
		queryFn: () => gql(meDocument),
	});

	async function signOut() {
		await session.signOut();
		await router.push({ name: 'login' });
	}
</script>

<template>
	<AppShell>
		<template #header>
			<div class="flex w-full items-center justify-between gap-4 px-4">
				<RouterLink :to="{ name: 'home' }"
					><strong>{{ t('app.name') }}</strong></RouterLink
				>
				<div class="flex items-center gap-4">
					<RouterLink
						v-if="me?.me.isInstanceAdmin"
						:to="{ name: 'admin' }"
						>{{ t('admin.title') }}</RouterLink
					>
					<RouterLink :to="{ name: 'settings' }">{{
						t('app.settings')
					}}</RouterLink>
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
