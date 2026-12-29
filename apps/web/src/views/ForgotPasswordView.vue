<script setup lang="ts">
	import { ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { RouterLink } from 'vue-router';
	import { Alert, Button, Field, Input } from '@wirecore/wirelayer-vue';
	import AuthLayout from '../components/AuthLayout.vue';
	import { authClient } from '../lib/authClient';
	import { useSessionStore } from '../stores/session';

	const { t } = useI18n();
	const session = useSessionStore();

	const email = ref('');
	const error = ref('');
	const sent = ref(false);
	const busy = ref(false);

	async function submit() {
		error.value = '';
		busy.value = true;
		try {
			const result = await authClient.requestPasswordReset({
				email: email.value,
			});
			// The limit is per address, so it says nothing about the account;
			// every other answer reads the same, known address or not.
			if (result.error?.status === 429)
				error.value = t('errors.RATE_LIMIT');
			else sent.value = true;
		} catch {
			error.value = t('errors.generic');
		} finally {
			busy.value = false;
		}
	}
</script>

<template>
	<AuthLayout :title="t('forgot.title')" :subtitle="t('forgot.subtitle')">
		<Alert v-if="!session.instance?.smtp" status="info">{{
			t('forgot.noMail')
		}}</Alert>
		<Alert v-else-if="sent" status="success">{{ t('forgot.sent') }}</Alert>
		<form v-else class="flex flex-col gap-4" @submit.prevent="submit">
			<Field :label="t('auth.email')">
				<Input
					v-model="email"
					type="email"
					autocomplete="username"
					size="lg"
					:placeholder="t('auth.emailPlaceholder')"
					required
				/>
			</Field>
			<Alert v-if="error" status="danger" :title="t('forgot.failed')">{{
				error
			}}</Alert>
			<Button type="submit" size="lg" block :loading="busy">{{
				t('forgot.submit')
			}}</Button>
		</form>
		<template #footer>
			<RouterLink
				:to="{ name: 'login' }"
				class="text-primary underline"
				>{{ t('reset.toLogin') }}</RouterLink
			>
		</template>
	</AuthLayout>
</template>
