<script setup lang="ts">
	import { computed, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { keepPreviousData, useQuery } from '@tanstack/vue-query';
	import { Button, Combobox, Field } from '@wirecore/wirelayer-vue';
	import { useDebounced } from '../../lib/debounced';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import {
		projectsQuery,
		projectText,
		type ProjectName,
	} from '../../lib/projects';

	/// The project a withdrawal is for. The last one is offered, never set.
	const props = defineProps<{ spaceId: string }>();
	const model = defineModel<ProjectName | null>({ required: true });
	const { t } = useI18n();

	const search = ref('');
	const term = useDebounced(search);
	const { data, error, isFetching } = useQuery({
		queryKey: computed(() => [
			'movements',
			props.spaceId,
			'projects',
			'field',
			term.value,
		]),
		queryFn: () =>
			gql(projectsQuery, {
				spaceId: props.spaceId,
				search: term.value || null,
				status: ['planned', 'running'],
			}),
		placeholderData: keepPreviousData,
	});
	const found = computed(() => data.value?.projects.projects ?? []);
	/// A text that chose nothing. It stays in the field, and nothing is booked
	/// without the project the person meant.
	const typed = ref('');
	const items = computed(() => {
		const chosen = model.value;
		const all =
			chosen && !found.value.some((p) => p.id === chosen.id)
				? [...found.value, chosen]
				: found.value;
		return [
			// The combobox shows only what it finds among its items.
			...(typed.value
				? [{ value: typed.value, label: typed.value, disabled: true }]
				: []),
			...all.map((p) => ({ value: p.id, label: projectText(p) })),
		];
	});
	const lastUsed = computed(() =>
		model.value ? null : data.value?.projects.lastUsed
	);

	/// The text while someone types, until the combobox takes it over: a click
	/// may leave the focus where it is. Null: nothing typed since.
	const typing = ref<string | null>(null);
	const text = computed(() => typing.value ?? typed.value);
	const refused = ref(false);
	function onType(value: string) {
		search.value = value;
		typing.value = value.trim();
		refused.value = false;
	}
	/// Chosen again, the same project is no new value; only its text comes back.
	function onText(value: string) {
		if (!model.value || value !== projectText(model.value)) return;
		typing.value = null;
		refused.value = false;
	}
	function set(project: ProjectName | null, left = '') {
		model.value = project;
		typed.value = left;
		typing.value = null;
		refused.value = false;
	}
	function choose(value: string | null) {
		const chosen = [...found.value, model.value].find(
			(p) => p?.id === value
		);
		set(chosen ?? null, chosen ? '' : (value ?? ''));
	}
	defineExpose({
		ready: () => {
			// Emptied, and the field not left yet.
			if (typing.value === '') set(null);
			const chosen = model.value && projectText(model.value);
			refused.value =
				!!text.value &&
				text.value.toLowerCase() !== chosen?.toLowerCase();
			return !refused.value;
		},
	});
</script>

<template>
	<div class="flex flex-col items-start gap-1">
		<Field
			:label="t('projects.one')"
			optional
			class="w-full"
			:error="
				refused
					? t('projects.notChosen', { text })
					: error
						? errorText(error)
						: undefined
			"
			><Combobox
				:model-value="model?.id ?? (typed || null)"
				:items="items"
				manual-filter
				allow-custom-value
				:loading="isFetching"
				:placeholder="t('projects.choose')"
				:empty-text="t('projects.noMatch')"
				stop-key-propagation
				data-testid="project"
				@update:model-value="choose"
				@input-value-change="onText"
				@filter-change="onType"
		/></Field>
		<Button
			v-if="lastUsed"
			type="button"
			variant="text"
			size="sm"
			class="h-auto min-h-8 text-start whitespace-normal wrap-anywhere"
			data-testid="project-last"
			@click="set(lastUsed)"
			>{{
				t('projects.lastUsed', { name: projectText(lastUsed) })
			}}</Button
		>
	</div>
</template>
