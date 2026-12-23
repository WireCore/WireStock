<script setup lang="ts">
	import { ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useMutation, useQuery } from '@tanstack/vue-query';
	import { KeyRound } from '@lucide/vue';
	import {
		Alert,
		Avatar,
		Button,
		Card,
		Field,
		Input,
		PageHeader,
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
	<section class="flex flex-col gap-7 p-6">
		<PageHeader :title="t('admin.title')" />
		<Alert v-if="isSuccess && !admin()" status="warn">{{
			t('admin.adminsOnly')
		}}</Alert>
		<template v-else-if="admin()">
			<Alert v-if="error" status="danger">{{ error }}</Alert>
			<div class="ws-two">
				<section class="flex min-w-0 flex-col gap-3">
					<h2 class="text-base font-semibold">
						{{ t('admin.users') }}
					</h2>
					<ul data-testid="admin-users" class="ws-list">
						<li
							v-for="user in users"
							:key="user.id"
							class="flex flex-col gap-2 py-3"
						>
							<div class="flex items-center gap-3">
								<Avatar
									:name="user.name"
									size="md"
									aria-hidden="true"
								/>
								<span class="flex min-w-0 grow flex-col">
									<span class="truncate">{{
										user.name
									}}</span>
									<span class="text-muted truncate text-sm">{{
										user.email
									}}</span>
								</span>
								<Button
									variant="outline"
									size="sm"
									:leading-icon="KeyRound"
									:aria-label="
										t('admin.resetLinkOf', {
											name: user.name,
										})
									"
									:disabled="reset.isPending.value"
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
				</section>

				<div class="flex min-w-0 flex-col gap-7">
					<section class="flex flex-col gap-3">
						<h2 class="text-base font-semibold">
							{{ t('admin.security') }}
						</h2>
						<Switch
							:checked="instance?.require2fa ?? false"
							:description="t('admin.require2faHint')"
							@update:checked="
								(on: boolean) => setRequire.mutate(on)
							"
							>{{ t('admin.require2fa') }}</Switch
						>
					</section>
					<Card :title="t('admin.invite')" title-tag="h2">
						<form
							class="flex flex-col gap-4"
							@submit.prevent="invite.mutate()"
						>
							<Field :label="t('auth.email')" optional
								><Input
									v-model="inviteEmail"
									type="email"
									placeholder="name@example.com"
							/></Field>
							<div>
								<Button
									type="submit"
									:disabled="invite.isPending.value"
									>{{ t('admin.createInvite') }}</Button
								>
							</div>
							<CopyLink
								v-if="link"
								:link="link"
								testid="admin-invite-link"
								:label="t('common.copy')"
							/>
						</form>
					</Card>
				</div>
			</div>
		</template>
	</section>
</template>
