<script setup lang="ts">
	import { ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useRoute, useRouter } from 'vue-router';
	import {
		Alert,
		Button,
		Field,
		PasswordInput,
	} from '@wirecore/wirelayer-vue';
	import AuthLayout from '../components/AuthLayout.vue';
	import { authClient } from '../lib/authClient';

	const i18n = useI18n();
	const t = i18n.t.bind(i18n);
	const route = useRoute();
	const router = useRouter();
	// The reset links of the server are `/reset-password?token=…`.
	const token =
		typeof route.query.token === 'string' ? route.query.token : '';

	const password = ref('');
	const confirm = ref('');
	const error = ref('');
	const mismatch = ref('');
	const done = ref(false);
	const busy = ref(false);

	async function submit() {
		error.value = mismatch.value = '';
		if (password.value !== confirm.value) {
			mismatch.value = t('reset.mismatch');
			return;
		}
		busy.value = true;
		try {
			const result = await authClient.resetPassword({
				newPassword: password.value,
				token,
			});
			if (result.error) {
				const code = result.error.code;
				error.value =
					code === 'INVALID_TOKEN'
						? t('reset.invalid')
						: code && i18n.te(`errors.${code}`)
							? t(`errors.${code}`)
							: t('errors.generic');
			} else done.value = true;
		} catch {
			error.value = t('errors.generic');
		} finally {
			busy.value = false;
		}
	}
</script>

<template>
	<AuthLayout :title="t('reset.title')" :subtitle="t('reset.subtitle')">
		<Alert v-if="!token" status="danger" :title="t('reset.failed')">{{
			t('reset.missingToken')
		}}</Alert>
		<div v-else-if="done" class="flex flex-col gap-4">
			<Alert status="success">{{ t('reset.done') }}</Alert>
			<Button size="lg" block @click="router.push({ name: 'login' })">{{
				t('reset.toLogin')
			}}</Button>
		</div>
		<form v-else class="flex flex-col gap-4" @submit.prevent="submit">
			<Field :label="t('reset.newPassword')">
				<PasswordInput
					v-model="password"
					size="lg"
					autocomplete="new-password"
					required
				/>
			</Field>
			<Field :label="t('reset.confirm')" :error="mismatch">
				<PasswordInput
					v-model="confirm"
					size="lg"
					autocomplete="new-password"
					required
				/>
			</Field>
			<Alert v-if="error" status="danger" :title="t('reset.failed')">{{
				error
			}}</Alert>
			<Button type="submit" size="lg" block :loading="busy">{{
				t('reset.submit')
			}}</Button>
		</form>
	</AuthLayout>
</template>
