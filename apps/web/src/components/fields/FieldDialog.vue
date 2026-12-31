<script setup lang="ts">
	import { computed, nextTick, ref, useId } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
	import { ArrowUp, ListPlus, Plus, X } from '@lucide/vue';
	import {
		Alert,
		Button,
		Checkbox,
		confirm,
		Dialog,
		DialogContent,
		Field,
		IconButton,
		Input,
		NativeSelect,
		Switch,
		toast,
	} from '@wirecore/wirelayer-vue';
	import {
		createCustomFieldMutation,
		customFieldUsageQuery,
		productCategoriesQuery,
		updateCustomFieldMutation,
		type CustomField,
	} from '../../lib/customFields';
	import { errorText } from '../../lib/errorText';
	import { gql, type GqlError } from '../../lib/graphql';

	const props = defineProps<{
		spaceId: string;
		/// None: a new one.
		field?: CustomField;
	}>();
	const emit = defineEmits<{ done: []; cancel: [] }>();
	const { t } = useI18n();
	const queryClient = useQueryClient();
	const formId = useId();

	const TYPES = ['choice', 'text', 'number', 'date', 'boolean'] as const;
	/// `key` keeps the inputs apart; `id` only of a choice that is saved.
	type Choice = { key: number; id?: string; name: string };
	let keys = 0;

	/// As it was opened: a reload behind it does not change the form. A CONFLICT
	/// replaces it.
	const saved = ref(props.field);
	const name = ref('');
	const type = ref<CustomField['type']>('choice');
	const choices = ref<Choice[]>([]);
	/// All categories, or those that are chosen.
	const scope = ref<'all' | 'some'>('all');
	const categories = ref<string[]>([]);
	const required = ref(false);
	function show() {
		const f = saved.value;
		name.value = f?.name ?? '';
		type.value = f?.type ?? 'choice';
		choices.value = (f?.choices ?? [])
			.filter((c) => !c.removed)
			.map((c) => ({ key: keys++, id: c.id, name: c.name }));
		if (!choices.value.length)
			choices.value.push({ key: keys++, name: '' });
		scope.value = f?.categories.length ? 'some' : 'all';
		categories.value = [...(f?.categories ?? [])];
		required.value = !!f?.required;
	}
	show();
	const removedNames = computed(() =>
		(saved.value?.choices ?? []).filter((c) => c.removed).map((c) => c.name)
	);

	const { data: known, error: categoriesError } = useQuery({
		// Not a text there: that is a search.
		queryKey: ['catalog', props.spaceId, { of: 'categories' }],
		queryFn: () => gql(productCategoriesQuery, { spaceId: props.spaceId }),
	});
	const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
	/// Also those of the field that no article has (any more).
	const offered = computed(() => {
		const all = [...(known.value?.productCategories ?? [])];
		for (const c of [
			...(saved.value?.categories ?? []),
			...categories.value,
		])
			if (!all.some((other) => same(other, c))) all.push(c);
		return all;
	});
	const chosen = (category: string) =>
		categories.value.some((c) => same(c, category));
	function choose(category: string, on: boolean) {
		categories.value = categories.value.filter((c) => !same(c, category));
		if (on) categories.value.push(category);
	}

	const form = ref<HTMLElement>();
	const inputs = () =>
		form.value?.querySelectorAll<HTMLElement>('[data-choice] input');
	async function focusChoice(i: number) {
		await nextTick();
		inputs()?.item(i)?.focus();
	}
	function addChoice() {
		choices.value.push({ key: keys++, name: '' });
		void focusChoice(choices.value.length - 1);
	}
	function removeChoice(i: number) {
		choices.value.splice(i, 1);
		// Its button is gone with it.
		if (choices.value.length)
			void focusChoice(Math.min(i, choices.value.length - 1));
		else addChoice();
	}
	function raise(i: number) {
		choices.value.splice(i - 1, 0, ...choices.value.splice(i, 1));
		void focusChoice(i - 1);
	}

	const checked = ref(false);
	const failure = ref<GqlError>();
	const conflict = ref(false);
	const nameError = computed(() =>
		checked.value && !name.value.trim()
			? t('stock.nameMissing')
			: failure.value?.reason === 'FIELD_TAKEN'
				? errorText(failure.value)
				: undefined
	);
	/// A new row left empty is none; a saved choice needs its name.
	const taken = computed(() =>
		choices.value
			.map(({ id, name }) => ({ id, name: name.trim() }))
			.filter((c) => c.id || c.name)
	);
	const choicesError = computed(() => {
		if (!checked.value || type.value !== 'choice') return undefined;
		const names = taken.value.map((c) => c.name.toLowerCase());
		if (!names.length) return t('customFields.choicesMissing');
		if (names.includes('')) return t('customFields.choiceEmpty');
		return new Set(names).size < names.length
			? t('customFields.choiceTwice')
			: undefined;
	});
	const categoriesMissing = computed(
		() =>
			checked.value && scope.value === 'some' && !categories.value.length
	);

	/// Asks when choices go that articles have. Counted when it is saved.
	async function mayRemove(field: CustomField) {
		const gone = field.choices.filter(
			(c) =>
				!c.removed &&
				// Typed again it is the same choice.
				!taken.value.some(
					(now) =>
						now.id === c.id || (!now.id && same(now.name, c.name))
				)
		);
		if (!gone.length) return true;
		const { customFieldUsage } = await gql(customFieldUsageQuery, {
			spaceId: props.spaceId,
			id: field.id,
		});
		const used = customFieldUsage.choices.filter(
			(c) => c.products && gone.some((g) => g.id === c.id)
		);
		if (!used.length) return true;
		return confirm({
			title: t('customFields.removeChoiceTitle', {
				names: gone
					.filter((g) => used.some((u) => u.id === g.id))
					.map((g) => g.name)
					.join(', '),
			}),
			description: t(
				'customFields.removeChoiceText',
				used.reduce((sum, c) => sum + c.products, 0)
			),
			status: 'warn',
			confirmLabel: t('customFields.removeChoice'),
			cancelLabel: t('common.cancel'),
		});
	}

	const save = useMutation({
		mutationFn: async () => {
			const { spaceId } = props;
			const input = {
				name: name.value.trim(),
				...(type.value === 'choice' && { choices: taken.value }),
				categories: scope.value === 'some' ? categories.value : [],
				required: required.value,
			};
			if (!saved.value) {
				await gql(createCustomFieldMutation, {
					spaceId,
					input: { ...input, type: type.value },
				});
				return true;
			}
			if (type.value === 'choice' && !(await mayRemove(saved.value)))
				return false;
			await gql(updateCustomFieldMutation, {
				spaceId,
				id: saved.value.id,
				input: { ...input, revision: saved.value.revision },
			});
			return true;
		},
		onSuccess: async (done) => {
			if (!done) return;
			toast({
				type: 'success',
				title: t(
					saved.value ? 'customFields.saved' : 'customFields.created',
					{ name: name.value.trim() }
				),
			});
			await queryClient.invalidateQueries({ queryKey: ['customFields'] });
			emit('done');
		},
		onError: async (e) => {
			const { code, current } = e as GqlError;
			if (code === 'CONFLICT' && current) {
				// Shows what is saved now; the next save goes against its revision.
				saved.value = {
					...saved.value!,
					...(current as Partial<CustomField>),
				};
				show();
				conflict.value = true;
			} else failure.value = e as GqlError;
			await queryClient.invalidateQueries({ queryKey: ['customFields'] });
		},
	});
	async function submit() {
		if (save.isPending.value) return;
		failure.value = undefined;
		conflict.value = false;
		checked.value = true;
		if (nameError.value || choicesError.value || categoriesMissing.value) {
			await nextTick();
			form.value
				?.querySelector<HTMLElement>('[aria-invalid="true"]')
				?.focus();
			return;
		}
		save.mutate();
	}
