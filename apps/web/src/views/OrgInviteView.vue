<script setup lang="ts">
	import { ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useRoute, useRouter } from 'vue-router';
	import { useQueryClient } from '@tanstack/vue-query';
	import { Alert, Button } from '@wirecore/wirelayer-vue';
	import { authClient } from '../lib/authClient';
	import { errorText, ok } from '../lib/errorText';

	const { t } = useI18n();
	const id = String(useRoute().params.id);
	const router = useRouter();
	const queryClient = useQueryClient();
	const error = ref('');

	async function accept() {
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
		}
	}
</script>

<template>
	<section class="flex max-w-xl flex-col gap-4 p-6">
		<h1 class="text-2xl font-semibold">{{ t('orgs.acceptTitle') }}</h1>
		<p>{{ t('orgs.acceptText') }}</p>
		<Alert v-if="error" status="danger">{{ error }}</Alert>
		<div>
			<Button @click="accept">{{ t('orgs.accept') }}</Button>
		</div>
	</section>
</template>
