<script setup lang="ts">
	import { ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { RouterLink } from 'vue-router';
	import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
	import { Building2, ChevronRight } from '@lucide/vue';
	import {
		Alert,
		Badge,
		Button,
		Card,
		Field,
		Input,
		PageHeader,
	} from '@wirecore/wirelayer-vue';
	import { authClient } from '../lib/authClient';
	import { errorText, ok } from '../lib/errorText';
	import { gql } from '../lib/graphql';
	import { meDocument } from '../lib/me';
	import WireCloudManage from '../components/org/WireCloudManage.vue';
	import { useSessionStore } from '../stores/session';

	const { t } = useI18n();
	const session = useSessionStore();
	const queryClient = useQueryClient();
	const { data } = useQuery({
		queryKey: ['me'],
		queryFn: () => gql(meDocument),
	});

	const name = ref('');
	const error = ref('');
	const create = useMutation({
		mutationFn: () => {
			const slug =
				name.value
					.toLowerCase()
					.replace(/[^a-z0-9]+/g, '-')
					.replace(/^-|-$/g, '') || 'org';
			// Slugs are unique: a short suffix keeps equal names apart.
			return ok(
				authClient.organization.create({
					name: name.value,
					slug: `${slug}-${Math.random().toString(36).slice(2, 6)}`,
				})
			);
		},
		onSuccess: async () => {
			name.value = '';
			error.value = '';
			await queryClient.invalidateQueries({ queryKey: ['me'] });
		},
		onError: (e) => (error.value = errorText(e)),
	});
</script>

<template>
	<section class="flex flex-col gap-7 p-6">
		<PageHeader :title="t('orgs.title')" />
		<WireCloudManage v-if="session.wirecloud" />
		<div :class="session.wirecloud ? undefined : 'ws-two'">
			<div class="min-w-0">
				<p
					v-if="data && !data.me.organizations.length"
					class="text-muted"
				>
					{{ t('orgs.empty') }}
				</p>
				<ul class="ws-list">
					<li
						v-for="m in data?.me.organizations"
						:key="m.organization.id"
					>
						<RouterLink
							:to="{
								name: 'org',
								params: { id: m.organization.id },
							}"
							class="flex min-h-16 items-center gap-3 py-2 hover:bg-bg-2"
						>
							<span class="ws-tile size-11">
								<Building2 class="size-5" aria-hidden="true" />
							</span>
							<span class="min-w-0 grow truncate font-semibold">{{
								m.organization.name
							}}</span>
							<Badge variant="outline">{{
								t(`orgRoles.${m.role}`)
							}}</Badge>
							<ChevronRight
								class="text-muted size-4"
								aria-hidden="true"
							/>
						</RouterLink>
					</li>
				</ul>
			</div>
			<Card
				v-if="!session.wirecloud"
				:title="t('orgs.newOrg')"
				title-tag="h2"
				data-testid="new-org"
			>
				<form
					class="flex flex-col gap-4"
					@submit.prevent="create.mutate()"
				>
					<Alert v-if="error" status="danger">{{ error }}</Alert>
					<Field :label="t('orgs.name')"
						><Input
							v-model="name"
							required
							:placeholder="t('orgs.namePlaceholder')"
					/></Field>
					<div>
						<Button
							type="submit"
							:disabled="create.isPending.value"
							>{{ t('orgs.create') }}</Button
						>
					</div>
				</form>
			</Card>
		</div>
	</section>
</template>
