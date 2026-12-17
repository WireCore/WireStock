<script setup lang="ts">
	import { ref, watch } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
	import {
		Alert,
		Button,
		Field,
		Input,
		NativeSelect,
		Switch,
	} from '@wirecore/wirelayer-vue';
	import Sessions from '../components/settings/Sessions.vue';
	import { authClient } from '../lib/authClient';
	import { errorText } from '../lib/errorText';
	import { gql } from '../lib/graphql';
	import { meDocument } from '../lib/me';
	import { mySettingsQuery, updateMySettingsMutation } from '../lib/settings';

	const { t, locale } = useI18n();
	const queryClient = useQueryClient();

	const { data } = useQuery({
		queryKey: ['mySettings'],
		queryFn: () => gql(mySettingsQuery),
	});

	const { data: me } = useQuery({
		queryKey: ['me'],
		queryFn: () => gql(meDocument),
	});

	const language = ref<string>(locale.value);
	const expiryDigest = ref(true);
	const expiryDays = ref('3');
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
			expiryDays.value = String(d.mySettings.expiryDays);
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
					expiryDays: Number(expiryDays.value),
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
	<div class="flex max-w-xl flex-col gap-8 p-6">
		<form class="flex flex-col gap-4" @submit.prevent="save.mutate()">
			<h1 class="text-2xl font-semibold">{{ t('settings.title') }}</h1>
			<Alert v-if="error" status="danger">{{ error }}</Alert>
			<Alert v-if="saved" status="success">{{
				t('settings.saved')
			}}</Alert>
			<Field :label="t('settings.language')">
				<NativeSelect
					v-model="language"
					:items="[
						{ value: 'de', label: 'Deutsch' },
						{ value: 'en', label: 'English' },
					]"
				/>
			</Field>
			<Switch
				:checked="expiryDigest"
				data-testid="expiry-digest"
				@update:checked="(on: boolean) => (expiryDigest = on)"
				>{{ t('settings.expiryDigest') }}</Switch
			>
			<Field :label="t('settings.expiryDays')">
				<Input
					v-model="expiryDays"
					type="number"
					min="1"
					max="30"
					:disabled="!expiryDigest"
					required
				/>
			</Field>
			<div>
				<Button type="submit" :disabled="save.isPending.value">{{
					t('common.save')
				}}</Button>
			</div>
		</form>
		<Sessions />
	</div>
</template>
