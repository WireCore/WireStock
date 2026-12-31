<script setup lang="ts">
	import { computed, ref, watch } from 'vue';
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
	const items = computed(() => {
		const chosen = model.value;
		const all =
			chosen && !found.value.some((p) => p.id === chosen.id)
				? [chosen, ...found.value]
				: found.value;
		return all.map((p) => ({ value: p.id, label: projectText(p) }));
	});
	const lastUsed = computed(() =>
		model.value ? null : data.value?.projects.lastUsed
	);

	/// What was typed since the last choice: the field drops it when it is left.
	const typed = ref('');
	const refused = ref('');
	function choose(id: string | null) {
		model.value = found.value.find((p) => p.id === id) ?? null;
	}
	watch(model, () => (typed.value = refused.value = ''));
	defineExpose({
		/// False, once, when a text was typed and no project chosen by it: nothing
		/// is booked without the project the person meant.
		ready: () => {
			refused.value = typed.value.trim();
			typed.value = '';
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
					? t('projects.notChosen', { text: refused })
					: error
						? errorText(error)
						: undefined
			"
			@input="typed = ($event.target as HTMLInputElement).value"
			><Combobox
				:model-value="model?.id ?? null"
				:items="items"
				manual-filter
				:loading="isFetching"
				:placeholder="t('projects.choose')"
				:empty-text="t('projects.noMatch')"
				stop-key-propagation
				data-testid="project"
				@update:model-value="choose"
				@filter-change="(text: string) => (search = text)"
		/></Field>
		<Button
			v-if="lastUsed"
			type="button"
			variant="text"
			size="sm"
			class="h-auto min-h-8 text-start whitespace-normal wrap-anywhere"
			data-testid="project-last"
			@click="model = lastUsed"
			>{{
				t('projects.lastUsed', { name: projectText(lastUsed) })
			}}</Button
		>
	</div>
</template>
