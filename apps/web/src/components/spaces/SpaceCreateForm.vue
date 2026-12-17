<script setup lang="ts">
	import { ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useMutation, useQueryClient } from '@tanstack/vue-query';
	import {
		Alert,
		Button,
		Field,
		Input,
		NativeSelect,
	} from '@wirecore/wirelayer-vue';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import { createSpaceMutation } from '../../lib/spaces';

	const props = defineProps<{ organizationId?: string }>();
	const emit = defineEmits<{ done: [] }>();
	const { t } = useI18n();
	const queryClient = useQueryClient();

	const name = ref('');
	const mode = ref<'household' | 'business'>('household');
	const error = ref('');

	const create = useMutation({
		mutationFn: () =>
			gql(createSpaceMutation, {
				input: {
					name: name.value,
					mode: mode.value,
					organizationId: props.organizationId,
				},
			}),
		onSuccess: async () => {
			await queryClient.invalidateQueries({ queryKey: ['spaces'] });
			emit('done');
		},
		onError: (e) => (error.value = errorText(e)),
	});
</script>

<template>
	<form
		data-testid="space-form"
		class="flex max-w-md flex-col gap-4"
		@submit.prevent="create.mutate()"
	>
		<Alert v-if="error" status="danger">{{ error }}</Alert>
		<Field :label="t('spaces.name')">
			<Input v-model="name" required />
		</Field>
		<Field :label="t('spaces.mode')">
			<NativeSelect
				v-model="mode"
				:items="[
					{ value: 'household', label: t('spaces.household') },
					{ value: 'business', label: t('spaces.business') },
				]"
			/>
		</Field>
		<div class="flex gap-2">
			<Button type="submit" :disabled="create.isPending.value">{{
				t('spaces.create')
			}}</Button>
			<Button variant="secondary" type="button" @click="emit('done')">{{
				t('common.cancel')
			}}</Button>
		</div>
	</form>
</template>
