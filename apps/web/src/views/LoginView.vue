<script setup lang="ts">
	import { ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useRoute, useRouter } from 'vue-router';
	import { Alert, Button } from '@wirecore/wirelayer-vue';
	import AuthForm from '../components/AuthForm.vue';
	import AuthLayout from '../components/AuthLayout.vue';
	import { authClient } from '../lib/authClient';
	import { returnTo } from '../lib/returnTo';
	import { useSessionStore } from '../stores/session';

	const { t } = useI18n();
	const query = useRoute().query;
	const router = useRouter();
	const session = useSessionStore();
	// Without WebAuthn in the browser there is no passkey button.
	const webauthn = !!window.PublicKeyCredential;
	const error = ref('');

	async function passkey() {
		error.value = '';
		try {
			const { error: failure } = await authClient.signIn.passkey();
			if (failure) {
				error.value = t('passkey.signInFailed');
				return;
			}
			await session.load();
			await router.push(returnTo(query) ?? { name: 'home' });
		} catch {
			error.value = t('errors.generic');
		}
	}
</script>

<template>
	<AuthLayout
		:title="t('auth.loginTitle')"
		:subtitle="t('auth.loginSubtitle')"
	>
		<AuthForm kind="login" />
		<template v-if="webauthn">
			<Alert v-if="error" status="danger" class="mt-4">{{ error }}</Alert>
			<Button variant="secondary" block class="mt-4" @click="passkey">{{
				t('passkey.signIn')
			}}</Button>
		</template>
	</AuthLayout>
</template>
