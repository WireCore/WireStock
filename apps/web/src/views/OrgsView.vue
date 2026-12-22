<script setup lang="ts">
	import { ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { RouterLink } from 'vue-router';
	import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
	import { Alert, Button, Field, Input } from '@wirecore/wirelayer-vue';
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
	<section class="flex max-w-xl flex-col gap-4 p-6">
		<h1 class="text-2xl font-semibold">{{ t('orgs.title') }}</h1>
		<p v-if="data && !data.me.organizations.length">
			{{ t('orgs.empty') }}
		</p>
		<ul>
			<li v-for="m in data?.me.organizations" :key="m.organization.id">
				<RouterLink
					:to="{ name: 'org', params: { id: m.organization.id } }"
					class="text-primary underline"
					>{{ m.organization.name }}</RouterLink
				>
				· {{ t(`orgRoles.${m.role}`) }}
			</li>
		</ul>
		<Alert v-if="error" status="danger">{{ error }}</Alert>
		<WireCloudManage v-if="session.wirecloud" />
		<form
			v-else
			class="flex items-end gap-2"
			@submit.prevent="create.mutate()"
		>
			<Field :label="t('orgs.name')"
				><Input v-model="name" required
			/></Field>
			<Button type="submit" :disabled="create.isPending.value">{{
				t('orgs.create')
			}}</Button>
		</form>
	</section>
</template>
