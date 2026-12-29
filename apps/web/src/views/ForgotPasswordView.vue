<script setup lang="ts">
	import { nextTick, ref } from 'vue';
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
	const done = ref<HTMLElement>();

	async function submit() {
		error.value = '';
		busy.value = true;
		try {
			const result = await authClient.requestPasswordReset({
				email: email.value,
			});
			// The limit is per address and a failed send answers 200, so
			// neither 429 nor 5xx says anything about the account; every other
			// answer reads the same, known address or not.
			const status = result.error?.status ?? 200;
			if (status === 429) error.value = t('errors.RATE_LIMIT');
			else if (status >= 500) error.value = t('errors.generic');
			else {
				sent.value = true;
				// The form is gone: focus and announce the answer.
				await nextTick();
				done.value?.focus();
			}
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
		<div v-else-if="sent" ref="done" tabindex="-1">
			<Alert status="success">{{ t('forgot.sent') }}</Alert>
		</div>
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
