<script setup lang="ts">
	import { ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useMutation, useQueryClient } from '@tanstack/vue-query';
	import { House, Warehouse } from '@lucide/vue';
	import {
		Alert,
		Button,
		Card,
		Field,
		Input,
		RadioCard,
		RadioGroup,
	} from '@wirecore/wirelayer-vue';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import { createSpaceMutation } from '../../lib/spaces';

	const props = defineProps<{ organizationId?: string }>();
	const { t } = useI18n();
	const queryClient = useQueryClient();

	const name = ref('');
	const mode = ref<'household' | 'business'>('household');
	const error = ref('');
	// A full WireCloud plan is a warning with its own title, not a failure.
	const limited = ref(false);

	function reset() {
		name.value = '';
		mode.value = 'household';
		error.value = '';
		limited.value = false;
	}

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
			reset();
			await queryClient.invalidateQueries({ queryKey: ['spaces'] });
		},
		onError: (e) => {
			limited.value = (e as { code?: string }).code === 'WC-LIM';
			error.value = errorText(e);
		},
	});
</script>

<template>
	<Card :title="t('spaces.new')" title-tag="h2" data-testid="new-space">
		<form
			data-testid="space-form"
			class="flex flex-col gap-4"
			@submit.prevent="create.mutate()"
		>
			<Alert
				v-if="error"
				:status="limited ? 'warn' : 'danger'"
				:title="limited ? t('spaces.limitTitle') : undefined"
				data-testid="space-form-error"
				>{{ error }}</Alert
			>
			<Field :label="t('spaces.name')">
				<Input
					v-model="name"
					required
					:placeholder="t('spaces.namePlaceholder')"
				/>
			</Field>
			<RadioGroup
				v-model="mode"
				required
				:columns="1"
				:label="t('spaces.mode')"
			>
				<RadioCard
					value="household"
					:title="t('spaces.household')"
					:description="t('spaces.householdHint')"
					:icon="House"
				/>
				<RadioCard
					value="business"
					:title="t('spaces.business')"
					:description="t('spaces.businessHint')"
					:icon="Warehouse"
				/>
			</RadioGroup>
			<div class="flex flex-wrap gap-2">
				<Button type="submit" :disabled="create.isPending.value">{{
					t('spaces.create')
				}}</Button>
				<Button variant="outline" type="button" @click="reset">{{
					t('common.cancel')
				}}</Button>
			</div>
		</form>
	</Card>
</template>
