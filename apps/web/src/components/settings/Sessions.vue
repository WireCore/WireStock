<script setup lang="ts">
	import { ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
	import { Alert, Badge, Button } from '@wirecore/wirelayer-vue';
	import { api } from '../../lib/api';
	import { errorText } from '../../lib/errorText';

	type Session = {
		id: string;
		kind: 'web' | 'mobile';
		label: string | null;
		createdAt: string;
		lastUsedAt: string;
		current: boolean;
	};

	defineOptions({ name: 'SettingsSessions' });

	const { t, locale } = useI18n();
	const queryClient = useQueryClient();
	const error = ref('');

	const { data } = useQuery({
		queryKey: ['sessions'],
		queryFn: () => api<Session[]>('/api/v1/sessions'),
	});

	const revoke = useMutation({
		mutationFn: (id: string) => api(`/api/v1/sessions/${id}`, 'DELETE'),
		onSuccess: () => {
			error.value = '';
			return queryClient.invalidateQueries({ queryKey: ['sessions'] });
		},
		onError: (e) => (error.value = errorText(e)),
	});

	const labelOf = (s: Session) => s.label || t('sessions.unknown');

	function confirmRevoke(s: Session) {
		if (confirm(t('sessions.revokeConfirm', { label: labelOf(s) })))
			revoke.mutate(s.id);
	}
</script>

<template>
	<section class="flex flex-col gap-3">
		<h2 class="text-xl font-semibold">{{ t('sessions.title') }}</h2>
		<Alert v-if="error" status="danger">{{ error }}</Alert>
		<ul class="flex flex-col gap-2">
			<li
				v-for="s in data ?? []"
				:key="s.id"
				class="flex items-center justify-between gap-3"
			>
				<div class="min-w-0">
					<div class="flex items-center gap-2">
						<Badge>{{ t(`sessions.${s.kind}`) }}</Badge>
						<span class="truncate" :title="labelOf(s)">{{
							labelOf(s)
						}}</span>
						<Badge v-if="s.current" variant="success">{{
							t('sessions.current')
						}}</Badge>
					</div>
					<p class="text-sm opacity-70">
						{{
							t('sessions.created', {
								date: new Date(s.createdAt).toLocaleString(
									locale
								),
							})
						}},
						{{
							t('sessions.lastUsed', {
								date: new Date(s.lastUsedAt).toLocaleString(
									locale
								),
							})
						}}
					</p>
				</div>
				<Button
					v-if="!s.current"
					variant="secondary"
					type="button"
					:data-testid="`revoke-${s.id}`"
					:disabled="revoke.isPending.value"
					@click="confirmRevoke(s)"
					>{{ t('sessions.revoke') }}</Button
				>
			</li>
		</ul>
	</section>
</template>
