<script setup lang="ts">
	import { ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useRoute, useRouter } from 'vue-router';
	import { Alert, Button } from '@wirecore/wirelayer-vue';
	import { api } from '../lib/api';
	import { errorText } from '../lib/errorText';

	const { t } = useI18n();
	const router = useRouter();
	const { challenge, state, redirect } = useRoute().query;
	// The server checks them; this only spares a request for a broken link.
	const complete = [challenge, state, redirect].every(
		(v) => typeof v === 'string' && v !== ''
	);
	const error = ref('');
	const redirectTo = ref('');
	const pending = ref(false);

	async function confirm() {
		pending.value = true;
		try {
			({ redirectTo: redirectTo.value } = await api<{
				redirectTo: string;
			}>('/api/v1/mobile/codes', 'POST', { challenge, state, redirect }));
			// Back into the app; the link below if the browser blocks it.
			window.open(redirectTo.value, '_self');
		} catch (e) {
			error.value = errorText(e);
		} finally {
			pending.value = false;
		}
	}
</script>

<template>
	<section class="flex max-w-xl flex-col gap-4 p-6">
		<h1 class="text-2xl font-semibold">{{ t('connect.title') }}</h1>
		<Alert v-if="!complete" status="danger">{{
			t('connect.invalid')
		}}</Alert>
		<template v-else-if="redirectTo">
			<Alert status="success">{{ t('connect.done') }}</Alert>
			<div>
				<a
					:href="redirectTo"
					data-testid="connect-open"
					class="underline"
					>{{ t('connect.open') }}</a
				>
			</div>
		</template>
		<template v-else>
			<p>{{ t('connect.text') }}</p>
			<Alert v-if="error" status="danger">{{ error }}</Alert>
			<div class="flex gap-2">
				<Button
					data-testid="connect-confirm"
					:disabled="pending"
					@click="confirm"
					>{{ t('connect.confirm') }}</Button
				>
				<Button
					variant="secondary"
					type="button"
					@click="router.push({ name: 'home' })"
					>{{ t('common.cancel') }}</Button
				>
			</div>
		</template>
	</section>
</template>
