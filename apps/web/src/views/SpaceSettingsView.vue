<script setup lang="ts">
	import { computed, ref, watch } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useRoute, useRouter } from 'vue-router';
	import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
	import {
		Alert,
		Button,
		Field,
		Input,
		NativeSelect,
		Switch,
	} from '@wirecore/wirelayer-vue';
	import { errorText } from '../lib/errorText';
	import { gql } from '../lib/graphql';
	import { meDocument } from '../lib/me';
	import {
		effectiveRole,
		deleteSpaceMutation,
		spaceQuery,
		updateSpaceMutation,
	} from '../lib/spaces';

	// The modules beyond release 1 cannot be switched yet.
	const MODULES = [
		['expiry', true],
		['shopping', true],
		['minStock', true],
		['inventory', true],
		['units', false],
		['batches', false],
		['serials', false],
		['orders', false],
		['projects', false],
		['assignments', false],
		['valuation', false],
	] as const;

	const { t } = useI18n();
	const id = String(useRoute().params.id);
	const router = useRouter();
	const queryClient = useQueryClient();

	const { data, error: loadError } = useQuery({
		queryKey: ['space', id],
		queryFn: () => gql(spaceQuery, { id }),
	});
	const { data: me } = useQuery({
		queryKey: ['me'],
		queryFn: () => gql(meDocument),
	});
	const space = computed(() => data.value?.space);
	const manager = computed(() => space.value?.myRole === 'manager');
	// A read-only space shows its settings but takes no change.
	const canEdit = computed(
		() => !!space.value && effectiveRole(space.value) === 'manager'
	);
	// Only the owner deletes: the private owner or an organisation owner/admin.
	const isOwner = computed(() => {
		const s = space.value;
		if (!s || !me.value) return false;
		if (s.owner.kind === 'user') return s.owner.id === me.value.me.id;
		return me.value.me.organizations.some(
			(m) => m.organization.id === s.owner.id && m.role !== 'member'
		);
	});

	const name = ref('');
	const mode = ref<'household' | 'business'>('household');
	const timezone = ref('');
	const modules = ref<string[]>([]);
	const error = ref('');
	const saved = ref(false);
	watch(
		space,
		(s) => {
			if (!s) return;
			name.value = s.name;
			mode.value = s.mode;
			timezone.value = s.timezone;
			modules.value = [...s.modules];
		},
		{ immediate: true }
	);

	function toggle(key: string, on: boolean) {
		modules.value = on
			? [...modules.value, key]
			: modules.value.filter((m) => m !== key);
	}

	const save = useMutation({
		mutationFn: () =>
			gql(updateSpaceMutation, {
				id,
				input: {
					name: name.value,
					mode: mode.value,
					timezone: timezone.value,
					modules: modules.value,
				},
			}),
		onSuccess: async () => {
			error.value = '';
			saved.value = true;
			await queryClient.invalidateQueries({ queryKey: ['space', id] });
			await queryClient.invalidateQueries({ queryKey: ['spaces'] });
		},
		onError: (e) => (error.value = errorText(e)),
	});
	const remove = useMutation({
		mutationFn: () => gql(deleteSpaceMutation, { id }),
		onSuccess: async () => {
			await queryClient.invalidateQueries({ queryKey: ['spaces'] });
			await router.push({ name: 'home' });
		},
		onError: (e) => (error.value = errorText(e)),
	});

	function confirmDelete() {
		if (confirm(t('spaces.deleteConfirm', { name: name.value })))
			remove.mutate();
	}
</script>

<template>
	<section class="flex max-w-xl flex-col gap-4">
		<Alert v-if="loadError || (data && !space)" status="danger">{{
			t('errors.NOT_FOUND')
		}}</Alert>
		<Alert v-else-if="space && !manager" status="info">{{
			t('spaces.managersOnly')
		}}</Alert>
		<form
			v-else-if="space"
			class="flex flex-col gap-4"
			@submit.prevent="save.mutate()"
		>
			<h2 class="text-lg font-semibold">
				{{ t('spaces.settingsOf', { name: space.name }) }}
			</h2>
			<Alert v-if="error" status="danger">{{ error }}</Alert>
			<Alert v-if="saved" status="success">{{ t('spaces.saved') }}</Alert>
			<!-- Read-only space: the values stay visible, the controls are disabled. -->
			<fieldset :disabled="!canEdit" class="contents">
				<Field :label="t('spaces.name')"
					><Input v-model="name" required
				/></Field>
				<Field :label="t('spaces.mode')">
					<NativeSelect
						v-model="mode"
						:items="[
							{
								value: 'household',
								label: t('spaces.household'),
							},
							{ value: 'business', label: t('spaces.business') },
						]"
					/>
				</Field>
				<Field :label="t('spaces.timezone')"
					><Input v-model="timezone" required
				/></Field>
				<fieldset class="flex flex-col gap-2">
					<legend class="font-semibold">
						{{ t('spaces.modules') }}
					</legend>
					<Switch
						v-for="[key, available] in MODULES"
						:key="key"
						:checked="modules.includes(key)"
						:disabled="!available"
						:description="
							available ? undefined : t('spaces.comingLater')
						"
						@update:checked="(on: boolean) => toggle(key, on)"
						>{{ t(`modules.${key}`) }}</Switch
					>
				</fieldset>
			</fieldset>
			<div v-if="canEdit" class="flex gap-2">
				<Button type="submit" :disabled="save.isPending.value">{{
					t('common.save')
				}}</Button>
				<Button
					v-if="isOwner"
					variant="danger"
					type="button"
					data-testid="delete-space"
					@click="confirmDelete"
					>{{ t('spaces.delete') }}</Button
				>
			</div>
		</form>
	</section>
</template>
