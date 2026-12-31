<script setup lang="ts">
	import { computed, nextTick, ref, watch } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { RouterLink } from 'vue-router';
	import { useQuery, useQueryClient } from '@tanstack/vue-query';
	import {
		Alert,
		Button,
		DatePicker,
		Field,
		Input,
		NativeSelect,
		NumberInput,
	} from '@wirecore/wirelayer-vue';
	import {
		appliesTo,
		customFieldsQuery,
		options,
		type CustomField,
		type CustomValue,
	} from '../../lib/customFields';
	import { gql, type GqlError } from '../../lib/graphql';

	const props = defineProps<{
		spaceId: string;
		/// As typed: the fields follow it before it is saved.
		category: string;
		/// The saved values, also of fields that do not apply.
		saved: CustomValue[];
		canEdit: boolean;
	}>();
	const { t, locale } = useI18n();
	const queryClient = useQueryClient();

	const { data, error } = useQuery({
		queryKey: computed(() => ['customFields', props.spaceId]),
		queryFn: () => gql(customFieldsQuery, { spaceId: props.spaceId }),
	});
	const fields = computed(() =>
		(data.value?.customFields ?? []).filter((f) =>
			appliesTo(f, props.category)
		)
	);

	const mapOf = (values: CustomValue[]) =>
		new Map(values.map((v) => [v.fieldId, v.value]));
	const values = ref(mapOf(props.saved));
	const valueOf = (f: CustomField) => values.value.get(f.id) ?? '';
	const savedOf = (f: CustomField) =>
		props.saved.find((v) => v.fieldId === f.id)?.value ?? '';
	/// Fields that were refused, by id.
	const refused = ref(new Set<string>());
	function set(f: CustomField, value: string) {
		values.value.set(f.id, value);
		refused.value.delete(f.id);
	}

	/// Those that were changed; hidden ones and all others stay as they are.
	const input = () =>
		fields.value
			.filter((f) => valueOf(f).trim() !== savedOf(f))
			.map((f) => ({
				fieldId: f.id,
				value: valueOf(f).trim() || null,
			}));

	const checked = ref(false);
	const missing = (f: CustomField) => f.required && !valueOf(f).trim();
	/// Only this is refused: what was missing before stops nobody.
	const cleared = (f: CustomField) => missing(f) && !!savedOf(f);
	const problem = (f: CustomField) => {
		if (refused.value.has(f.id)) return t(`customFields.invalid.${f.type}`);
		return checked.value && cleared(f)
			? t('customFields.missing')
			: undefined;
	};
	// Another category brings other fields: they are not checked yet.
	watch(
		() => props.category,
		() => (checked.value = false)
	);

	const root = ref<HTMLElement>();
	async function focusProblem() {
		await nextTick();
		const f = fields.value.find(problem);
		if (!f) return;
		const field = [
			...(root.value?.querySelectorAll<HTMLElement>('[data-field]') ??
				[]),
		].find((el) => el.dataset.field === f.id);
		field
			?.querySelector<HTMLElement>('input, select, [tabindex="0"]')
			?.focus();
	}
	defineExpose({
		dirty: () => input().length > 0,
		input,
		reset: (saved: CustomValue[]) => {
			values.value = mapOf(saved);
			refused.value.clear();
			checked.value = false;
		},
		/// Whether no required value is being cleared; shows those that are.
		complete: () => {
			checked.value = true;
			const all = !fields.value.some(cleared);
			if (!all) void focusProblem();
			return all;
		},
		/// Shows a refused value at its field; false when it is none of them. The
		/// fields may have changed since they were loaded.
		refuse: async ({ reason, fieldId }: GqlError) => {
			if (reason !== 'FIELD_VALUE' && reason !== 'FIELD_GONE')
				return false;
			await queryClient.invalidateQueries({ queryKey: ['customFields'] });
			if (reason === 'FIELD_GONE' || !fieldId) return false;
			refused.value.add(fieldId);
			void focusProblem();
			return fields.value.some((f) => f.id === fieldId);
		},
	});

	const selectItems = (f: CustomField) => [
		{ value: '', label: '–' },
		// A removed one only while the article has it.
		...options(f, (id) => id === savedOf(f) || id === valueOf(f)),
	];
</script>

<template>
	<Alert v-if="error" status="danger" data-testid="product-fields-error">{{
		t('customFields.loadFailed')
	}}</Alert>
	<section
		v-if="fields.length"
		ref="root"
		class="flex min-w-0 flex-col gap-3"
		data-testid="product-fields"
	>
		<div class="flex flex-wrap items-center justify-between gap-3">
			<h3 class="text-sm font-semibold">{{ t('customFields.title') }}</h3>
			<Button v-if="canEdit" as-child variant="text" size="sm"
				><RouterLink
					:to="{ name: 'space-fields', params: { id: spaceId } }"
					data-testid="manage-fields"
					>{{ t('customFields.manage') }}</RouterLink
				></Button
			>
		</div>
		<div class="ws-half">
			<div
				v-for="f in fields"
				:key="f.id"
				:data-field="f.id"
				class="min-w-0 max-sm:col-span-2"
			>
				<Field
					:label="f.name"
					:optional="!f.required"
					:error="problem(f)"
					:helper-text="
						missing(f) && !problem(f)
							? t('customFields.missingHint')
							: undefined
					"
				>
					<NativeSelect
						v-if="f.type === 'choice' || f.type === 'boolean'"
						:model-value="valueOf(f)"
						:items="selectItems(f)"
						:disabled="!canEdit"
						:data-testid="`custom-${f.id}`"
						@update:model-value="(v) => set(f, String(v ?? ''))"
					/>
					<!-- Out of range is refused with a message, not corrected. -->
					<NumberInput
						v-else-if="f.type === 'number'"
						:model-value="valueOf(f) ? Number(valueOf(f)) : null"
						clamp-behavior="none"
						:locale="locale"
						:disabled="!canEdit"
						class="ws-num"
						:classes="{ button: 'max-sm:w-11' }"
						:data-testid="`custom-${f.id}`"
						@update:model-value="
							(n) => set(f, n == null ? '' : String(n))
						"
					/>
					<DatePicker
						v-else-if="f.type === 'date'"
						:model-value="valueOf(f) || null"
						:locale="locale"
						:disabled="!canEdit"
						clearable
						:data-testid="`custom-${f.id}`"
						@update:model-value="(d) => set(f, d ?? '')"
					/>
					<Input
						v-else
						:model-value="valueOf(f)"
						maxlength="1000"
						:disabled="!canEdit"
						:data-testid="`custom-${f.id}`"
						@update:model-value="(v) => set(f, String(v ?? ''))"
					/>
				</Field>
			</div>
		</div>
	</section>
</template>
