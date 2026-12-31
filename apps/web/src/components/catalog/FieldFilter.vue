<script setup lang="ts">
	import { computed, ref, watch } from 'vue';
	import { useI18n } from 'vue-i18n';
	import {
		DatePicker,
		Field,
		Input,
		NativeSelect,
		NumberInput,
	} from '@wirecore/wirelayer-vue';
	import type { FieldFilter } from '../../lib/catalog';
	import { options, type CustomField } from '../../lib/customFields';
	import { useDebounced } from '../../lib/debounced';

	// shortcut: one field at a time, take a list when people combine fields.
	const props = defineProps<{ fields: CustomField[] }>();
	/// None: all articles.
	const filter = defineModel<FieldFilter | undefined>();
	const { t, locale } = useI18n();

	const fieldId = ref('');
	/// '' any value, `empty`, or the choice.
	const wanted = ref('');
	const text = ref('');
	const term = useDebounced(text);
	const from = ref('');
	const to = ref('');
	/// None also when the field was deleted meanwhile.
	const field = computed(() =>
		props.fields.find((f) => f.id === fieldId.value)
	);
	function choose(id: string) {
		fieldId.value = id;
		wanted.value = text.value = from.value = to.value = '';
	}
	const ranged = computed(
		() => field.value?.type === 'number' || field.value?.type === 'date'
	);
	watch(
		[field, wanted, term, from, to],
		() => {
			const f = field.value;
			if (!f) return (filter.value = undefined);
			const base = { fieldId: f.id };
			if (wanted.value === 'empty')
				return (filter.value = { ...base, empty: true });
			filter.value =
				f.type === 'text'
					? { ...base, contains: term.value || null }
					: ranged.value
						? {
								...base,
								from: from.value || null,
								to: to.value || null,
							}
						: { ...base, equals: wanted.value || null };
		},
		{ immediate: true }
	);
	const conditions = computed(() => [
		{ value: '', label: t('customFields.withValue') },
		...(field.value && ['choice', 'boolean'].includes(field.value.type)
			? options(field.value, () => true)
			: []),
		{ value: 'empty', label: t('customFields.withoutValue') },
	]);
	const number = (text: string) => (text ? Number(text) : null);
	const ends = [
		{ key: 'from', end: from },
		{ key: 'to', end: to },
	] as const;
</script>

<template>
	<div class="ws-touch flex min-w-0 flex-col gap-3">
		<NativeSelect
			:model-value="field?.id ?? ''"
			:aria-label="t('customFields.filter')"
			:items="[
				{ value: '', label: t('customFields.noFilter') },
				...fields.map((f) => ({ value: f.id, label: f.name })),
			]"
			data-testid="filter-field"
			@update:model-value="(v) => choose(String(v ?? ''))"
		/>
		<template v-if="field">
			<NativeSelect
				v-model="wanted"
				:aria-label="field.name"
				:items="conditions"
				data-testid="filter-value"
			/>
			<Input
				v-if="field.type === 'text' && !wanted"
				v-model="text"
				maxlength="1000"
				:placeholder="t('customFields.contains')"
				:aria-label="t('customFields.containsOf', { name: field.name })"
				data-testid="filter-text"
			/>
			<div v-else-if="ranged && !wanted" class="flex flex-col gap-2">
				<Field
					v-for="{ key, end } in ends"
					:key="key"
					:label="t(`customFields.${key}`)"
				>
					<NumberInput
						v-if="field.type === 'number'"
						:model-value="number(end.value)"
						clamp-behavior="none"
						:stepper="false"
						:locale="locale"
						class="ws-num"
						:data-testid="`filter-${key}`"
						@update:model-value="
							(n) => (end.value = n == null ? '' : String(n))
						"
					/>
					<DatePicker
						v-else
						:model-value="end.value || null"
						:locale="locale"
						clearable
						:data-testid="`filter-${key}`"
						@update:model-value="(d) => (end.value = d ?? '')"
					/>
				</Field>
			</div>
		</template>
	</div>
</template>
