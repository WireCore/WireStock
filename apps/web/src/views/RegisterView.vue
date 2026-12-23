<script setup lang="ts">
	import { computed, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { RouterLink, useRoute, useRouter } from 'vue-router';
	import { Alert, Button } from '@wirecore/wirelayer-vue';
	import AuthForm from '../components/AuthForm.vue';
	import AuthLayout from '../components/AuthLayout.vue';
	import { api, ApiError } from '../lib/api';
	import { useSessionStore } from '../stores/session';

	type Invite = {
		email: string | null;
		kind: 'instance' | 'space' | 'organization';
	};

	const { t } = useI18n();
	const route = useRoute();
	const router = useRouter();
	const session = useSessionStore();

	const invite = computed(() => {
		const value = route.query.invite;
		return typeof value === 'string' ? value : undefined;
	});
	// With open registration an account needs no invitation.
	const needsInvite = computed(
		() => !invite.value && session.instance?.registration !== 'open'
	);

	// `undefined` while asking, `null` for an unknown, used or expired link.
	const found = ref<Invite | null>();
	if (invite.value) {
		api<Invite>(`/api/v1/invites/${encodeURIComponent(invite.value)}`)
			.then((value) => (found.value = value))
			.catch((error: unknown) => {
				// Any other failure: the form without prefill, sign-up decides.
				found.value =
					error instanceof ApiError && error.code === 'NOT_FOUND'
						? null
						: { email: null, kind: 'instance' };
			});
	}
	// Someone with an account signs in and accepts there.
	const orgInvite = computed(() => found.value?.kind === 'organization');
</script>

<template>
	<AuthLayout
		:title="t('auth.registerTitle')"
		:subtitle="t('auth.registerSubtitle')"
	>
		<Alert
			v-if="needsInvite"
			status="warn"
			:title="t('auth.missingInviteTitle')"
			>{{ t('auth.missingInvite') }}</Alert
		>
		<Alert
			v-else-if="found === null"
			status="warn"
			:title="t('auth.invalidInviteTitle')"
			>{{ t('auth.invalidInvite') }}</Alert
		>
		<AuthForm
			v-else-if="!invite || found"
			kind="register"
			:invite-token="invite"
			:email="found?.email ?? undefined"
		/>
		<template #footer>
			<Button
				v-if="found === null || needsInvite"
				variant="outline"
				@click="router.push({ name: 'login' })"
				>{{ t('auth.toLogin') }}</Button
			>
			<RouterLink
				v-else
				:to="{
					name: 'login',
					query: orgInvite ? { to: `/org-invite/${invite}` } : {},
				}"
				class="text-primary underline"
				>{{
					t(orgInvite ? 'auth.haveAccount' : 'auth.toLogin')
				}}</RouterLink
			>
		</template>
	</AuthLayout>
</template>
