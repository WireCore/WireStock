<script setup lang="ts">
	import { computed, ref, watch } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useRoute, useRouter } from 'vue-router';
	import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
	import { Link, Trash2 } from '@lucide/vue';
	import {
		Alert,
		Button,
		Field,
		Input,
		NativeSelect,
		Switch,
		confirm,
	} from '@wirecore/wirelayer-vue';
	import FieldsEntry from '../components/fields/FieldsEntry.vue';
	import { errorText } from '../lib/errorText';
	import { gql } from '../lib/graphql';
	import { meDocument } from '../lib/me';
	import {
		effectiveRole,
		deleteSpaceMutation,
		ownsSpace,
		spaceQuery,
		updateSpaceMutation,
	} from '../lib/spaces';
	import { useSessionStore } from '../stores/session';

	const MODULES = [
		'shopping',
		'minStock',
		'units',
		'inventory',
		'orders',
		'projects',
		'assignments',
		'serials',
		'valuation',
		'expiry',
		'batches',
	] as const;

	const i18n = useI18n();
	const { t } = i18n;
	const session = useSessionStore();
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
	const isOwner = computed(
		() => !!space.value && !!me.value && ownsSpace(space.value, me.value.me)
	);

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
			modules.value = [...s.modules, ...s.pausedModules];
		},
		{ immediate: true }
	);

	const isLocked = (key: string) =>
		!!space.value?.lockedModules.includes(key);
	/// Switched on, but the plan lost it: it stays on until switched off.
	const isPaused = (key: string) =>
		!!space.value?.pausedModules.includes(key);
	const wasOn = (key: string) =>
		!!space.value?.modules.includes(key) || isPaused(key);
	const lockedNames = computed(() =>
		MODULES.filter(isLocked)
			.map((key) => t(`modules.${key}`))
			.join(', ')
	);
	const lacksSerials = (key: string) =>
		key === 'assignments' &&
		(!modules.value.includes('serials') || isLocked('serials'));
	/// Assignments go off with serials and come back with them until it is saved.
	/// Not when they were stored without: saving must not drop them unseen.
	const offWithSerials = (key: string) =>
		key === 'assignments' &&
		!modules.value.includes('serials') &&
		!(isPaused(key) && !wasOn('serials'));
	const isOn = (key: string) =>
		modules.value.includes(key) && !offWithSerials(key);
	/// What is on can always be switched off, and on again until it is saved.
	const isDisabled = (key: string) =>
		!isOn(key) &&
		(offWithSerials(key) ||
			(!isPaused(key) && (isLocked(key) || lacksSerials(key))));
	function hint(key: string) {
		if (isLocked(key)) return t('modules.locked');
		if (lacksSerials(key)) return t('modules.needsSerials');
		return i18n.te(`modules.hints.${key}`)
			? t(`modules.hints.${key}`)
			: undefined;
	}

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
					modules: modules.value.filter(
						(m) => isOn(m) && !isPaused(m)
					),
					pausedModules: modules.value.filter(
						(m) => isOn(m) && isPaused(m)
					),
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

	async function confirmDelete() {
		const ok = await confirm({
			title: t('spaces.deleteTitle', { name: space.value!.name }),
			description: t('spaces.deleteConfirm'),
			status: 'danger',
			confirmLabel: t('spaces.delete'),
			cancelLabel: t('common.cancel'),
		});
		if (ok) remove.mutate();
	}
</script>

<template>
	<section class="flex flex-col gap-4">
		<Alert v-if="loadError || (data && !space)" status="danger">{{
			t('errors.NOT_FOUND')
		}}</Alert>
		<Alert v-else-if="space && !manager" status="info">{{
			t('spaces.managersOnly')
		}}</Alert>
		<template v-else-if="space">
			<Alert v-if="error" status="danger">{{ error }}</Alert>
			<Alert v-if="saved" status="success">{{ t('spaces.saved') }}</Alert>
			<!-- Read-only space: the values stay visible, the controls are disabled. -->
			<form
				class="grid gap-7 md:grid-cols-2"
				@submit.prevent="save.mutate()"
			>
				<div class="flex min-w-0 flex-col gap-9">
					<fieldset
						:disabled="!canEdit"
						class="flex flex-col gap-4"
						data-testid="space-general"
					>
						<legend class="mb-3 text-base font-semibold">
							{{ t('spaces.general') }}
						</legend>
						<Field :label="t('spaces.name')"
							><Input v-model="name" required
						/></Field>
						<Field
							:label="t('spaces.mode')"
							:helper-text="t('spaces.modeHint')"
						>
							<NativeSelect
								v-model="mode"
								:items="[
									{
										value: 'household',
										label: t('spaces.household'),
									},
									{
										value: 'business',
										label: t('spaces.business'),
									},
								]"
							/>
						</Field>
						<Field :label="t('spaces.timezone')"
							><Input v-model="timezone" required
						/></Field>
						<div v-if="canEdit">
							<Button
								type="submit"
								:disabled="save.isPending.value"
								>{{ t('common.save') }}</Button
							>
						</div>
					</fieldset>
					<FieldsEntry :space-id="id" />
					<section class="flex flex-col items-start gap-3">
						<h2 class="text-base font-semibold">
							{{ t('spaces.delete') }}
						</h2>
						<p class="text-muted text-sm">
							{{ t('spaces.deleteHint', { name: space.name }) }}
						</p>
						<Button
							v-if="canEdit && isOwner"
							variant="outline"
							color="danger"
							type="button"
							:leading-icon="Trash2"
							data-testid="delete-space"
							@click="confirmDelete"
							>{{ t('spaces.delete') }}</Button
						>
					</section>
				</div>
				<div class="flex min-w-0 flex-col gap-5">
					<fieldset :disabled="!canEdit" class="flex flex-col">
						<legend class="mb-3 text-base font-semibold">
							{{ t('spaces.modules') }}
						</legend>
						<ul class="ws-list">
							<li v-for="key in MODULES" :key="key" class="py-3">
								<Switch
									:checked="isOn(key)"
									:disabled="isDisabled(key)"
									:description="hint(key)"
									@update:checked="
										(on: boolean) => toggle(key, on)
									"
									>{{ t(`modules.${key}`) }}</Switch
								>
							</li>
						</ul>
					</fieldset>
					<Alert
						v-if="lockedNames"
						status="info"
						:title="
							t('modules.lockedTitle', { names: lockedNames })
						"
						data-testid="modules-locked"
					>
						{{ t('modules.lockedHint') }}
						<template
							v-if="session.instance?.wirecloudUrl"
							#actions
						>
							<Button
								as-child
								variant="outline"
								size="sm"
								:leading-icon="Link"
								><a :href="session.instance.wirecloudUrl">{{
									t('wirecloud.manage')
								}}</a></Button
							>
						</template>
					</Alert>
				</div>
			</form>
		</template>
	</section>
</template>
