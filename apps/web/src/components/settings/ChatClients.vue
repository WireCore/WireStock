<script setup lang="ts">
	import { computed, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
	import { MessageSquare, PackagePlus, Unplug } from '@lucide/vue';
	import { formatQuantity } from '@wirestock/client';
	import {
		Alert,
		Badge,
		Button,
		confirm,
		NativeSelect,
	} from '@wirecore/wirelayer-vue';
	import {
		DataTable,
		type DataTableColumn,
	} from '@wirecore/wirelayer-vue/data-table';
	import { api } from '../../lib/api';
	import { cards, whenText } from '../../lib/counts';
	import { errorText } from '../../lib/errorText';
	import { vTableRoles } from '../../lib/tableRoles';
	import CopyLink from '../CopyLink.vue';
	import TabularNum from '../TabularNum.vue';

	type Client = {
		id: string;
		name: string;
		host: string;
		write: boolean;
		lastUsedAt: string | null;
	};
	/// What a write was about; null for a tool that reads.
	type Details = {
		type?: 'receive' | 'consume' | 'move';
		product?: string;
		quantity?: number;
		unit?: string;
		location?: string;
		toLocation?: string;
		repeated?: true;
		exists?: true;
		refused?: 'READ_ONLY' | 'REFUSED' | 'FAILED';
	};
	type Call = {
		id: string;
		tool: string;
		client: string;
		details: Details | null;
		at: string;
	};
	type Right = 'read' | 'write';

	defineOptions({ name: 'SettingsChatClients' });
	defineProps<{ url: string }>();

	const { t, locale } = useI18n();
	const queryClient = useQueryClient();
	const error = ref('');

	const { data } = useQuery({
		queryKey: ['chatClients'],
		queryFn: () =>
			api<{ canWrite: boolean; clients: Client[]; calls: Call[] }>(
				'/api/v1/chat-clients'
			),
	});

	const revoke = useMutation({
		mutationFn: (id: string) => api(`/api/v1/chat-clients/${id}`, 'DELETE'),
		onSuccess: () => {
			error.value = '';
			return queryClient.invalidateQueries({ queryKey: ['chatClients'] });
		},
		onError: (e) => (error.value = errorText(e)),
	});

	/// Chosen, but not yet confirmed or stored.
	const chosen = ref(new Map<string, Right>());
	const rightOf = (c: Client): Right =>
		chosen.value.get(c.id) ?? (c.write ? 'write' : 'read');
	const rights = computed(() => [
		{ value: 'read', label: t('chatClients.read') },
		{ value: 'write', label: t('chatClients.write') },
	]);
	const change = useMutation({
		mutationFn: ({ id, write }: { id: string; write: boolean }) =>
			api(`/api/v1/chat-clients/${id}`, 'PATCH', { write }),
		onSuccess: () => {
			error.value = '';
			return queryClient.invalidateQueries({ queryKey: ['chatClients'] });
		},
		onError: (e) => (error.value = errorText(e)),
		onSettled: (_data, _error, { id }) => chosen.value.delete(id),
	});
	async function choose(c: Client, right: Right) {
		chosen.value.set(c.id, right);
		const write = right === 'write';
		const name = nameOf(c);
		const ok =
			!write ||
			(await confirm({
				title: t('chatClients.writeTitle', { name }),
				description: t('chatClients.writeText', { name, host: c.host }),
				status: 'warn',
				icon: PackagePlus,
				confirmLabel: t('chatClients.writeConfirm'),
				cancelLabel: t('common.cancel'),
			}));
		if (ok) change.mutate({ id: c.id, write });
		else chosen.value.delete(c.id);
	}

	const nameOf = (c: Client) => c.name || c.host;
	// Next to the host: any client can call itself Claude.
	const used = (c: Client) =>
		c.lastUsedAt
			? t('chatClients.lastUsed', { time: whenText(c.lastUsedAt) })
			: t('chatClients.unused');

	async function confirmRevoke(c: Client) {
		const name = nameOf(c);
		const ok = await confirm({
			title: t('chatClients.revokeTitle', { name }),
			description: t('chatClients.revokeText', { name }),
			status: 'danger',
			icon: Unplug,
			confirmLabel: t('chatClients.revoke'),
			cancelLabel: t('common.cancel'),
		});
		if (ok) revoke.mutate(c.id);
	}

	function whatText({ details: d }: Call) {
		if (!d) return '–';
		const what = [
			d.quantity === undefined
				? ''
				: formatQuantity(d.quantity, d.unit ?? '', locale.value).trim(),
			d.product,
		]
			.filter(Boolean)
			.join(' ');
		if (d.refused) {
			const about = [
				d.type && t(`chatClients.kinds.${d.type}`),
				what,
				d.location,
			];
			return [
				t(`chatClients.refused.${d.refused}`),
				about.filter(Boolean).join(', '),
			]
				.filter(Boolean)
				.join(': ');
		}
		if (d.exists) return t('chatClients.exists', { what });
		const done = t(`chatClients.done.${d.type ?? 'list'}`, {
			what,
			from: d.location,
			to: d.toLocation,
		});
		return d.repeated ? t('chatClients.repeated', { what: done }) : done;
	}

	const callId = (call: Call) => call.id;
	const columns = computed<DataTableColumn<Call>[]>(() => [
		{ id: 'tool', header: t('chatClients.tool') },
		{
			id: 'what',
			header: t('chatClients.what'),
			cellClass: (call) =>
				call.details
					? 'max-sm:row-start-2 max-sm:col-span-2 wrap-anywhere'
					: 'max-sm:hidden!',
		},
		{
			id: 'client',
			header: t('chatClients.client'),
			cellClass: 'max-sm:row-start-3 max-sm:text-muted wrap-anywhere',
		},
		{
			id: 'time',
			header: t('chatClients.time'),
			cellClass: 'max-sm:row-start-1 max-sm:col-start-2',
		},
	]);
</script>

<template>
	<section class="ws-touch flex min-w-0 flex-col gap-2">
		<h2 class="text-base font-semibold">{{ t('chatClients.title') }}</h2>
		<p class="text-muted text-sm">{{ t('chatClients.hint') }}</p>
		<Alert v-if="error" status="danger">{{ error }}</Alert>
		<ul v-if="data?.clients.length" class="ws-list">
			<li
				v-for="c in data.clients"
				:key="c.id"
				class="flex min-h-18 flex-wrap items-center gap-x-3 gap-y-2 py-2"
				data-testid="chat-client"
			>
				<span class="ws-tile">
					<MessageSquare class="size-4.5" aria-hidden="true" />
				</span>
				<!-- The host is not squeezed: it says who the client is. -->
				<span class="flex min-w-52 flex-1 flex-col">
					<span class="truncate font-semibold">{{ nameOf(c) }}</span>
					<TabularNum
						class="text-muted text-sm"
						:text="`${c.host} · ${used(c)}`"
					/>
				</span>
				<span class="ml-auto flex items-center gap-3">
					<NativeSelect
						v-if="data.canWrite"
						:model-value="rightOf(c)"
						:items="rights"
						:aria-label="
							t('chatClients.rightOf', { name: nameOf(c) })
						"
						:disabled="change.isPending.value"
						:data-testid="`chat-right-${c.id}`"
						@update:model-value="
							(v: string) => choose(c, v as Right)
						"
					/>
					<Badge v-else variant="outline">{{
						t('chatClients.read')
					}}</Badge>
					<Button
						variant="outline"
						size="sm"
						type="button"
						:data-testid="`revoke-chat-${c.id}`"
						:aria-label="
							t('chatClients.revokeOf', { name: nameOf(c) })
						"
						:disabled="revoke.isPending.value"
						@click="confirmRevoke(c)"
						>{{ t('chatClients.revoke') }}</Button
					>
				</span>
			</li>
		</ul>
		<p v-else-if="data" class="text-muted py-4">
			{{ t('chatClients.none') }}
		</p>
	</section>
	<div class="ws-touch col-span-full flex min-w-0 flex-col gap-10">
		<section class="flex max-w-108 flex-col gap-3.5">
			<h2 class="text-base font-semibold">{{ t('chatClients.new') }}</h2>
			<p class="text-muted text-sm">{{ t('chatClients.newHint') }}</p>
			<CopyLink
				:link="url"
				:label="t('chatClients.address')"
				testid="mcp-url"
				class="font-mono"
			/>
		</section>
		<section class="flex min-w-0 flex-col gap-3.5">
			<h2 class="text-base font-semibold">
				{{ t('chatClients.calls') }}
			</h2>
			<p class="text-muted text-sm">{{ t('chatClients.callsHint') }}</p>
			<div
				v-if="data?.calls.length"
				v-table-roles
				data-testid="chat-calls"
			>
				<DataTable
					:data="data.calls"
					:columns="columns"
					:caption="t('chatClients.calls')"
					:get-row-id="callId"
					:classes="cards"
				>
					<template #cell-tool="{ row }">
						<span
							class="font-mono text-[13px] font-semibold wrap-anywhere"
							>{{ row.tool }}</span
						>
					</template>
					<template #cell-what="{ row }">
						<TabularNum
							:text="whatText(row)"
							data-testid="chat-what"
						/>
					</template>
					<template #cell-client="{ row }">{{ row.client }}</template>
					<template #cell-time="{ row }">
						<TabularNum :text="whenText(row.at)" />
					</template>
				</DataTable>
			</div>
			<p v-else-if="data" class="text-muted">
				{{ t('chatClients.noCalls') }}
			</p>
		</section>
	</div>
</template>
