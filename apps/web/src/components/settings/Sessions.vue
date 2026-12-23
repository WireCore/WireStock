<script setup lang="ts">
	import { ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
	import { LogOut, Monitor, Smartphone } from '@lucide/vue';
	import { Alert, Badge, Button, confirm } from '@wirecore/wirelayer-vue';
	import { api } from '../../lib/api';
	import { errorText } from '../../lib/errorText';
	import { readUserAgent } from '../../lib/userAgent';
	import TabularNum from '../TabularNum.vue';

	type Session = {
		id: string;
		kind: 'web' | 'mobile';
		label: string | null;
		createdAt: string;
		lastUsedAt: string;
		current: boolean;
	};

	defineOptions({ name: 'SettingsSessions' });

	const { t } = useI18n();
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

	// Web sessions are labelled with their user agent: "Firefox auf Windows".
	const agentOf = (s: Session) =>
		s.kind === 'web' && s.label ? readUserAgent(s.label) : null;
	function labelOf(s: Session) {
		if (!s.label) return t('sessions.unknown');
		const agent = agentOf(s);
		if (!agent) return s.label;
		return agent.system
			? t('sessions.browserOn', {
					browser: agent.browser,
					system: agent.system,
				})
			: agent.browser;
	}
	// dd.mm.yyyy, hh:mm in every language (web date format).
	const dateText = (iso: string) =>
		new Intl.DateTimeFormat('de', {
			day: '2-digit',
			month: '2-digit',
			year: 'numeric',
			hour: '2-digit',
			minute: '2-digit',
		}).format(new Date(iso));

	async function confirmRevoke(s: Session) {
		const ok = await confirm({
			title: t('sessions.revokeTitle', { label: labelOf(s) }),
			description: t('sessions.revokeText'),
			status: 'danger',
			icon: LogOut,
			confirmLabel: t('sessions.revoke'),
			cancelLabel: t('common.cancel'),
		});
		if (ok) revoke.mutate(s.id);
	}
</script>

<template>
	<section class="flex min-w-0 flex-col gap-2">
		<h2 class="text-base font-semibold">{{ t('sessions.title') }}</h2>
		<Alert v-if="error" status="danger">{{ error }}</Alert>
		<ul class="ws-list">
			<li
				v-for="s in data ?? []"
				:key="s.id"
				class="flex min-h-18 items-center gap-3 py-2"
			>
				<span
					class="ws-tile"
					role="img"
					:aria-label="t(`sessions.${s.kind}`)"
				>
					<component
						:is="
							s.kind === 'mobile' || agentOf(s)?.phone
								? Smartphone
								: Monitor
						"
						class="size-4.5"
						aria-hidden="true"
					/>
				</span>
				<span class="flex min-w-0 flex-1 flex-col">
					<span
						class="truncate font-semibold"
						:title="s.label ?? undefined"
						>{{ labelOf(s) }}</span
					>
					<TabularNum
						class="text-muted text-sm"
						:text="
							s.current
								? t('sessions.created', {
										date: dateText(s.createdAt),
									})
								: t('sessions.lastUsed', {
										date: dateText(s.lastUsedAt),
									})
						"
					/>
				</span>
				<Badge v-if="s.current" variant="success">{{
					t('sessions.current')
				}}</Badge>
				<Button
					v-else
					variant="outline"
					size="sm"
					type="button"
					:data-testid="`revoke-${s.id}`"
					:aria-label="t('sessions.revokeOf', { label: labelOf(s) })"
					:disabled="revoke.isPending.value"
					@click="confirmRevoke(s)"
					>{{ t('sessions.revoke') }}</Button
				>
			</li>
		</ul>
		<p class="text-muted text-sm">{{ t('sessions.hint') }}</p>
	</section>
</template>