</script>

<template>
	<Dialog :open="true" @update:open="(open) => !open && emit('cancel')">
		<DialogContent
			:title="t(saved ? 'customFields.edit' : 'customFields.new')"
			:icon="ListPlus"
			class="ws-touch"
			scroll-behavior="inside"
		>
			<form
				:id="formId"
				ref="form"
				class="flex flex-col gap-4"
				novalidate
				data-testid="field-form"
				@submit.prevent="submit"
			>
				<Alert
					v-if="failure && failure.reason !== 'FIELD_TAKEN'"
					status="danger"
					data-testid="field-error"
					>{{ errorText(failure) }}</Alert
				>
				<Alert
					v-if="conflict"
					status="info"
					:title="t('customFields.conflictTitle')"
					data-testid="field-conflict"
					>{{ t('catalog.conflict') }}</Alert
				>
				<Field :label="t('stock.name')" :error="nameError"
					><Input
						v-model="name"
						required
						maxlength="64"
						autocomplete="off"
						data-autofocus
						data-testid="field-name"
				/></Field>
				<Field
					:label="t('customFields.type')"
					:helper-text="t('customFields.typeHint')"
					><NativeSelect
						v-model="type"
						:disabled="!!saved"
						data-testid="field-type"
						:items="
							TYPES.map((value) => ({
								value,
								label: t(`customFields.types.${value}`),
							}))
						"
				/></Field>
				<fieldset
					v-if="type === 'choice'"
					class="flex min-w-0 flex-col gap-2"
				>
					<legend class="mb-2 text-sm font-medium">
						{{ t('customFields.choices') }}
					</legend>
					<div
						v-for="(c, i) in choices"
						:key="c.key"
						class="flex items-center gap-1"
						data-choice
					>
						<Input
							v-model="c.name"
							maxlength="64"
							autocomplete="off"
							class="min-w-0 flex-1"
							:aria-label="
								t('customFields.choiceN', { n: i + 1 })
							"
							:invalid="!!choicesError"
							data-testid="field-choice"
							@keydown.enter.prevent="addChoice"
						/>
						<IconButton
							type="button"
							variant="text"
							:icon="ArrowUp"
							:disabled="!i"
							:label="
								t('customFields.up', {
									name: c.name || String(i + 1),
								})
							"
							data-testid="choice-up"
							@click="raise(i)"
						/>
						<IconButton
							type="button"
							variant="text"
							:icon="X"
							:label="
								t('customFields.removeOf', {
									name: c.name || String(i + 1),
								})
							"
							data-testid="choice-remove"
							@click="removeChoice(i)"
						/>
					</div>
					<p
						v-if="choicesError"
						role="alert"
						class="text-sm text-danger"
						data-testid="choices-error"
					>
						{{ choicesError }}
					</p>
					<Button
						type="button"
						variant="outline"
						size="sm"
						class="self-start"
						:leading-icon="Plus"
						data-testid="choice-add"
						@click="addChoice"
						>{{ t('customFields.addChoice') }}</Button
					>
					<p
						v-if="removedNames.length"
						class="text-sm text-muted wrap-anywhere"
						data-testid="choices-removed"
					>
						{{
							t('customFields.stillUsed', {
								names: removedNames.join(', '),
							})
						}}
					</p>
				</fieldset>
				<Field
					:label="t('customFields.appliesTo')"
					:error="
						categoriesMissing
							? t('customFields.categoriesMissing')
							: undefined
					"
					><NativeSelect
						v-model="scope"
						data-testid="field-scope"
						:items="
							(['all', 'some'] as const).map((value) => ({
								value,
								label: t(`customFields.${value}`),
							}))
						"
				/></Field>
				<template v-if="scope === 'some'">
					<Alert v-if="categoriesError" status="danger">{{
						errorText(categoriesError)
					}}</Alert>
					<div
						v-if="offered.length"
						role="group"
						:aria-label="t('customFields.appliesTo')"
						class="flex max-h-56 flex-col gap-1 overflow-y-auto rounded-lg border border-line p-3"
					>
						<Checkbox
							v-for="c in offered"
							:key="c"
							:checked="chosen(c)"
							:classes="{ base: 'max-sm:min-h-11' }"
							data-testid="field-category"
							@update:checked="(on: boolean) => choose(c, on)"
							><span class="wrap-anywhere">{{
								c
							}}</span></Checkbox
						>
					</div>
					<p v-else-if="known" class="text-sm text-muted">
						{{ t('customFields.noCategories') }}
					</p>
				</template>
				<Switch
					:checked="required"
					:description="t('customFields.requiredHint')"
					data-testid="field-required"
					@update:checked="(on: boolean) => (required = on)"
					>{{ t('customFields.required') }}</Switch
				>
			</form>
			<template #footer>
				<Button variant="outline" @click="emit('cancel')">{{
					t('common.cancel')
				}}</Button>
				<Button
					type="submit"
					:form="formId"
					:disabled="save.isPending.value"
					data-testid="field-submit"
					>{{
						t(saved ? 'common.save' : 'customFields.create')
					}}</Button
				>
			</template>
		</DialogContent>
	</Dialog>
</template>
