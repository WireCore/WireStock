<script setup lang="ts">
	import { ref } from 'vue';
	import QRCode from 'qrcode';
	import { useI18n } from 'vue-i18n';
	import { Download } from '@lucide/vue';
	import { useRoute, useRouter } from 'vue-router';
	import {
		Alert,
		Button,
		Checkbox,
		CopyButton,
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

	function download() {
		const link = document.createElement('a');
		link.href = `data:text/plain;charset=utf-8,${encodeURIComponent(
			backupCodes.value.join('\n') + '\n'
		)}`;
		link.download = 'wirestock-backup-codes.txt';
		link.click();
	}

	async function signOut() {
		await session.signOut();
		await router.push({ name: 'login' });
	}
</script>

<template>
	<AuthLayout
		:title="t('twoFactorSetup.title')"
		:subtitle="t(qr ? 'twoFactorSetup.scan' : 'twoFactorSetup.subtitle')"
	>
		<div v-if="confirmed" class="flex flex-col gap-4">
			<Alert status="success">{{ t('twoFactorSetup.ready') }}</Alert>
			<Button
				size="lg"
				block
				@click="router.push(returnTo(route.query) ?? '/')"
				>{{ t('twoFactorSetup.continue') }}</Button
			>
		</div>
		<form
			v-else-if="!qr"
			class="flex flex-col gap-4"
			@submit.prevent="start"
		>
			<Field :label="t('twoFactorSetup.password')">
				<PasswordInput
					v-model="password"
					size="lg"
					autocomplete="current-password"
					required
				/>
			</Field>
			<Alert
				v-if="error"
				status="danger"
				:title="t('twoFactorSetup.failed')"
				>{{ error }}</Alert
			>
			<Button type="submit" size="lg" block :loading="busy">{{
				t('twoFactorSetup.start')
			}}</Button>
		</form>
		<form v-else class="flex flex-col gap-4" @submit.prevent="confirm">
			<div class="flex flex-wrap items-center gap-5">
				<img
					:src="qr"
					:alt="t('twoFactorSetup.qrAlt')"
					class="size-37 shrink-0 rounded-lg bg-white"
				/>
				<section>
					<h2 class="text-sm font-semibold">
						{{ t('twoFactorSetup.backupTitle') }}
					</h2>
					<ul
						class="mt-2 grid grid-cols-2 gap-x-3.5 gap-y-1 font-mono"
					>
						<li v-for="backup in backupCodes" :key="backup">
							{{ backup }}
						</li>
					</ul>
					<div class="mt-2 flex items-center gap-2">
						<CopyButton
							:value="backupCodes.join('\n')"
							:label="t('twoFactorSetup.copy')"
						/>
						<Button
							type="button"
							variant="outline"
							size="sm"
							:leading-icon="Download"
							@click="download"
							>{{ t('twoFactorSetup.download') }}</Button
						>
					</div>
				</section>
			</div>
			<span class="text-muted text-[13px]">{{
				t('twoFactorSetup.backupHint')
			}}</span>
			<Checkbox v-model:checked="saved">{{
				t('twoFactorSetup.saved')
			}}</Checkbox>
			<Field :label="t('twoFactorSetup.code')">
				<Input
					v-model="code"
					size="lg"
					mono
					placeholder="123456"
					inputmode="numeric"
					autocomplete="one-time-code"
					required
				/>
			</Field>
			<Alert
				v-if="error"
				status="danger"
				:title="t('twoFactorSetup.failed')"
				>{{ error }}</Alert
			>
			<Button
				type="submit"
				size="lg"
				block
				:loading="busy"
				:disabled="!saved"
				>{{ t('twoFactorSetup.confirm') }}</Button
			>
		</form>
		<template #footer>
			<Button variant="text" @click="signOut">{{
				t('app.signOut')
			}}</Button>
		</template>
	</AuthLayout>
</template>
