<script setup lang="ts">
	import { ref } from 'vue';
	import QRCode from 'qrcode';
	import { useI18n } from 'vue-i18n';
	import { useRoute, useRouter } from 'vue-router';
	import {
		Alert,
		Button,
		Checkbox,
		Field,
		Input,
		PasswordInput,
	} from '@wirecore/wirelayer-vue';
	import AuthLayout from '../components/AuthLayout.vue';
	import { authClient } from '../lib/authClient';
	import { returnTo } from '../lib/returnTo';
	import { useSessionStore } from '../stores/session';

	const { t } = useI18n();
	const route = useRoute();
	const router = useRouter();
	const session = useSessionStore();

	const password = ref('');
	const code = ref('');
	const qr = ref('');
	// Shown once, right after enabling; kept until the user confirms saving them.
	const backupCodes = ref<string[]>([]);
	const saved = ref(false);
	const confirmed = ref(false);
	const error = ref('');
	const busy = ref(false);

	async function start() {
		error.value = '';
		busy.value = true;
		try {
			const result = await authClient.twoFactor.enable({
				password: password.value,
			});
			if (result.error || !result.data || !('totpURI' in result.data)) {
				error.value = t('errors.generic');
				return;
			}
			qr.value = await QRCode.toDataURL(result.data.totpURI);
			backupCodes.value = result.data.backupCodes;
		} catch {
			error.value = t('errors.generic');
		} finally {
			busy.value = false;
		}
	}

	async function confirm() {
		error.value = '';
		busy.value = true;
		try {
			const result = await authClient.twoFactor.verifyTotp({
				code: code.value.trim(),
			});
			if (result.error) {
				error.value = t('twoFactor.invalidCode');
				return;
			}
			confirmed.value = true;
			await session.load();
		} catch {
			error.value = t('errors.generic');
		} finally {
			busy.value = false;
		}
	}

	async function signOut() {
		await session.signOut();
		await router.push({ name: 'login' });
	}
</script>

<template>
	<AuthLayout
		:title="t('twoFactorSetup.title')"
		:subtitle="t('twoFactorSetup.subtitle')"
	>
		<div v-if="confirmed" class="flex flex-col gap-4">
			<Alert status="success">{{ t('twoFactorSetup.ready') }}</Alert>
			<Button block @click="router.push(returnTo(route.query) ?? '/')">{{
				t('twoFactorSetup.continue')
			}}</Button>
		</div>
		<form
			v-else-if="!qr"
			class="flex flex-col gap-4"
			@submit.prevent="start"
		>
			<Field :label="t('twoFactorSetup.password')">
				<PasswordInput
					v-model="password"
					autocomplete="current-password"
					required
				/>
			</Field>
			<Alert v-if="error" status="danger">{{ error }}</Alert>
			<Button type="submit" block :loading="busy">{{
				t('twoFactorSetup.start')
			}}</Button>
		</form>
		<form v-else class="flex flex-col gap-4" @submit.prevent="confirm">
			<p>{{ t('twoFactorSetup.scan') }}</p>
			<img
				:src="qr"
				:alt="t('twoFactorSetup.qrAlt')"
				class="mx-auto size-48"
			/>
			<section class="flex flex-col gap-2">
				<h3 class="font-semibold">
					{{ t('twoFactorSetup.backupTitle') }}
				</h3>
				<p>{{ t('twoFactorSetup.backupHint') }}</p>
				<ul class="grid grid-cols-2 gap-1 font-mono">
					<li v-for="backup in backupCodes" :key="backup">
						{{ backup }}
					</li>
				</ul>
				<Checkbox v-model="saved" :label="t('twoFactorSetup.saved')" />
			</section>
			<Field :label="t('twoFactorSetup.code')">
				<Input
					v-model="code"
					inputmode="numeric"
					autocomplete="one-time-code"
					required
				/>
			</Field>
			<Alert v-if="error" status="danger">{{ error }}</Alert>
			<Button type="submit" block :loading="busy" :disabled="!saved">{{
				t('twoFactorSetup.confirm')
			}}</Button>
		</form>
		<template #footer>
			<Button variant="secondary" @click="signOut">{{
				t('app.signOut')
			}}</Button>
		</template>
	</AuthLayout>
</template>
