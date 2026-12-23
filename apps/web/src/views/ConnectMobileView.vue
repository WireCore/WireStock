<script setup lang="ts">
	import { ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { RouterLink, useRoute, useRouter } from 'vue-router';
	import { CircleCheck, Smartphone } from '@lucide/vue';
	import { Alert, Button } from '@wirecore/wirelayer-vue';
	import { api } from '../lib/api';
	import { clearConnectSignIn } from '../lib/connectSignIn';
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

	// Signed in: the next connect link may start the sign-in by itself again.
	// The click below stays: a link opened by another app looks the same.
	clearConnectSignIn();
</script>

<template>
	<section
		class="mx-auto flex max-w-md flex-col items-center gap-6 px-6 py-16 text-center"
	>
		<span class="ws-tile size-14 rounded-2xl">
			<component
				:is="redirectTo ? CircleCheck : Smartphone"
				class="size-6.5"
				aria-hidden="true"
			/>
		</span>
		<template v-if="redirectTo">
			<div class="flex flex-col gap-2">
				<h1 class="text-2xl font-semibold">{{ t('connect.done') }}</h1>
				<p class="text-muted">{{ t('connect.doneText') }}</p>
			</div>
			<div class="flex flex-wrap justify-center gap-3">
				<Button as-child size="lg"
					><a :href="redirectTo" data-testid="connect-open">{{
						t('connect.open')
					}}</a></Button
				>
				<Button as-child size="lg" variant="outline"
					><RouterLink
						:to="{ name: 'settings' }"
						data-testid="connect-devices"
						>{{ t('connect.devices') }}</RouterLink
					></Button
				>
			</div>
		</template>
		<template v-else>
			<div class="flex flex-col gap-2">
				<h1 class="text-2xl font-semibold">{{ t('connect.title') }}</h1>
				<p v-if="complete" class="text-muted">
					{{ t('connect.text') }}
				</p>
			</div>
			<Alert v-if="!complete" status="danger" class="text-start">{{
				t('connect.invalid')
			}}</Alert>
			<template v-else>
				<Alert v-if="error" status="danger" class="text-start">{{
					error
				}}</Alert>
				<div class="flex flex-wrap justify-center gap-3">
					<Button
						size="lg"
						data-testid="connect-confirm"
						:disabled="pending"
						@click="confirm"
						>{{ t('connect.confirm') }}</Button
					>
					<Button
						size="lg"
						variant="outline"
						type="button"
						@click="router.push({ name: 'home' })"
						>{{ t('common.cancel') }}</Button
					>
				</div>
			</template>
		</template>
	</section>
</template>
