<script setup lang="ts">
	import { computed, ref, useId } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useMutation, useQueryClient } from '@tanstack/vue-query';
	import { FolderKanban } from '@lucide/vue';
	import { newMovementId } from '@wirestock/client';
	import {
		Alert,
		Button,
		Dialog,
		DialogContent,
		Field,
		Input,
		Textarea,
		toast,
	} from '@wirecore/wirelayer-vue';
	import { errorText } from '../../lib/errorText';
	import { gql, type GqlError } from '../../lib/graphql';
	import {
		createProjectMutation,
		updateProjectMutation,
		type ProjectRow,
	} from '../../lib/projects';

	const props = defineProps<{
		spaceId: string;
		/// None: a new one.
		project?: ProjectRow;
	}>();
	const emit = defineEmits<{ done: [project: ProjectRow]; cancel: [] }>();
	const { t } = useI18n();
	const queryClient = useQueryClient();
	const formId = useId();
	// Created once per opened dialog, so a retry creates one project.
	const id = newMovementId();

	/// As it was opened: a reload behind it does not change the form. A CONFLICT
	/// replaces it.
	const saved = ref(props.project);
	const form = ref({ name: '', number: '', customer: '', note: '' });
	function show() {
		const { name, number, customer, note } = saved.value ?? {};
		form.value = {
			name: name ?? '',
			number: number ?? '',
			customer: customer ?? '',
			note: note ?? '',
		};
	}
	show();

	const nameMissing = ref(false);
	const conflict = ref(false);
	const failure = ref<GqlError>();
	const taken = computed(
		() => failure.value?.reason === 'PROJECT_NUMBER_TAKEN'
	);
	const refresh = () =>
		queryClient.invalidateQueries({ queryKey: ['movements'] });

	const save = useMutation({
		mutationFn: async () => {
			const { spaceId } = props;
			const { name, number, customer, note } = form.value;
			const input = {
				name: name.trim(),
				number: number.trim() || null,
				customer: customer.trim() || null,
				note: note.trim() || null,
			};
			if (!saved.value)
				return (
					await gql(createProjectMutation, {
						spaceId,
						input: { id, ...input },
					})
				).createProject;
			return (
				await gql(updateProjectMutation, {
					spaceId,
					id: saved.value.id,
					input: { ...input, revision: saved.value.revision },
				})
			).updateProject;
		},
		onSuccess: async (project) => {
			toast({
				type: 'success',
				title: t(saved.value ? 'projects.saved' : 'projects.created', {
					name: project.name,
				}),
			});
			await refresh();
			emit('done', project);
		},
		onError: async (e) => {
			const { code, current } = e as GqlError;
			if (code === 'CONFLICT' && current) {
				// Shows what is saved now; the next save goes against its revision.
				saved.value = {
					...saved.value!,
					...(current as Partial<ProjectRow>),
				};
				show();
				conflict.value = true;
			} else failure.value = e as GqlError;
			await refresh();
		},
	});
	function submit() {
		if (save.isPending.value) return;
		failure.value = undefined;
		conflict.value = false;
		nameMissing.value = !form.value.name.trim();
		if (!nameMissing.value) save.mutate();
	}
</script>

<template>
	<Dialog :open="true" @update:open="(open) => !open && emit('cancel')">
		<DialogContent
			:title="t(saved ? 'projects.edit' : 'projects.new')"
			:icon="FolderKanban"
			class="ws-touch"
			scroll-behavior="inside"
		>
			<form
				:id="formId"
				class="flex flex-col gap-4"
				novalidate
				data-testid="project-form"
				@submit.prevent="submit"
			>
				<Alert
					v-if="failure && !taken"
					status="danger"
					data-testid="project-error"
					>{{ errorText(failure) }}</Alert
				>
				<Alert
					v-if="conflict"
					status="info"
					:title="t('projects.conflictTitle')"
					data-testid="project-conflict"
					>{{ t('catalog.conflict') }}</Alert
				>
				<Field
					:label="t('stock.name')"
					:error="nameMissing ? t('stock.nameMissing') : undefined"
					><Input
						v-model="form.name"
						required
						maxlength="255"
						autocomplete="off"
						data-autofocus
						data-testid="project-name"
				/></Field>
				<Field
					:label="t('projects.number')"
					optional
					:error="taken ? errorText(failure) : undefined"
					><Input
						v-model="form.number"
						maxlength="64"
						autocomplete="off"
						data-testid="project-number"
				/></Field>
				<Field :label="t('projects.customer')" optional
					><Input
						v-model="form.customer"
						maxlength="255"
						autocomplete="off"
						data-testid="project-customer"
				/></Field>
				<Field :label="t('stock.note')" optional
					><Textarea
						v-model="form.note"
						maxlength="1000"
						:rows="2"
						data-testid="project-note"
				/></Field>
			</form>
			<template #footer>
				<Button variant="outline" @click="emit('cancel')">{{
					t('common.cancel')
				}}</Button>
				<Button
					type="submit"
					:form="formId"
					:disabled="save.isPending.value"
					data-testid="project-submit"
					>{{ t(saved ? 'common.save' : 'projects.create') }}</Button
				>
			</template>
		</DialogContent>
	</Dialog>
</template>
