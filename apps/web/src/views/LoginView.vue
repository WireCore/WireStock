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
	// Only known reasons are shown; the parameter itself never is.
	const reasons = [
		'no_grant',
		'subscription_required',
		'mfa_required',
		'app_not_available',
		'account_suspended',
		'unknown_audience',
		'email_conflict',
		'invalid_contract',
	];
	const ssoError = (() => {
		const reason = query.sso_error;
		if (typeof reason !== 'string') return '';
		return t(
			`wirecloud.ssoErrors.${reasons.includes(reason) ? reason : 'generic'}`
		);
	})();

	// The callback returns to `to`, so `/connect-mobile` survives the detour.
	async function wirecloud() {
		error.value = '';
		try {
			const { error: failure } = await authClient.signIn.sso({
				providerId: 'wirecloud',
				callbackURL: returnTo(query) ?? '/',
			});
			if (failure) error.value = t('errors.generic');
		} catch {
			error.value = t('errors.generic');
		}
	}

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
		<template v-if="session.wirecloud">
			<Alert v-if="ssoError" status="danger">{{ ssoError }}</Alert>
			<Alert v-if="error" status="danger">{{ error }}</Alert>
			<Button block data-testid="wirecloud-signin" @click="wirecloud">{{
				t('wirecloud.signIn')
			}}</Button>
		</template>
		<AuthForm v-else kind="login" />
		<template v-if="webauthn && !session.wirecloud">
			<Alert v-if="error" status="danger" class="mt-4">{{ error }}</Alert>
			<Button variant="secondary" block class="mt-4" @click="passkey">{{
				t('passkey.signIn')
			}}</Button>
		</template>
	</AuthLayout>
</template>
