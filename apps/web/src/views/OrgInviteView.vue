<script setup lang="ts">
	import { ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useRoute, useRouter } from 'vue-router';
	import { useQueryClient } from '@tanstack/vue-query';
	import { Mail } from '@lucide/vue';
	import { Alert, Button } from '@wirecore/wirelayer-vue';
	import { authClient } from '../lib/authClient';
	import { errorText, ok } from '../lib/errorText';

	const { t } = useI18n();
	const id = String(useRoute().params.id);
	const router = useRouter();
	const queryClient = useQueryClient();
	const error = ref('');
	const pending = ref(false);

	async function accept() {
		pending.value = true;
		error.value = '';
		try {
			const result = (await ok(
				authClient.organization.acceptInvitation({ invitationId: id })
			)) as { member?: { organizationId: string } };
			await queryClient.invalidateQueries({ queryKey: ['me'] });
			await router.push(
				result.member
					? {
							name: 'org',
							params: { id: result.member.organizationId },
						}
					: { name: 'orgs' }
			);
		} catch (e) {
			error.value = errorText(e);
		} finally {
			pending.value = false;
		}
	}
</script>

<template>
	<section
		class="mx-auto flex max-w-md flex-col items-center gap-6 px-6 py-16 text-center"
	>
		<span class="ws-tile size-14 rounded-2xl">
			<Mail class="size-6.5" aria-hidden="true" />
		</span>
		<div class="flex flex-col gap-2">
			<h1 class="text-2xl font-semibold">{{ t('orgs.acceptTitle') }}</h1>
			<p class="text-muted">{{ t('orgs.acceptText') }}</p>
		</div>
		<Alert v-if="error" status="danger" class="text-start">{{
			error
		}}</Alert>
		<Button
			size="lg"
			:loading="pending"
			:disabled="pending"
			@click="accept"
			>{{ t('orgs.accept') }}</Button
		>
	</section>
</template>
