<script setup lang="ts">
	import { ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
	import {
		Alert,
		Button,
		Field,
		Input,
		NativeSelect,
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

	const { data: teams } = useQuery({
		queryKey: key,
		queryFn: async () => {
			const list = await ok(
				authClient.organization.listTeams({
					query: { organizationId: props.organizationId },
				})
			);
			// One request per team: teams stay few.
			return Promise.all(
				list.map(async (team) => ({
					...team,
					members: await ok(
						authClient.organization.listTeamMembers({
							query: { teamId: team.id },
						})
					),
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
	<div class="flex flex-col gap-4">
		<h2 class="text-lg font-semibold">{{ t('orgs.teams') }}</h2>
		<Alert v-if="error" status="danger">{{ error }}</Alert>
		<p v-if="teams && !teams.length">{{ t('orgs.noTeams') }}</p>
		<div v-for="team in teams" :key="team.id" class="flex flex-col gap-2">
			<div class="flex items-center gap-2">
				<strong class="grow">{{ team.name }}</strong>
				<Button
					v-if="canManage"
					variant="secondary"
					@click="remove.mutate(team.id)"
					>{{ t('orgs.deleteTeam') }}</Button
				>
			</div>
			<ul>
				<li
					v-for="m in team.members"
					:key="m.userId"
					class="flex gap-2"
				>
					<span class="grow">{{ nameOf(m.userId) }}</span>
					<Button
						v-if="canManage"
						variant="link"
						@click="
							removeMember.mutate({
								teamId: team.id,
								userId: m.userId,
							})
						"
						>{{ t('orgs.remove') }}</Button
					>
				</li>
			</ul>
			<div v-if="canManage" class="flex items-end gap-2">
				<NativeSelect
					:model-value="pick(team.id)"
					:items="
						members.map((m) => ({
							value: m.userId,
							label: m.user.name,
						}))
					"
					@update:model-value="(v: string) => (addUser[team.id] = v)"
				/>
				<Button
					variant="secondary"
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
		<form
			v-if="canManage"
			class="flex items-end gap-2"
			@submit.prevent="create.mutate()"
		>
			<Field :label="t('orgs.teamName')"
				><Input v-model="name" required
			/></Field>
			<Button type="submit">{{ t('orgs.createTeam') }}</Button>
		</form>
	</div>
</template>
