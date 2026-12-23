<script setup lang="ts">
	import { ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { RouterLink, useRoute, useRouter } from 'vue-router';
	import { KeyRound } from '@lucide/vue';
	import { Alert, Button, Divider } from '@wirecore/wirelayer-vue';
	import AuthForm from '../components/AuthForm.vue';
	import AuthLayout from '../components/AuthLayout.vue';
	import { authClient } from '../lib/authClient';
	import { connectState, markConnectSignIn } from '../lib/connectSignIn';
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

	// From the app's connect link straight on to WireCloud, once per link and
	// tab, and not after a failure: then this page shows why.
	const appState =
		session.wirecloud && !query.sso_error
			? connectState(returnTo(query))
			: null;
	if (appState && markConnectSignIn(appState)) void wirecloud();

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
		:subtitle="
			t(session.wirecloud ? 'auth.loginWirecloud' : 'auth.loginSubtitle')
		"
	>
		<div v-if="session.wirecloud" class="flex flex-col gap-4">
			<Alert
				v-if="ssoError"
				status="danger"
				:title="t('auth.loginFailed')"
				>{{ ssoError }}</Alert
			>
			<Alert
				v-if="error"
				status="danger"
				:title="t('auth.loginFailed')"
				>{{ error }}</Alert
			>
			<Button
				block
				size="lg"
				data-testid="wirecloud-signin"
				@click="wirecloud"
				>{{ t('wirecloud.signIn') }}</Button
			>
		</div>
		<AuthForm v-else kind="login">
			<template v-if="webauthn">
				<Alert
					v-if="error"
					status="danger"
					:title="t('passkey.failedTitle')"
					>{{ error }}</Alert
				>
				<Divider :label="t('auth.or')" />
				<Button
					type="button"
					variant="outline"
					size="lg"
					block
					:leading-icon="KeyRound"
					@click="passkey"
					>{{ t('passkey.signIn') }}</Button
				>
			</template>
		</AuthForm>
		<template #footer>
			<RouterLink
				v-if="
					!session.wirecloud &&
					session.instance?.registration === 'open'
				"
				:to="{ name: 'register' }"
				class="text-primary underline"
				>{{ t('auth.toRegister') }}</RouterLink
			>
		</template>
	</AuthLayout>
</template>
