<script setup lang="ts">
	import { computed, ref, watch } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
	import {
		Alert,
		Button,
		Field,
		NativeSelect,
		NumberInput,
		PageHeader,
		Switch,
	} from '@wirecore/wirelayer-vue';
	import FieldsEntry from '../components/fields/FieldsEntry.vue';
	import ChatClients from '../components/settings/ChatClients.vue';
	import Sessions from '../components/settings/Sessions.vue';
	import { authClient } from '../lib/authClient';
	import { errorText } from '../lib/errorText';
	import { gql } from '../lib/graphql';
	import { meDocument } from '../lib/me';
	import { mySettingsQuery, updateMySettingsMutation } from '../lib/settings';
	import { spacesQuery } from '../lib/spaces';
	import { useSessionStore } from '../stores/session';

	const { t, locale } = useI18n();
	const queryClient = useQueryClient();
	const session = useSessionStore();

	const { data } = useQuery({
		queryKey: ['mySettings'],
		queryFn: () => gql(mySettingsQuery),
	});

	const { data: me } = useQuery({
		queryKey: ['me'],
		queryFn: () => gql(meDocument),
	});

	const { data: spaces } = useQuery({
		queryKey: ['spaces', null],
		queryFn: () => gql(spacesQuery, { organizationId: undefined }),
	});
	/// The custom fields of the private catalog are reached through a space of it.
	const own = computed(() =>
		spaces.value?.spaces.find(
			(s) => s.owner.kind === 'user' && s.owner.id === me.value?.me.id
		)
	);

	const language = ref<string>(locale.value);
	const expiryDigest = ref(true);
	const expiryDays = ref(3);
	const error = ref('');
	const saved = ref(false);
	watch(
		me,
		(m) => {
			if (m) language.value = m.me.locale;
		},
		{ immediate: true }
	);
	watch(
		data,
		(d) => {
			if (!d) return;
			expiryDigest.value = d.mySettings.expiryDigest;
			expiryDays.value = d.mySettings.expiryDays;
		},
		{ immediate: true }
	);

	const save = useMutation({
		mutationFn: async () => {
			// The language lives on the account (it picks the mail template).
			if (language.value !== me.value?.me.locale) {
				const result = await authClient.updateUser({
					locale: language.value,
				} as Parameters<typeof authClient.updateUser>[0]);
				if (result.error) throw new Error(result.error.message);
			}
			return gql(updateMySettingsMutation, {
				input: {
					expiryDigest: expiryDigest.value,
					expiryDays: expiryDays.value,
				},
			});
		},
		onSuccess: async () => {
			error.value = '';
			saved.value = true;
			locale.value = language.value;
			document.documentElement.lang = language.value;
			await queryClient.invalidateQueries({ queryKey: ['mySettings'] });
			await queryClient.invalidateQueries({ queryKey: ['me'] });
		},
		onError: (e) => (error.value = errorText(e)),
	});
</script>

<template>
	<div class="flex flex-col gap-7 p-6">
		<PageHeader :title="t('settings.title')" />
		<div class="grid gap-16 md:grid-cols-2">
			<form
				class="flex min-w-0 flex-col gap-10"
				@submit.prevent="save.mutate()"
			>
				<Alert v-if="error" status="danger">{{ error }}</Alert>
				<Alert v-if="saved" status="success">{{
					t('settings.saved')
				}}</Alert>
				<section class="flex flex-col gap-4">
					<h2 class="text-base font-semibold">
						{{ t('settings.general') }}
					</h2>
					<Field :label="t('settings.language')" class="max-w-70">
						<NativeSelect
							v-model="language"
							:items="[
								{ value: 'de', label: 'Deutsch' },
								{ value: 'en', label: 'English' },
							]"
						/>
					</Field>
				</section>
				<section class="flex flex-col gap-4">
					<h2 class="text-base font-semibold">
						{{ t('settings.reminders') }}
					</h2>
					<Switch
						:checked="expiryDigest"
						:description="t('settings.expiryDigestHint')"
						data-testid="expiry-digest"
						@update:checked="(on: boolean) => (expiryDigest = on)"
						>{{
							t(
								data?.mySettings.overdueDevices
									? 'settings.expiryOverdueDigest'
									: 'settings.expiryDigest'
							)
						}}</Switch
					>
					<Field
						:label="t('settings.expiryDays')"
						:helper-text="t('settings.expiryDaysHint')"
						class="max-w-70"
					>
						<NumberInput
							v-model="expiryDays"
							:min="1"
							:max="30"
							:allow-negative="false"
							:allow-decimal="false"
							empty-fallback="previous"
							:suffix="t('catalog.days')"
							:locale="locale"
							:disabled="!expiryDigest"
							class="ws-num"
							data-testid="expiry-days"
						/>
					</Field>
					<div>
						<Button
							type="submit"
							:disabled="save.isPending.value"
							>{{ t('common.save') }}</Button
						>
					</div>
				</section>
			</form>
			<Sessions />
			<FieldsEntry v-if="own" :space-id="own.id" />
			<ChatClients
				v-if="session.instance?.mcpUrl"
				:url="session.instance.mcpUrl"
			/>
		</div>
	</div>
</template>
