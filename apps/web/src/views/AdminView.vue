<script setup lang="ts">
	import { ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useMutation, useQuery } from '@tanstack/vue-query';
	import {
		Alert,
		Button,
		Field,
		Input,
		Switch,
	} from '@wirecore/wirelayer-vue';
	import CopyLink from '../components/CopyLink.vue';
	import { api } from '../lib/api';
	import { errorText } from '../lib/errorText';
	import { gql } from '../lib/graphql';
	import { meDocument } from '../lib/me';

	type AdminUser = {
		id: string;
		name: string;
		email: string;
		role: string | null;
		twoFactorEnabled: boolean | null;
	};
	const { t } = useI18n();
	const { data: me, isSuccess } = useQuery({
		queryKey: ['me'],
		queryFn: () => gql(meDocument),
	});
	const admin = () => me.value?.me.isInstanceAdmin === true;

	const { data: users } = useQuery({
		queryKey: ['admin-users'],
		queryFn: () => api<AdminUser[]>('/api/v1/admin/users'),
		enabled: () => admin(),
	});
	const { data: instance, refetch } = useQuery({
		queryKey: ['instance'],
		queryFn: () =>
			api<{ require2fa: boolean; smtp: boolean }>('/api/v1/instance'),
		enabled: () => admin(),
	});

	const error = ref('');
	const inviteEmail = ref('');
	const link = ref('');
	const resetLinks = ref<Record<string, string>>({});
	const onError = (e: unknown) => (error.value = errorText(e));

	const invite = useMutation({
		mutationFn: () =>
			api<{ link: string }>(
				'/api/v1/admin/invites',
				'POST',
				inviteEmail.value ? { email: inviteEmail.value } : {}
			),
		onSuccess: (r) => {
			error.value = '';
			link.value = r.link;
		},
		onError,
	});
	const reset = useMutation({
		mutationFn: async (userId: string) => ({
			userId,
			...(await api<{ link: string }>(
				`/api/v1/admin/users/${userId}/reset-link`,
				'POST'
			)),
		}),
		onSuccess: (r) => (resetLinks.value[r.userId] = r.link),
		onError,
	});
	const setRequire = useMutation({
		mutationFn: (require2fa: boolean) =>
			api('/api/v1/admin/settings', 'PUT', { require2fa }),
		onSuccess: () => {
			error.value = '';
			return refetch();
		},
		// `A-2FA`: the admin has no second factor yet.
		onError: async (e) => {
			onError(e);
			await refetch();
		},
	});
</script>

<template>
	<section class="flex max-w-3xl flex-col gap-6 p-6">
		<h1 class="text-2xl font-semibold">{{ t('admin.title') }}</h1>
		<Alert v-if="isSuccess && !admin()" status="warn">{{
			t('admin.adminsOnly')
		}}</Alert>
		<template v-else-if="admin()">
			<Alert v-if="error" status="danger">{{ error }}</Alert>

			<Switch
				:checked="instance?.require2fa ?? false"
				:description="t('admin.require2faHint')"
				@update:checked="(on: boolean) => setRequire.mutate(on)"
				>{{ t('admin.require2fa') }}</Switch
			>

			<h2 class="text-lg font-semibold">{{ t('admin.invite') }}</h2>
			<form
				class="flex items-end gap-2"
				@submit.prevent="invite.mutate()"
			>
				<Field :label="t('admin.inviteEmail')"
					><Input v-model="inviteEmail" type="email"
				/></Field>
				<Button type="submit">{{ t('admin.createInvite') }}</Button>
			</form>
			<CopyLink
				v-if="link"
				:link="link"
				testid="admin-invite-link"
				:label="t('common.copy')"
			/>

			<h2 class="text-lg font-semibold">{{ t('admin.users') }}</h2>
			<ul data-testid="admin-users" class="flex flex-col gap-3">
				<li v-for="user in users" :key="user.id">
					<div class="flex items-center gap-2">
						<span class="grow"
							>{{ user.name }} ({{ user.email }})</span
						>
						<Button
							variant="secondary"
							@click="reset.mutate(user.id)"
							>{{ t('admin.resetLink') }}</Button
						>
					</div>
					<CopyLink
						v-if="resetLinks[user.id]"
						:link="resetLinks[user.id]!"
						:label="t('common.copy')"
					/>
				</li>
			</ul>
		</template>
	</section>
</template>
