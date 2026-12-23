<script setup lang="ts">
	import { ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useMutation, useQueryClient } from '@tanstack/vue-query';
	import { House, Plus, Warehouse } from '@lucide/vue';
	import {
		Alert,
		Button,
		Dialog,
		DialogContent,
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

	const open = ref(false);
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
			open.value = false;
			await queryClient.invalidateQueries({ queryKey: ['spaces'] });
		},
		onError: (e) => {
			limited.value = (e as { code?: string }).code === 'WC-LIM';
			error.value = errorText(e);
		},
	});
</script>

<template>
	<Button :leading-icon="Plus" data-testid="new-space" @click="open = true">{{
		t('spaces.new')
	}}</Button>
	<Dialog
		:open="open"
		@update:open="
			(value) => {
				open = value;
				if (!value) reset();
			}
		"
	>
		<DialogContent :title="t('spaces.new')" :icon="House" size="lg">
			<form
				id="space-form"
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
						data-autofocus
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
			</form>
			<template #footer>
				<Button
					variant="outline"
					@click="
						open = false;
						reset();
					"
					>{{ t('common.cancel') }}</Button
				>
				<Button
					type="submit"
					form="space-form"
					:disabled="create.isPending.value"
					>{{ t('spaces.create') }}</Button
				>
			</template>
		</DialogContent>
	</Dialog>
</template>
