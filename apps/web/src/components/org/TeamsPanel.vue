<script setup lang="ts">
	import { ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
	import { Plus, Trash2, X } from '@lucide/vue';
	import {
		Alert,
		Avatar,
		Button,
		Field,
		IconButton,
		Input,
		NativeSelect,
		Panel,
		confirm,
	} from '@wirecore/wirelayer-vue';
	import { authClient } from '../../lib/authClient';
	import { errorText, ok } from '../../lib/errorText';
	import type { OrgMember } from './types';

	const props = defineProps<{
		organizationId: string;
		members: OrgMember[];
		canManage: boolean;
	}>();
	const { t } = useI18n();
	const queryClient = useQueryClient();
	const key = ['org-teams', props.organizationId];

	const { data: teams, isError: loadFailed } = useQuery({
		queryKey: key,
		queryFn: async () => {
			const list = await ok(
				authClient.organization.listTeams({
					query: { organizationId: props.organizationId },
				})
			);
			// One request per team: teams stay few. better-auth lists the
			// members only to members of that team (even owners get 400):
			// null shows the team without them.
			// shortcut: needs a server endpoint to list them for org admins.
			return Promise.all(
				list.map(async (team) => ({
					...team,
					members: await ok(
						authClient.organization.listTeamMembers({
							query: { teamId: team.id },
						})
					).catch(() => null),
				}))
			);
		},
	});

	const name = ref('');
	const addUser = ref<Record<string, string>>({});
	// The select shows the first member until the user picks another.
	const pick = (teamId: string) =>
		addUser.value[teamId] ?? props.members[0]?.userId;
	const error = ref('');
	const refresh = () => queryClient.invalidateQueries({ queryKey: key });
	const onError = (e: unknown) => (error.value = errorText(e));

	const create = useMutation({
		mutationFn: () =>
			ok(
				authClient.organization.createTeam({
					name: name.value,
					organizationId: props.organizationId,
				})
			),
		onSuccess: () => {
			name.value = '';
			error.value = '';
			return refresh();
		},
		onError,
	});
	const remove = useMutation({
		mutationFn: (teamId: string) =>
			ok(
				authClient.organization.removeTeam({
					teamId,
					organizationId: props.organizationId,
				})
			),
		onSuccess: refresh,
		onError,
	});
	async function deleteTeam(team: { id: string; name: string }) {
		const yes = await confirm({
			title: t('orgs.deleteTeamTitle', { name: team.name }),
			description: t('orgs.deleteTeamText'),
			status: 'danger',
			confirmLabel: t('orgs.deleteTeam'),
			cancelLabel: t('common.cancel'),
		});
		if (yes) remove.mutate(team.id);
	}
	const add = useMutation({
		mutationFn: (v: { teamId: string; userId: string }) =>
			ok(authClient.organization.addTeamMember(v)),
		onSuccess: refresh,
		onError,
	});
	const removeMember = useMutation({
		mutationFn: (v: { teamId: string; userId: string }) =>
			ok(authClient.organization.removeTeamMember(v)),
		onSuccess: refresh,
		onError,
	});

	const nameOf = (userId: string) =>
		props.members.find((m) => m.userId === userId)?.user.name ?? userId;
</script>

<template>
	<section class="flex min-w-0 flex-col gap-3">
		<h2 class="text-base font-semibold">{{ t('orgs.teams') }}</h2>
		<Alert v-if="error" status="danger">{{ error }}</Alert>
		<Alert v-if="loadFailed" status="danger">{{
			t('errors.generic')
		}}</Alert>
		<p v-if="teams && !teams.length" class="text-muted">
			{{ t('orgs.noTeams') }}
		</p>
		<Panel
			v-for="team in teams"
			:key="team.id"
			:title="team.name"
			:heading-level="3"
			data-testid="team"
		>
			<template v-if="canManage" #actions>
				<IconButton
					:icon="Trash2"
					variant="text"
					size="sm"
					:label="t('orgs.deleteTeamOf', { name: team.name })"
					@click="deleteTeam(team)"
				/>
			</template>
			<div class="flex flex-col gap-2">
				<p v-if="!team.members" class="text-muted text-sm">
					{{ t('orgs.membersHidden') }}
				</p>
				<div
					v-for="m in team.members ?? []"
					:key="m.userId"
					class="flex items-center gap-2.5"
				>
					<Avatar
						:name="nameOf(m.userId)"
						size="sm"
						aria-hidden="true"
					/>
					<span class="min-w-0 grow truncate">{{
						nameOf(m.userId)
					}}</span>
					<IconButton
						v-if="canManage"
						:icon="X"
						variant="text"
						size="sm"
						:label="
							t('orgs.removeFromTeam', { name: nameOf(m.userId) })
						"
						@click="
							removeMember.mutate({
								teamId: team.id,
								userId: m.userId,
							})
						"
					/>
				</div>
				<div v-if="canManage" class="flex flex-wrap items-center gap-2">
					<div class="min-w-40 flex-1">
						<NativeSelect
							:model-value="pick(team.id)"
							:aria-label="
								t('orgs.memberToAdd', { name: team.name })
							"
							:items="
								members.map((m) => ({
									value: m.userId,
									label: m.user.name,
								}))
							"
							@update:model-value="
								(v: string) => (addUser[team.id] = v)
							"
						/>
					</div>
					<Button
						variant="text"
						size="sm"
						:leading-icon="Plus"
						:aria-label="t('orgs.addToTeamOf', { name: team.name })"
						@click="
							pick(team.id) &&
							add.mutate({
								teamId: team.id,
								userId: pick(team.id)!,
							})
						"
						>{{ t('orgs.addToTeam') }}</Button
					>
				</div>
			</div>
		</Panel>
		<form
			v-if="canManage"
			class="flex flex-wrap items-end gap-2"
			@submit.prevent="create.mutate()"
		>
			<Field :label="t('orgs.teamName')" class="min-w-40 flex-1"
				><Input v-model="name" required
			/></Field>
			<Button type="submit" variant="outline">{{
				t('orgs.createTeam')
			}}</Button>
		</form>
	</section>
</template>
