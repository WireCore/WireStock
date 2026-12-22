<script setup lang="ts">
	import { computed, ref, watch } from 'vue';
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
	import { authClient } from '../lib/authClient';
	import { errorText } from '../lib/errorText';
	import { gql } from '../lib/graphql';
	import {
		effectiveRole,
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

	const roleItems = computed(() =>
		(['viewer', 'member', 'manager'] as const).map((r) => ({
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
				(e as { code?: string }).code === 'VALIDATION'
					? t('spaces.orgMembersOnly')
					: errorText(e)),
	});
	const setRole = useMutation({
		mutationFn: (v: {
			id: string;
			role: 'viewer' | 'member' | 'manager';
		}) => gql(updateSpaceGrantMutation, v),
		onSuccess: refresh,
		onError,
	});
	const revokeGrant = useMutation({
		mutationFn: (grantId: string) =>
			gql(revokeSpaceGrantMutation, { id: grantId }),
		onSuccess: refresh,
		onError,
	});
	const revokeInvite = useMutation({
		mutationFn: (inviteId: string) =>
			gql(revokeSpaceInviteMutation, { id: inviteId }),
		onSuccess: refresh,
		onError,
	});
</script>

<template>
	<section class="flex max-w-3xl flex-col gap-6">
		<Alert v-if="spaceError || (space && !space.space)" status="danger">{{
			t('errors.NOT_FOUND')
		}}</Alert>
		<template v-else-if="space?.space">
			<h2 class="text-lg font-semibold">
				{{ t('spaces.membersOf', { name: space.space.name }) }}
			</h2>
			<!-- A read-only space: the layout's alert says why there is nothing here. -->
			<Alert v-if="space.space.myRole !== 'manager'" status="info">{{
				t('spaces.managersOnly')
			}}</Alert>
			<template v-else-if="manager">
				<Alert v-if="error" status="danger">{{ error }}</Alert>
				<form
					class="flex flex-col gap-4"
					@submit.prevent="share.mutate()"
				>
					<Field v-if="teams?.length" :label="t('spaces.shareWith')">
						<NativeSelect
							v-model="target"
							:items="[
								{ value: 'email', label: t('spaces.byEmail') },
								{ value: 'team', label: t('spaces.byTeam') },
							]"
						/>
					</Field>
					<Field v-if="target === 'email'" :label="t('auth.email')">
						<Input v-model="email" type="email" required />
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
						<NativeSelect v-model="role" :items="roleItems" />
					</Field>
					<div>
						<Button
							type="submit"
							data-testid="share"
							:disabled="target === 'team' && !teamId"
							>{{ t('spaces.share') }}</Button
						>
					</div>
				</form>
				<div v-if="newLink" class="flex flex-col gap-2">
					<p>{{ t('spaces.inviteLinkHint') }}</p>
					<CopyLink
						:link="newLink"
						testid="new-invite-link"
						:label="t('common.copy')"
					/>
				</div>

				<h2 class="text-lg font-semibold">{{ t('spaces.grants') }}</h2>
				<p v-if="grants && !grants.spaceGrants.length">
					{{ t('spaces.noGrants') }}
				</p>
				<ul class="flex flex-col gap-2">
					<li
						v-for="grant in grants?.spaceGrants"
						:key="grant.id"
						class="flex items-center gap-2"
					>
						<span class="grow">{{
							grant.user
								? `${grant.user.name} (${grant.user.email})`
								: t('spaces.teamName', {
										name: grant.team?.name,
									})
						}}</span>
						<NativeSelect
							:model-value="grant.role"
							:items="roleItems"
							@update:model-value="
								(r: string) =>
									setRole.mutate({
										id: grant.id,
										role: r as
											'viewer' | 'member' | 'manager',
									})
							"
						/>
						<Button
							variant="secondary"
							@click="revokeGrant.mutate(grant.id)"
							>{{ t('spaces.revoke') }}</Button
						>
					</li>
				</ul>

				<h2 class="text-lg font-semibold">{{ t('spaces.invites') }}</h2>
				<p v-if="invites && !invites.spaceInvites.length">
					{{ t('spaces.noInvites') }}
				</p>
				<ul class="flex flex-col gap-3">
					<li
						v-for="invite in invites?.spaceInvites"
						:key="invite.id"
					>
						<div class="flex items-center gap-2">
							<span class="grow"
								>{{ invite.email }} ·
								{{ t(`roles.${invite.role}`) }}</span
							>
							<Button
								variant="secondary"
								@click="revokeInvite.mutate(invite.id)"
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
			</template>
		</template>
	</section>
</template>
