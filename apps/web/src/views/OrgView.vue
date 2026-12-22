<script setup lang="ts">
	import { computed, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useRoute } from 'vue-router';
	import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
	import {
		Alert,
		Button,
		Field,
		Input,
		NativeSelect,
	} from '@wirecore/wirelayer-vue';
	import CopyLink from '../components/CopyLink.vue';
	import TeamsPanel from '../components/org/TeamsPanel.vue';
	import type { OrgMember } from '../components/org/types';
	import { authClient } from '../lib/authClient';
	import { errorText, ok } from '../lib/errorText';
	import { gql } from '../lib/graphql';
	import { meDocument } from '../lib/me';
	import WireCloudManage from '../components/org/WireCloudManage.vue';
	import { useSessionStore } from '../stores/session';

	type Role = 'owner' | 'admin' | 'member';
	const { t } = useI18n();
	const id = String(useRoute().params.id);
	const session = useSessionStore();
	const queryClient = useQueryClient();

	const { data: me } = useQuery({
		queryKey: ['me'],
		queryFn: () => gql(meDocument),
	});
	const membership = computed(() =>
		me.value?.me.organizations.find((m) => m.organization.id === id)
	);
	// Organisations are managed in WireCloud there.
	const canManage = computed(
		() =>
			!session.wirecloud &&
			['owner', 'admin'].includes(membership.value?.role ?? '')
	);

	const { data: members } = useQuery({
		queryKey: ['org-members', id],
		queryFn: async () =>
			(
				(await ok(
					authClient.organization.listMembers({
						query: { organizationId: id },
					})
				)) as { members: (OrgMember & { id: string; role: Role })[] }
			).members,
	});
	const { data: invitations } = useQuery({
		queryKey: ['org-invitations', id],
		queryFn: async () =>
			(
				(await ok(
					authClient.organization.listInvitations({
						query: { organizationId: id },
					})
				)) as {
					id: string;
					email: string;
					role: Role;
					status: string;
				}[]
			).filter((i) => i.status === 'pending'),
		enabled: canManage,
	});

	const email = ref('');
	const role = ref<Role>('member');
	const error = ref('');
	const newLink = ref('');
	// Without SMTP better-auth sends nothing: the link is shown to copy.
	const linkOf = (invitationId: string) =>
		`${location.origin}/org-invite/${invitationId}`;
	const refresh = () =>
		Promise.all(
			['org-members', 'org-invitations'].map((k) =>
				queryClient.invalidateQueries({ queryKey: [k, id] })
			)
		);
	const onError = (e: unknown) => (error.value = errorText(e));

	const invite = useMutation({
		mutationFn: () =>
			ok(
				authClient.organization.inviteMember({
					email: email.value,
					role: role.value,
					organizationId: id,
				})
			),
		onSuccess: async (result) => {
			error.value = '';
			email.value = '';
			newLink.value = linkOf((result as { id: string }).id);
			await refresh();
		},
		onError,
	});
	const setRole = useMutation({
		mutationFn: (v: { memberId: string; role: Role }) =>
			ok(
				authClient.organization.updateMemberRole({
					...v,
					organizationId: id,
				})
			),
		onSuccess: refresh,
		onError,
	});
	const removeMember = useMutation({
		mutationFn: (memberId: string) =>
			ok(
				authClient.organization.removeMember({
					memberIdOrEmail: memberId,
					organizationId: id,
				})
			),
		onSuccess: refresh,
		onError,
	});
	const cancel = useMutation({
		mutationFn: (invitationId: string) =>
			ok(authClient.organization.cancelInvitation({ invitationId })),
		onSuccess: refresh,
		onError,
	});

	const roleItems = computed(() =>
		(['member', 'admin', 'owner'] as const).map((r) => ({
			value: r,
			label: t(`orgRoles.${r}`),
		}))
	);
</script>

<template>
	<section class="flex max-w-3xl flex-col gap-6 p-6">
		<Alert v-if="me && !membership" status="danger">{{
			t('errors.NOT_FOUND')
		}}</Alert>
		<template v-else-if="membership">
			<h1 class="text-2xl font-semibold">
				{{ membership.organization.name }}
			</h1>
			<Alert v-if="error" status="danger">{{ error }}</Alert>
			<WireCloudManage v-if="session.wirecloud" />

			<h2 class="text-lg font-semibold">{{ t('orgs.members') }}</h2>
			<ul class="flex flex-col gap-2">
				<li
					v-for="m in members"
					:key="m.id"
					class="flex items-center gap-2"
				>
					<span class="grow"
						>{{ m.user.name }} ({{ m.user.email }})</span
					>
					<NativeSelect
						v-if="canManage"
						:model-value="m.role"
						:items="roleItems"
						@update:model-value="
							(r: string) =>
								setRole.mutate({
									memberId: m.id,
									role: r as Role,
								})
						"
					/>
					<span v-else>{{ t(`orgRoles.${m.role}`) }}</span>
					<Button
						v-if="canManage"
						variant="secondary"
						@click="removeMember.mutate(m.id)"
						>{{ t('orgs.remove') }}</Button
					>
				</li>
			</ul>

			<template v-if="canManage">
				<form
					class="flex items-end gap-2"
					@submit.prevent="invite.mutate()"
				>
					<Field :label="t('auth.email')"
						><Input v-model="email" type="email" required
					/></Field>
					<Field :label="t('spaces.role')"
						><NativeSelect v-model="role" :items="roleItems"
					/></Field>
					<Button type="submit">{{ t('orgs.invite') }}</Button>
				</form>
				<div v-if="newLink" class="flex flex-col gap-2">
					<p>{{ t('orgs.inviteLinkHint') }}</p>
					<CopyLink
						:link="newLink"
						testid="org-invite-link"
						:label="t('common.copy')"
					/>
				</div>
				<template v-if="invitations?.length">
					<h2 class="text-lg font-semibold">
						{{ t('orgs.invitations') }}
					</h2>
					<ul class="flex flex-col gap-3">
						<li v-for="i in invitations" :key="i.id">
							<div class="flex items-center gap-2">
								<span class="grow"
									>{{ i.email }} ·
									{{ t(`orgRoles.${i.role}`) }}</span
								>
								<Button
									variant="secondary"
									@click="cancel.mutate(i.id)"
									>{{ t('spaces.revoke') }}</Button
								>
							</div>
							<CopyLink
								:link="linkOf(i.id)"
								:label="t('common.copy')"
							/>
						</li>
					</ul>
				</template>
			</template>

			<TeamsPanel
				:organization-id="id"
				:members="members ?? []"
				:can-manage="canManage"
			/>
		</template>
	</section>
</template>
