<script setup lang="ts">
	import { computed, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useRoute } from 'vue-router';
	import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
	import { Mail, UserPlus } from '@lucide/vue';
	import {
		Alert,
		Avatar,
		Badge,
		Button,
		Dialog,
		DialogContent,
		Field,
		Input,
		NativeSelect,
		PageHeader,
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

	const inviting = ref(false);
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
			inviting.value = false;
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
	<section class="flex flex-col gap-7 p-6">
		<Alert v-if="me && !membership" status="danger">{{
			t('errors.NOT_FOUND')
		}}</Alert>
		<template v-else-if="membership">
			<PageHeader
				:title="membership.organization.name"
				:status="t(`orgRoles.${membership.role}`)"
				status-variant="outline"
			>
				<template v-if="canManage" #actions>
					<Button
						:leading-icon="UserPlus"
						data-testid="org-invite"
						@click="((error = ''), (inviting = true))"
						>{{ t('orgs.invite') }}</Button
					>
				</template>
			</PageHeader>
			<WireCloudManage v-if="session.wirecloud" />
			<Alert v-if="error && !inviting" status="danger">{{ error }}</Alert>

			<div class="ws-two">
				<div class="flex min-w-0 flex-col gap-9">
					<section class="flex flex-col gap-3">
						<h2 class="text-base font-semibold">
							{{ t('orgs.members') }}
						</h2>
						<ul class="ws-list">
							<li
								v-for="m in members"
								:key="m.id"
								class="flex min-h-16 items-center gap-3 py-2"
								data-testid="org-member"
							>
								<Avatar
									:name="m.user.name"
									size="md"
									aria-hidden="true"
								/>
								<span class="flex min-w-0 grow flex-col">
									<span class="truncate">{{
										m.user.name
									}}</span>
									<span class="text-muted truncate text-sm">{{
										m.user.email
									}}</span>
								</span>
								<template v-if="canManage">
									<div class="w-36 shrink-0">
										<NativeSelect
											:model-value="m.role"
											:items="roleItems"
											:aria-label="
												t('orgs.roleOf', {
													name: m.user.name,
												})
											"
											@update:model-value="
												(r: string) =>
													setRole.mutate({
														memberId: m.id,
														role: r as Role,
													})
											"
										/>
									</div>
									<Button
										variant="text"
										size="sm"
										:aria-label="
											t('orgs.removeOf', {
												name: m.user.name,
											})
										"
										@click="removeMember.mutate(m.id)"
										>{{ t('orgs.remove') }}</Button
									>
								</template>
								<Badge v-else variant="outline">{{
									t(`orgRoles.${m.role}`)
								}}</Badge>
							</li>
						</ul>
					</section>

					<section
						v-if="canManage && (invitations?.length || newLink)"
						class="flex flex-col gap-3"
					>
						<h2 class="text-base font-semibold">
							{{ t('orgs.invitations') }}
						</h2>
						<ul class="ws-list">
							<li
								v-for="i in invitations"
								:key="i.id"
								class="flex flex-col gap-2 py-3"
								data-testid="org-invitation"
							>
								<div class="flex items-center gap-3">
									<span class="ws-tile">
										<Mail
											class="size-5"
											aria-hidden="true"
										/>
									</span>
									<span class="min-w-0 grow truncate">{{
										i.email
									}}</span>
									<Badge variant="outline">{{
										t(`orgRoles.${i.role}`)
									}}</Badge>
									<Button
										variant="text"
										size="sm"
										:aria-label="
											t('spaces.revokeInviteOf', {
												email: i.email,
											})
										"
										@click="cancel.mutate(i.id)"
										>{{ t('spaces.revoke') }}</Button
									>
								</div>
								<!-- The new one shows once, below with its hint. -->
								<CopyLink
									v-if="linkOf(i.id) !== newLink"
									:link="linkOf(i.id)"
									:label="t('common.copy')"
								/>
							</li>
						</ul>
						<div v-if="newLink" class="flex flex-col gap-2">
							<p class="text-muted text-sm">
								{{ t('orgs.inviteLinkHint') }}
							</p>
							<CopyLink
								:link="newLink"
								testid="org-invite-link"
								:label="t('common.copy')"
							/>
						</div>
					</section>
				</div>

				<TeamsPanel
					:organization-id="id"
					:members="members ?? []"
					:can-manage="canManage"
				/>
			</div>

			<Dialog
				v-if="canManage"
				:open="inviting"
				@update:open="(open: boolean) => (inviting = open)"
			>
				<DialogContent :title="t('orgs.inviteTitle')" :icon="UserPlus">
					<form
						id="org-invite-form"
						class="flex flex-col gap-4"
						@submit.prevent="invite.mutate()"
					>
						<Alert v-if="error" status="danger">{{ error }}</Alert>
						<Field :label="t('auth.email')"
							><Input
								v-model="email"
								type="email"
								required
								placeholder="name@example.com"
								data-autofocus
						/></Field>
						<Field :label="t('spaces.role')"
							><NativeSelect v-model="role" :items="roleItems"
						/></Field>
					</form>
					<template #footer>
						<Button variant="outline" @click="inviting = false">{{
							t('common.cancel')
						}}</Button>
						<Button
							type="submit"
							form="org-invite-form"
							:disabled="invite.isPending.value"
							>{{ t('orgs.invite') }}</Button
						>
					</template>
				</DialogContent>
			</Dialog>
		</template>
	</section>
</template>
