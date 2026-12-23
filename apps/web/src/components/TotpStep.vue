<script setup lang="ts">
	import { inject, onUnmounted, ref, watchEffect } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { ChevronLeft } from '@lucide/vue';
	import { Button, Field, Input } from '@wirecore/wirelayer-vue';
	import { authClient } from '../lib/authClient';
	import { authHeadingKey } from '../lib/authHeading';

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

	// The layout's heading becomes the step's while it is shown.
	const heading = inject(authHeadingKey, null);
	watchEffect(() => {
		if (heading)
			heading.value = {
				title: t('twoFactor.stepTitle'),
				subtitle: t(
					backup.value
						? 'twoFactor.backupSubtitle'
						: 'twoFactor.stepSubtitle'
				),
			};
	});
	onUnmounted(() => {
		if (heading) heading.value = null;
	});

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
		<Field
			:label="
				backup ? t('twoFactor.backupLabel') : t('twoFactor.codeLabel')
			"
			:error="error"
		>
			<Input
				v-model="code"
				size="lg"
				mono
				:inputmode="backup ? 'text' : 'numeric'"
				autocomplete="one-time-code"
				required
			/>
		</Field>
		<Button type="submit" size="lg" block :loading="busy">{{
			t('twoFactor.stepSubmit')
		}}</Button>
		<Button
			type="button"
			variant="outline"
			size="lg"
			block
			@click="toggle"
			>{{
				backup ? t('twoFactor.useApp') : t('twoFactor.useBackup')
			}}</Button
		>
		<Button
			type="button"
			variant="text"
			class="self-start"
			:leading-icon="ChevronLeft"
			@click="emit('cancel')"
			>{{ t('twoFactor.back') }}</Button
		>
	</form>
</template>
