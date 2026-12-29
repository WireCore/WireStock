<script setup lang="ts">
	import { computed, ref, watch } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useRoute, useRouter } from 'vue-router';
	import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
	import { Mail, Users } from '@lucide/vue';
	import {
		Alert,
		Avatar,
		Badge,
		Button,
		Card,
		DataList,
		DataListItem,
		Field,
		Input,
		NativeSelect,
		SegmentedControl,
		SegmentedControlItem,
		confirm,
	} from '@wirecore/wirelayer-vue';
	import CopyLink from '../components/CopyLink.vue';
	import { authClient } from '../lib/authClient';
	import { errorText } from '../lib/errorText';
	import { gql } from '../lib/graphql';
	import { meDocument } from '../lib/me';
	import {
		effectiveRole,
		ownsSpace,
		revokeSpaceGrantMutation,
		revokeSpaceInviteMutation,
		shareSpaceMutation,
		spaceGrantsQuery,
		spaceInvitesQuery,
		spaceQuery,
		updateSpaceGrantMutation,
	} from '../lib/spaces';

	const { t } = useI18n();
	const id = String(useRoute().params.id);
	const router = useRouter();
	const queryClient = useQueryClient();

	const { data: space, error: spaceError } = useQuery({
		queryKey: ['space', id],
		queryFn: () => gql(spaceQuery, { id }),
	});
	// Grants and invites are for managers of a writable space; the server
	// refuses others anyway.
	const manager = computed(
		() =>
			!!space.value?.space &&
			effectiveRole(space.value.space) === 'manager'
	);
	const { data: grants } = useQuery({
		queryKey: ['space-grants', id],
		queryFn: () => gql(spaceGrantsQuery, { spaceId: id }),
		enabled: manager,
	});
	const { data: me } = useQuery({
		queryKey: ['me'],
		queryFn: () => gql(meDocument),
	});
	type Grant = NonNullable<typeof grants.value>['spaceGrants'][number];
	type Role = 'viewer' | 'member' | 'manager';
	// Your own grant (when you do not own the space) is your access: losing
	// it locks you out. The server refuses only the last manager grant.
	const own = (g: Grant) => {
		const user = me.value?.me;
		const s = space.value?.space;
		return !!user && !!s && g.user?.id === user.id && !ownsSpace(s, user);
	};
	// The only manager grant must stay until another one exists.
	const lastManager = (g: Grant) =>
		own(g) &&
		g.role === 'manager' &&
		grants.value?.spaceGrants.filter((x) => x.role === 'manager').length ===
			1;
	const nameOf = (g: Grant) => g.user?.name ?? g.team?.name ?? '';
	// Bumped to put a role select back to the saved role.
	const roleReset = ref(0);

	const { data: invites } = useQuery({
		queryKey: ['space-invites', id],
		queryFn: () => gql(spaceInvitesQuery, { spaceId: id }),
		enabled: manager,
	});
	// Teams exist only for spaces of an organisation.
	const { data: teams } = useQuery({
		queryKey: ['space-teams', id],
		queryFn: async () => {
			const result = await authClient.organization.listTeams({
				query: { organizationId: space.value?.space?.owner.id },
			});
			return (result.data ?? []) as { id: string; name: string }[];
		},
		enabled: computed(
			() =>
				manager.value &&
				space.value?.space?.owner.kind === 'organization'
		),
	});

	const orgSpace = computed(
		() => space.value?.space?.owner.kind === 'organization'
	);
	const ROLES = ['viewer', 'member', 'manager'] as const;
	const roleItems = computed(() =>
		ROLES.map((r) => ({
			value: r,
			label: t(`roles.${r}`),
		}))
	);

	const target = ref<'email' | 'team'>('email');
	const email = ref('');
	const teamId = ref('');
	watch(
		teams,
		(list) => {
			if (!teamId.value && list?.length) teamId.value = list[0]!.id;
		},
		{ immediate: true }
	);
	const role = ref<'viewer' | 'member' | 'manager'>('member');
	const error = ref('');
	// Shown once, right after sharing and only without SMTP.
	const newLink = ref('');

	const refresh = () =>
		Promise.all([
			queryClient.invalidateQueries({ queryKey: ['space-grants', id] }),
			queryClient.invalidateQueries({ queryKey: ['space-invites', id] }),
		]);
	const onError = (e: unknown) => (error.value = errorText(e));

	const share = useMutation({
		mutationFn: () =>
			gql(shareSpaceMutation, {
				spaceId: id,
				input:
					target.value === 'email'
						? { email: email.value, role: role.value }
						: { teamId: teamId.value, role: role.value },
			}),
		onSuccess: async (result) => {
			error.value = '';
			newLink.value = result.shareSpace.invite?.link ?? '';
			email.value = '';
			await refresh();
		},
		// The server refuses e-mails outside the organization of an org space.
		onError: (e) =>
			(error.value =
				target.value === 'email' &&
				space.value?.space?.owner.kind === 'organization' &&
				(e as { code?: string }).code === 'VALIDATION' &&
				!(e as { reason?: string }).reason
					? t('spaces.orgMembersOnly')
					: errorText(e)),
	});
	// After a change to your own grant the space itself changed for you.
	const refreshOwn = () =>
		Promise.all([
			queryClient.invalidateQueries({ queryKey: ['space', id] }),
			queryClient.invalidateQueries({ queryKey: ['spaces'] }),
		]);
	const setRole = useMutation({
		mutationFn: (v: { grant: Grant; role: Role }) =>
			gql(updateSpaceGrantMutation, { id: v.grant.id, role: v.role }),
		onSuccess: async (_, v) => {
			error.value = '';
			await refresh();
			if (own(v.grant)) await refreshOwn();
		},
		onError: (e) => {
			roleReset.value++;
			onError(e);
		},
	});
	const revokeGrant = useMutation({
		mutationFn: (grant: Grant) =>
			gql(revokeSpaceGrantMutation, { id: grant.id }),
		onSuccess: async (_, grant) => {
			error.value = '';
			if (!own(grant)) return refresh();
			await refreshOwn();
			await router.push({ name: 'home' });
		},
		onError,
	});

	async function changeRole(grant: Grant, role: Role) {
		if (own(grant) && grant.role === 'manager' && role !== 'manager') {
			const ok = await confirm({
				title: t('spaces.selfDemoteTitle'),
				description: t('spaces.selfDemote'),
				status: 'danger',
				confirmLabel: t('spaces.changeRole'),
				cancelLabel: t('common.cancel'),
			});
			if (!ok) {
				roleReset.value++;
				return;
			}
		}
		setRole.mutate({ grant, role });
	}
	async function revoke(grant: Grant) {
		if (own(grant)) {
			const ok = await confirm({
				title: t('spaces.selfRevokeTitle'),
				description: t('spaces.selfRevoke'),
				status: 'danger',
				confirmLabel: t('spaces.revokeAccess'),
				cancelLabel: t('common.cancel'),
			});
			if (!ok) return;
		}
		revokeGrant.mutate(grant);
	}
	const revokeInvite = useMutation({
		mutationFn: (inviteId: string) =>
			gql(revokeSpaceInviteMutation, { id: inviteId }),
		onSuccess: refresh,
		onError,
	});
