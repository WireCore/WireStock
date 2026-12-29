<script setup lang="ts">
	import { computed, ref, useId } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useMutation, useQueryClient } from '@tanstack/vue-query';
	import { Tag } from '@lucide/vue';
	import {
		Alert,
		Button,
		Dialog,
		DialogContent,
		Field,
		Input,
		toast,
	} from '@wirecore/wirelayer-vue';
	import { updateProductsMutation } from '../../lib/catalog';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';

	const props = defineProps<{ spaceId: string; productIds: string[] }>();
	const emit = defineEmits<{ done: []; cancel: [] }>();
	const { t } = useI18n();
	const queryClient = useQueryClient();
	const formId = useId();

	const category = ref('');
	const tags = ref('');
	const manufacturer = ref('');
	const addTags = computed(() =>
		tags.value
			.split(',')
			.map((tag) => tag.trim())
			.filter(Boolean)
	);
	const empty = computed(
		() =>
			!category.value.trim() &&
			!manufacturer.value.trim() &&
			!addTags.value.length
	);

	const save = useMutation({
		mutationFn: () =>
			gql(updateProductsMutation, {
				spaceId: props.spaceId,
				ids: props.productIds,
				input: {
					category: category.value,
					addTags: addTags.value,
					manufacturer: manufacturer.value,
				},
			}),
		onSuccess: async () => {
			toast({
				type: 'success',
				title: t('bulk.saved', props.productIds.length),
			});
			for (const key of ['catalog', 'products', 'stock'])
				await queryClient.invalidateQueries({ queryKey: [key] });
			emit('done');
		},
	});
</script>

<template>
	<Dialog :open="true" @update:open="(open) => !open && emit('cancel')">
		<DialogContent
			:title="t('bulk.editTitle', productIds.length)"
			:description="t('bulk.editText')"
			:icon="Tag"
			size="lg"
			class="ws-touch"
		>
			<form
				:id="formId"
				class="flex flex-col gap-4"
				@submit.prevent="!empty && save.mutate()"
			>
				<Alert v-if="save.error.value" status="danger">{{
					errorText(save.error.value)
				}}</Alert>
				<Field :label="t('catalog.category')"
					><Input
						v-model="category"
						maxlength="255"
						:placeholder="t('bulk.unchanged')"
						data-testid="bulk-category"
						data-autofocus
				/></Field>
				<Field :label="t('bulk.tags')" :helper-text="t('bulk.tagsHint')"
					><Input
						v-model="tags"
						:placeholder="t('bulk.tagsPlaceholder')"
						data-testid="bulk-tags"
				/></Field>
				<Field :label="t('catalog.manufacturer')"
					><Input
						v-model="manufacturer"
						maxlength="255"
						:placeholder="t('bulk.unchanged')"
						data-testid="bulk-manufacturer"
				/></Field>
			</form>
			<template #footer>
				<Button variant="outline" @click="emit('cancel')">{{
					t('common.cancel')
				}}</Button>
				<Button
					type="submit"
					:form="formId"
					:disabled="empty || save.isPending.value"
					data-testid="bulk-save"
					>{{ t('bulk.save', productIds.length) }}</Button
				>
			</template>
		</DialogContent>
	</Dialog>
</template>
