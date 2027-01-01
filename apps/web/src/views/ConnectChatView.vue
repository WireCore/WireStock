<script setup lang="ts">
	import { computed, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { RouterLink, useRoute } from 'vue-router';
	import { useQuery } from '@tanstack/vue-query';
	import { Alert, Button, Card, Checkbox } from '@wirecore/wirelayer-vue';
	import AuthLayout from '../components/AuthLayout.vue';
	import { api } from '../lib/api';
	import { gql } from '../lib/graphql';
	import { meDocument } from '../lib/me';

	const { t } = useI18n();
	// Signed by the server; it goes back as it is.
	const signed = window.location.search.slice(1);
	const { query } = useRoute();
	const text = (value: unknown) => (typeof value === 'string' ? value : '');

	const clientId = text(query.client_id);
	const from = URL.parse(clientId)?.host ?? '';
	const target = URL.parse(text(query.redirect_uri));
	// Loopback or an app's own scheme: any program here can wait for it.
	const local =
		!!target &&
		(target.protocol !== 'https:' ||
			/^localhost\.?$|\.localhost\.?$|^127\.|^\[::1\]$|^\[::ffff:7f/.test(
				target.hostname
			));
	// The host of `someapp://claude.ai` says nothing about where it goes.
	const back =
		target?.protocol === 'https:'
			? target.host
			: `${target?.protocol}//${target?.host}`;
	const failure = ref(
		text(query.error) ||
			(query.request || (query.sig && target) ? '' : 'expired')
	);

	// Back from the sign-in: the request starts over, now with a session.
	if (query.request && !failure.value) {
		try {
			const request = atob(
				text(query.request).replaceAll('-', '+').replaceAll('_', '/')
			);
			window.open(`/api/auth/oauth2/authorize?${request}`, '_self');
		} catch {
			failure.value = 'expired';
		}
	}
	const asking = !failure.value && !query.request;

	const { data: client, isError } = useQuery({
		queryKey: ['chatClientName', clientId],
		queryFn: () =>
			api<{ name: string }>(
				`/api/v1/chat-clients/name?client_id=${encodeURIComponent(clientId)}`
			),
		enabled: asking,
		retry: false,
	});
	const { data: me } = useQuery({
		queryKey: ['me'],
		queryFn: () => gql(meDocument),
	});
	const name = computed(() => client.value?.name || t('connectChat.unnamed'));

	// Only what the client asked for can be given here.
	const canWrite = text(query.scope).split(' ').includes('stock:write');
	const read = ref(true);
	const write = ref(false);
	const pending = ref(false);
	async function decide(accept: boolean) {
		pending.value = true;
		try {
			const { url } = await api<{ url: string }>(
				'/api/auth/oauth2/consent',
				'POST',
				{ accept, oauth_query: signed, write: write.value }
			);
			window.open(url, '_self');
		} catch {
			// Nothing to repeat here: the client has to ask again.
			failure.value = 'expired';
			pending.value = false;
		}
	}

	const reason = computed(() => {
		switch (failure.value || (isError.value && 'expired')) {
			case '':
			case false:
				return '';
			case 'invalid_client':
			case 'client_disabled':
				return t('connectChat.errors.client');
			case 'invalid_redirect':
				return t('connectChat.errors.redirect');
			case 'invalid_scope':
			case 'invalid_target':
				return t('connectChat.errors.unsupported');
			case 'temporarily_unavailable':
				return t('connectChat.errors.busy');
			default:
				return t('connectChat.errors.expired');
		}
	});
</script>

<template>
	<AuthLayout
		:title="
			reason
				? t('connectChat.failedTitle')
				: client
					? t('connectChat.title', { name })
					: ''
		"
		:subtitle="
			reason
				? t('connectChat.failedSubtitle')
				: me
					? t('connectChat.account', { email: me.me.email })
					: ''
		"
		:teaser-title="t('connectChat.teaserTitle')"
		:teaser-text="t('connectChat.teaserText')"
	>
		<div v-if="reason" class="flex flex-col gap-4">
			<Alert status="danger" data-testid="chat-failed">{{
				reason
			}}</Alert>
			<Button as-child block size="lg" variant="outline"
				><RouterLink :to="{ name: 'home' }">{{
					t('connectChat.home')
				}}</RouterLink></Button
			>
		</div>
		<div
			v-else-if="client"
			class="flex min-w-0 flex-col gap-4"
			data-testid="chat-consent"
		>
			<Card
				><div class="flex flex-col gap-4.5">
					<Checkbox v-model:checked="read" data-testid="chat-read"
						><span class="flex flex-col gap-0.5"
							><span class="text-fg font-semibold">{{
								t('connectChat.read')
							}}</span
							><span class="text-muted text-[13px]">{{
								t('connectChat.readHint')
							}}</span></span
						></Checkbox
					>
					<Checkbox
						v-model:checked="write"
						:disabled="!canWrite"
						data-testid="chat-write"
						><span class="flex flex-col gap-0.5"
							><span class="font-semibold">{{
								t('connectChat.write')
							}}</span
							><span class="text-muted text-[13px]">{{
								canWrite
									? t('connectChat.writeHint')
									: t('connectChat.writeNot', { name })
							}}</span></span
						></Checkbox
					>
				</div></Card
			>
			<!-- The name is the client's own word; these are checked. -->
			<dl
				class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm"
				data-testid="chat-hosts"
			>
				<dt class="text-muted">{{ t('connectChat.from') }}</dt>
				<dd class="font-semibold wrap-anywhere">{{ from }}</dd>
				<dt class="text-muted">{{ t('connectChat.back') }}</dt>
				<dd class="font-semibold wrap-anywhere">
					{{ back }}
				</dd>
			</dl>
			<Alert v-if="local" status="warn" data-testid="chat-local">{{
				t('connectChat.local')
			}}</Alert>
			<p class="text-muted text-sm">
				{{
					t(canWrite ? 'connectChat.textWrite' : 'connectChat.text', {
						name,
					})
				}}
			</p>
			<Button
				block
				size="lg"
				type="button"
				:disabled="!read || pending"
				data-testid="chat-allow"
				@click="decide(true)"
				>{{ t('connectChat.allow') }}</Button
			>
			<Button
				block
				size="lg"
				variant="outline"
				type="button"
				:disabled="pending"
				data-testid="chat-deny"
				@click="decide(false)"
				>{{ t('connectChat.deny') }}</Button
			>
		</div>
	</AuthLayout>
</template>
