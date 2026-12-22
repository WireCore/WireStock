<script setup lang="ts">
	import { computed, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { RouterLink } from 'vue-router';
	import { useQuery } from '@tanstack/vue-query';
	import { Alert, Button, Card } from '@wirecore/wirelayer-vue';
	import SpaceCreateForm from '../components/spaces/SpaceCreateForm.vue';
	import { gql } from '../lib/graphql';
	import { meDocument } from '../lib/me';
	import { spacesQuery } from '../lib/spaces';
	import { useSessionStore } from '../stores/session';
	import { useContextStore } from '../stores/context';

	const { t } = useI18n();
	const context = useContextStore();
	const session = useSessionStore();
	const creating = ref(false);
	const { data: me } = useQuery({
		queryKey: ['me'],
		queryFn: () => gql(meDocument),
	});
	// WireCloud: a personal space needs private access.
	const noPrivate = computed(
		() =>
			session.wirecloud &&
			context.current.kind === 'personal' &&
			me.value?.me.privateAccess === false
	);

	const organizationId = computed(() =>
		context.current.kind === 'organization' ? context.current.id : undefined
	);
	const { data, error } = useQuery({
		queryKey: computed(() => ['spaces', organizationId.value ?? null]),
		queryFn: () =>
			gql(spacesQuery, { organizationId: organizationId.value }),
	});
	// Plain organisation members cannot create spaces.
	const canCreate = computed(
		() =>
			(context.current.kind === 'personal' && !noPrivate.value) ||
			(context.current.kind === 'organization' &&
				['owner', 'admin'].includes(context.current.role))
	);
</script>

<template>
	<section class="flex flex-col gap-4 p-6">
		<div class="flex items-center justify-between">
			<h1 class="text-2xl font-semibold">{{ t('spaces.title') }}</h1>
			<div class="flex gap-2">
				<RouterLink
					:to="{ name: 'orgs' }"
					class="text-primary underline"
					>{{ t('orgs.title') }}</RouterLink
				>
				<Button
					v-if="canCreate && !creating"
					data-testid="new-space"
					@click="creating = true"
					>{{ t('spaces.new') }}</Button
				>
			</div>
		</div>
		<SpaceCreateForm
			v-if="creating"
			:organization-id="organizationId"
			@done="creating = false"
		/>
		<Alert v-if="noPrivate" status="info">{{
			t('wirecloud.noPrivate')
		}}</Alert>
		<Alert v-if="error" status="danger">{{ t('errors.generic') }}</Alert>
		<p v-else-if="data && !data.spaces.length">{{ t('spaces.empty') }}</p>
		<div class="grid gap-4 sm:grid-cols-2">
			<Card
				v-for="space in data?.spaces"
				:key="space.id"
				:title="space.name"
			>
				<p>
					{{ t(`spaces.${space.mode}`) }} · {{ space.owner.name }} ·
					{{ t(`roles.${space.myRole}`) }}
				</p>
				<div class="mt-2 flex gap-4">
					<RouterLink
						:to="{ name: 'space', params: { id: space.id } }"
						class="text-primary underline"
						>{{ t('spaces.open') }}</RouterLink
					>
				</div>
				<div v-if="space.myRole === 'manager'" class="mt-2 flex gap-4">
					<RouterLink
						:to="{
							name: 'space-settings',
							params: { id: space.id },
						}"
						class="text-primary underline"
						>{{ t('spaces.settings') }}</RouterLink
					>
					<RouterLink
						:to="{
							name: 'space-members',
							params: { id: space.id },
						}"
						class="text-primary underline"
						>{{ t('spaces.members') }}</RouterLink
					>
				</div>
			</Card>
		</div>
	</section>
</template>