</script>

<template>
	<section class="flex flex-col gap-6">
		<Alert v-if="spaceError || (space && !space.space)" status="danger">{{
			t('errors.NOT_FOUND')
		}}</Alert>
		<template v-else-if="space?.space">
			<!-- A read-only space: the layout's alert says why there is nothing here. -->
			<Alert v-if="space.space.myRole !== 'manager'" status="info">{{
				t('spaces.managersOnly')
			}}</Alert>
			<template v-else-if="manager">
				<Alert v-if="error" status="danger">{{ error }}</Alert>
				<div class="ws-two">
					<div class="flex min-w-0 flex-col gap-9">
						<section class="flex flex-col gap-3">
							<h2 class="text-base font-semibold">
								{{ t('spaces.grants') }}
							</h2>
							<p
								v-if="grants && !grants.spaceGrants.length"
								class="text-muted"
							>
								{{ t('spaces.noGrants') }}
							</p>
							<ul class="ws-list">
								<li
									v-for="grant in grants?.spaceGrants"
									:key="grant.id"
									class="flex flex-col gap-1 py-3"
									data-testid="grant"
								>
									<div class="flex items-center gap-3">
										<Avatar
											v-if="grant.user"
											:name="grant.user.name"
											size="md"
											aria-hidden="true"
										/>
										<span v-else class="ws-tile">
											<Users
												class="size-5"
												aria-hidden="true"
											/>
										</span>
										<span
											class="flex min-w-0 grow flex-col"
										>
											<span class="truncate">{{
												nameOf(grant)
											}}</span>
											<span
												class="text-muted truncate text-sm"
												>{{
													grant.user?.email ??
													t('spaces.team')
												}}</span
											>
										</span>
										<div class="w-36 shrink-0">
											<NativeSelect
												:key="`${grant.role}:${roleReset}`"
												:model-value="grant.role"
												:items="roleItems"
												:disabled="lastManager(grant)"
												:aria-label="
													t('spaces.roleOf', {
														name: nameOf(grant),
													})
												"
												:aria-describedby="
													lastManager(grant)
														? `last-manager-${grant.id}`
														: undefined
												"
												@update:model-value="
													(r: string) =>
														changeRole(
															grant,
															r as Role
														)
												"
											/>
										</div>
										<Button
											variant="text"
											size="sm"
											:disabled="lastManager(grant)"
											:aria-label="
												t('spaces.revokeOf', {
													name: nameOf(grant),
												})
											"
											:aria-describedby="
												lastManager(grant)
													? `last-manager-${grant.id}`
													: undefined
											"
											@click="revoke(grant)"
											>{{ t('spaces.revoke') }}</Button
										>
									</div>
									<p
										v-if="lastManager(grant)"
										:id="`last-manager-${grant.id}`"
										class="text-muted text-sm"
									>
										{{ t('spaces.lastManager') }}
									</p>
								</li>
							</ul>
							<p v-if="orgSpace" class="text-muted text-sm">
								{{ t('spaces.orgAdminsSeeAll') }}
							</p>
						</section>

						<section class="flex flex-col gap-3">
							<h2 class="text-base font-semibold">
								{{ t('spaces.invites') }}
							</h2>
							<p
								v-if="invites && !invites.spaceInvites.length"
								class="text-muted"
							>
								{{ t('spaces.noInvites') }}
							</p>
							<ul class="ws-list">
								<li
									v-for="invite in invites?.spaceInvites"
									:key="invite.id"
									class="flex flex-col gap-2 py-3"
								>
									<div class="flex items-center gap-3">
										<span class="ws-tile">
											<Mail
												class="size-5"
												aria-hidden="true"
											/>
										</span>
										<span class="min-w-0 grow truncate">{{
											invite.email
										}}</span>
										<Badge variant="outline">{{
											t(`roles.${invite.role}`)
										}}</Badge>
										<Button
											variant="text"
											size="sm"
											:aria-label="
												t('spaces.revokeInviteOf', {
													email: invite.email,
												})
											"
											@click="
												revokeInvite.mutate(invite.id)
											"
											>{{ t('spaces.revoke') }}</Button
										>
									</div>
									<CopyLink
										v-if="invite.link"
										:link="invite.link"
										testid="invite-link"
										:label="t('common.copy')"
									/>
								</li>
							</ul>
							<div v-if="newLink" class="flex flex-col gap-2">
								<p class="text-muted text-sm">
									{{ t('spaces.inviteLinkHint') }}
								</p>
								<CopyLink
									:link="newLink"
									testid="new-invite-link"
									:label="t('common.copy')"
								/>
							</div>
						</section>
					</div>

					<Card :title="t('spaces.share')" title-tag="h2">
						<form
							class="flex flex-col gap-4"
							@submit.prevent="share.mutate()"
						>
							<Field
								v-if="teams?.length"
								:label="t('spaces.shareWith')"
							>
								<SegmentedControl v-model="target" required>
									<SegmentedControlItem
										value="email"
										:label="t('spaces.byEmail')"
									/>
									<SegmentedControlItem
										value="team"
										:label="t('spaces.byTeam')"
									/>
								</SegmentedControl>
							</Field>
							<Field
								v-if="target === 'email'"
								:label="t('spaces.byEmail')"
							>
								<Input
									v-model="email"
									type="email"
									required
									placeholder="name@example.com"
								/>
							</Field>
							<Field v-else :label="t('spaces.team')">
								<NativeSelect
									v-model="teamId"
									:items="
										(teams ?? []).map((x) => ({
											value: x.id,
											label: x.name,
										}))
									"
								/>
							</Field>
							<Field :label="t('spaces.role')">
								<NativeSelect
									v-model="role"
									:items="roleItems"
								/>
							</Field>
							<DataList>
								<DataListItem
									v-for="r in ROLES"
									:key="r"
									:label="t(`roles.${r}`)"
									><span class="text-muted">{{
										t(`spaces.roleHints.${r}`)
									}}</span></DataListItem
								>
							</DataList>
							<p v-if="orgSpace" class="text-muted text-sm">
								{{ t('spaces.orgMembersHint') }}
							</p>
							<div>
								<Button
									type="submit"
									data-testid="share"
									:disabled="target === 'team' && !teamId"
									>{{ t('spaces.share') }}</Button
								>
							</div>
						</form>
					</Card>
				</div>
			</template>
		</template>
	</section>
</template>
