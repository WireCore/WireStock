<script setup lang="ts">
	import { ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { RouterLink, useRoute, useRouter } from 'vue-router';
	import {
		Alert,
		Button,
		Field,
		Input,
		PasswordInput,
	} from '@wirecore/wirelayer-vue';
	import { authClient } from '../lib/authClient';
	import { authStage, showSignedIn } from '../lib/authStage';
	import { returnTo } from '../lib/returnTo';
	import { useSessionStore } from '../stores/session';
	import TotpStep from './TotpStep.vue';

	// `setup` (first account) and `register` (with an invite token) create an
	// account, `login` signs in.
	const props = defineProps<{
		kind: 'setup' | 'register' | 'login';
		inviteToken?: string;
		// Set when the server tells whom the invitation is for.
		email?: string;
	}>();

	const i18n = useI18n();
	const t = i18n.t.bind(i18n);
	const router = useRouter();
	const route = useRoute();
	const session = useSessionStore();

	const email = ref(props.email ?? '');
	const password = ref('');
	const error = ref('');
	const verifyMail = ref(false);
	const busy = ref(false);
	const secondStep = ref(false);

	// better-auth errors carry `code`; the registration refusal `A-REG` too.
	function message(failure: { code?: string }) {
		const key = `errors.${failure.code}`;
		return failure.code && i18n.te(key) ? t(key) : t('errors.generic');
	}

	async function submit() {
		error.value = '';
		busy.value = true;
		authStage.value = 'busy';
		try {
			const result =
				props.kind === 'login'
					? await authClient.signIn.email({
							email: email.value,
							password: password.value,
						})
					: await authClient.signUp.email({
							email: email.value,
							password: password.value,
							name: email.value,
							inviteToken: props.inviteToken,
						} as Parameters<typeof authClient.signUp.email>[0]);
			if (result.error) {
				error.value = message(result.error);
				return;
			}
			// With 2FA there is no session until the second step is done.
			if (
				(result.data as { twoFactorRedirect?: boolean } | null)
					?.twoFactorRedirect
			) {
				secondStep.value = true;
				return;
			}
			await finish();
		} catch {
			error.value = t('errors.generic');
		} finally {
			busy.value = false;
			authStage.value = 'idle';
		}
	}

	async function finish() {
		busy.value = true;
		try {
			await session.load();
			if (session.status === 'anonymous') verifyMail.value = true;
			else {
				await showSignedIn();
				await router.push(returnTo(route.query) ?? { name: 'home' });
			}
		} catch {
			error.value = t('errors.generic');
		} finally {
			busy.value = false;
			authStage.value = 'idle';
		}
	}
</script>

<template>
	<TotpStep v-if="secondStep" @done="finish" @cancel="secondStep = false" />
	<form v-else class="flex flex-col gap-4" @submit.prevent="submit">
		<Field :label="t('auth.email')">
			<Input
				v-model="email"
				type="email"
				autocomplete="username"
				size="lg"
				:placeholder="t('auth.emailPlaceholder')"
				:disabled="!!props.email"
				required
			/>
		</Field>
		<Field :label="t('auth.password')">
			<PasswordInput
				v-model="password"
				size="lg"
				:autocomplete="
					kind === 'login' ? 'current-password' : 'new-password'
				"
				required
			/>
		</Field>
		<RouterLink
			v-if="kind === 'login' && session.instance?.smtp"
			:to="{ name: 'forgot-password' }"
			class="text-primary -mt-2 self-end text-sm underline"
			>{{ t('auth.forgotPassword') }}</RouterLink
		>
		<Alert v-if="error" status="danger" :title="t(`auth.${kind}Failed`)">{{
			error
		}}</Alert>
		<Alert v-if="verifyMail" status="success">{{
			t('auth.verifyMail')
		}}</Alert>
		<Button type="submit" size="lg" block :loading="busy">{{
			t(
				kind !== 'login' || !busy
					? `auth.${kind}Submit`
					: authStage === 'done'
						? 'auth.signedIn'
						: 'auth.signingIn'
			)
		}}</Button>
		<slot />
	</form>
</template>
