<script setup lang="ts">
	import { computed } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { RouterLink, useRoute } from 'vue-router';
	import { Alert } from '@wirecore/wirelayer-vue';
	import AuthForm from '../components/AuthForm.vue';
	import AuthLayout from '../components/AuthLayout.vue';
	import { useSessionStore } from '../stores/session';

	const { t } = useI18n();
	const route = useRoute();
	const session = useSessionStore();

	const invite = computed(() => {
		const value = route.query.invite;
		return typeof value === 'string' ? value : undefined;
	});
	// With open registration an account needs no invitation.
	const needsInvite = computed(
		() => !invite.value && session.instance?.registration !== 'open'
	);
</script>

<template>
	<AuthLayout
		:title="t('auth.registerTitle')"
		:subtitle="t('auth.registerSubtitle')"
	>
		<Alert v-if="needsInvite" status="warn">{{
			t('auth.missingInvite')
		}}</Alert>
		<AuthForm v-else kind="register" :invite-token="invite" />
		<template #footer>
			<RouterLink
				:to="{ name: 'login' }"
				class="text-primary underline"
				>{{ t('auth.toLogin') }}</RouterLink
			>
		</template>
	</AuthLayout>
</template>
