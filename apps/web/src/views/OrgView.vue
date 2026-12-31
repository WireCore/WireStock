<script setup lang="ts">
	import { computed, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useRoute, useRouter } from 'vue-router';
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
		confirm,
	} from '@wirecore/wirelayer-vue';
	import CopyLink from '../components/CopyLink.vue';
	import FieldsEntry from '../components/fields/FieldsEntry.vue';
	import TeamsPanel from '../components/org/TeamsPanel.vue';
	import type { OrgMember } from '../components/org/types';
	import { authClient } from '../lib/authClient';
	import { errorText, ok } from '../lib/errorText';
	import { gql } from '../lib/graphql';
	import { meDocument } from '../lib/me';
	import { spacesQuery } from '../lib/spaces';
	import WireCloudManage from '../components/org/WireCloudManage.vue';
	import { useSessionStore } from '../stores/session';

	type Role = 'owner' | 'admin' | 'member';
	const { t } = useI18n();
	const id = String(useRoute().params.id);
	const router = useRouter();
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

	const { data: spaces } = useQuery({
		queryKey: ['spaces', id],
		queryFn: () => gql(spacesQuery, { organizationId: id }),
	});
	/// The custom fields of the catalog are reached through a space.
	const managed = computed(() =>
		spaces.value?.spaces.find((s) => s.myRole === 'manager')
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
	type Member = NonNullable<typeof members.value>[number];
	const own = (m: Member) => m.userId === me.value?.me.id;
	// The only owner stays until another one exists (better-auth refuses
	// removing them, not demoting them).
	const onlyOwner = (m: Member) =>
		m.role === 'owner' &&
		members.value?.filter((x) => x.role === 'owner').length === 1;
	const RANK: Role[] = ['member', 'admin', 'owner'];
	// Bumped to put a role select back to the saved role.
	const roleReset = ref(0);

	const setRole = useMutation({
		mutationFn: (v: { member: Member; role: Role }) =>
			ok(
				authClient.organization.updateMemberRole({
					memberId: v.member.id,
					role: v.role,
					organizationId: id,
				})
			),
		onSuccess: async (_, v) => {
			error.value = '';
			await refresh();
			if (own(v.member))
				await queryClient.invalidateQueries({ queryKey: ['me'] });
		},
		onError: (e) => {
			roleReset.value++;
			onError(e);
		},
	});
	const removeMember = useMutation({
		mutationFn: (member: Member) =>
			ok(
				authClient.organization.removeMember({
					memberIdOrEmail: member.id,
					organizationId: id,
				})
			),
		onSuccess: async (_, member) => {
			error.value = '';
			if (!own(member)) return refresh();
			await queryClient.invalidateQueries({ queryKey: ['me'] });
			await router.push({ name: 'orgs' });
		},
		onError,
	});
	const cancel = useMutation({
		mutationFn: (invitationId: string) =>
			ok(authClient.organization.cancelInvitation({ invitationId })),
		onSuccess: (_, invitationId) => {
			if (newLink.value === linkOf(invitationId)) newLink.value = '';
			return refresh();
		},
		onError,
	});

	async function changeRole(m: Member, role: Role) {
		if (own(m) && RANK.indexOf(role) < RANK.indexOf(m.role)) {
			const ok = await confirm({
				title: t('orgs.selfDemoteTitle'),
				description: t('orgs.selfDemote'),
				status: 'warn',
				confirmLabel: t('spaces.changeRole'),
				cancelLabel: t('common.cancel'),
			});
			if (!ok) {
				roleReset.value++;
				return;
			}
		}
		setRole.mutate({ member: m, role });
	}
	async function remove(m: Member) {
		const ok = await confirm(
			own(m)
				? {
						title: t('orgs.leaveTitle'),
						description: t('orgs.leaveText'),
						status: 'danger',
						confirmLabel: t('orgs.leave'),
						cancelLabel: t('common.cancel'),
					}
				: {
						title: t('orgs.removeTitle', { name: m.user.name }),
						description: t('orgs.removeText', {
							name: m.user.name,
						}),
						status: 'danger',
						confirmLabel: t('orgs.remove'),
						cancelLabel: t('common.cancel'),
					}
		);
		if (ok) removeMember.mutate(m);
	}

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
								class="flex flex-col gap-1 py-2"
								data-testid="org-member"
							>
								<div class="flex min-h-12 items-center gap-3">
									<Avatar
										:name="m.user.name"
										:src="m.user.image ?? undefined"
										size="md"
										aria-hidden="true"
									/>
									<span class="flex min-w-0 grow flex-col">
										<span class="truncate">{{
											m.user.name
										}}</span>
										<span
											class="text-muted truncate text-sm"
											>{{ m.user.email }}</span
										>
									</span>
									<template v-if="canManage">
										<div class="w-36 shrink-0">
											<NativeSelect
												:key="`${m.role}:${roleReset}`"
												:model-value="m.role"
												:disabled="onlyOwner(m)"
												:aria-describedby="
													onlyOwner(m)
														? `only-owner-${m.id}`
														: undefined
												"
												:items="roleItems"
												:aria-label="
													t('orgs.roleOf', {
														name: m.user.name,
													})
												"
												@update:model-value="
													(r: string) =>
														changeRole(m, r as Role)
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
											:disabled="onlyOwner(m)"
											:aria-describedby="
												onlyOwner(m)
													? `only-owner-${m.id}`
													: undefined
											"
											@click="remove(m)"
											>{{ t('orgs.remove') }}</Button
										>
									</template>
									<Badge v-else variant="outline">{{
										t(`orgRoles.${m.role}`)
									}}</Badge>
								</div>
								<p
									v-if="canManage && onlyOwner(m)"
									:id="`only-owner-${m.id}`"
									class="text-muted text-sm"
								>
									{{ t('orgs.lastOwner') }}
								</p>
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
					<FieldsEntry v-if="managed" :space-id="managed.id" />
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
