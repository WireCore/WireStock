<script setup lang="ts">
	import { ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { Alert, Button, Field, Input } from '@wirecore/wirelayer-vue';
	import { authClient } from '../lib/authClient';

	// The second sign-in step: a TOTP code or a backup code.
	const emit = defineEmits<{ done: []; cancel: [] }>();

	const { t } = useI18n();
	const code = ref('');
	const backup = ref(false);
	const error = ref('');
	const busy = ref(false);

	async function submit() {
		error.value = '';
		busy.value = true;
		try {
			const body = { code: code.value.trim() };
			const result = backup.value
				? await authClient.twoFactor.verifyBackupCode(body)
				: await authClient.twoFactor.verifyTotp(body);
			if (result.error) {
				error.value =
					result.error.status === 429
						? t('twoFactor.rateLimited')
						: t('twoFactor.invalidCode');
				return;
			}
			emit('done');
		} catch {
			error.value = t('errors.generic');
		} finally {
			busy.value = false;
		}
	}

	function toggle() {
		backup.value = !backup.value;
		code.value = error.value = '';
	}
</script>

<template>
	<form
		data-testid="totp-form"
		class="flex flex-col gap-4"
		@submit.prevent="submit"
	>
		<h2 class="text-lg font-semibold">{{ t('twoFactor.stepTitle') }}</h2>
		<p>{{ t('twoFactor.stepSubtitle') }}</p>
		<Field
			:label="
				backup ? t('twoFactor.backupLabel') : t('twoFactor.codeLabel')
			"
		>
			<Input
				v-model="code"
				:inputmode="backup ? 'text' : 'numeric'"
				autocomplete="one-time-code"
				required
			/>
		</Field>
		<Alert v-if="error" status="danger">{{ error }}</Alert>
		<Button type="submit" block :loading="busy">{{
			t('twoFactor.stepSubmit')
		}}</Button>
		<Button type="button" variant="secondary" @click="toggle">{{
			backup ? t('twoFactor.useApp') : t('twoFactor.useBackup')
		}}</Button>
		<Button type="button" variant="secondary" @click="emit('cancel')">{{
			t('twoFactor.back')
		}}</Button>
	</form>
</template>
