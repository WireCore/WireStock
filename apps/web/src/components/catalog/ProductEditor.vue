<script setup lang="ts">
	import { onMounted, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useMutation, useQueryClient } from '@tanstack/vue-query';
	import { Alert, Button, Field, Input } from '@wirecore/wirelayer-vue';
	import {
		addProductCodeMutation,
		deleteProductMutation,
		imageProblem,
		removeProductCodeMutation,
		setProductImageMutation,
		updateProductMutation,
		uploadImage,
		type ProductRow,
	} from '../../lib/catalog';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';

	const props = defineProps<{
		spaceId: string;
		product: ProductRow;
		/// Managers edit; everyone else only reads.
		canEdit: boolean;
	}>();
	const emit = defineEmits<{ done: [] }>();
	const { t } = useI18n();
	const queryClient = useQueryClient();

	const name = ref(props.product.name);
	const category = ref(props.product.category ?? '');
	const baseUnit = ref(props.product.baseUnit);
	const manufacturer = ref(props.product.manufacturer ?? '');
	const shelfLifeDays = ref(
		props.product.shelfLifeDays == null
			? ''
			: String(props.product.shelfLifeDays)
	);
	const codes = ref([...props.product.codes]);
	const imageUrl = ref(props.product.imageUrl ?? null);
	// The revision this form saves against; a CONFLICT or a code/image change
	// replaces it.
	const revision = ref(props.product.revision);
	const newCode = ref('');
	const error = ref('');
	const conflict = ref('');
	const confirming = ref(false);
	const root = ref<HTMLElement>();

	// Opened below the list on narrow screens: bring it into view.
	onMounted(() => {
		root.value?.scrollIntoView({ block: 'nearest' });
		root.value
			?.querySelector<HTMLElement>(
				'input:not(:disabled):not([type=file])'
			)
			?.focus();
	});

	function take(p: Partial<ProductRow>) {
		codes.value = p.codes ?? codes.value;
		imageUrl.value = p.imageUrl ?? imageUrl.value;
		revision.value = p.revision ?? revision.value;
	}

	async function onError(e: unknown) {
		error.value = errorText(e);
		const current = (e as { code?: string; current?: Partial<ProductRow> })
			.current;
		if ((e as { code?: string }).code !== 'CONFLICT' || !current) return;
		// Show what is saved now; the next save goes against its revision.
		name.value = current.name ?? name.value;
		category.value = current.category ?? '';
		baseUnit.value = current.baseUnit ?? baseUnit.value;
		manufacturer.value = current.manufacturer ?? '';
		shelfLifeDays.value =
			current.shelfLifeDays == null ? '' : String(current.shelfLifeDays);
		take(current);
		conflict.value = t('catalog.conflict', { name: name.value });
		await queryClient.invalidateQueries({ queryKey: ['catalog'] });
	}

	async function finish() {
		await queryClient.invalidateQueries({ queryKey: ['catalog'] });
		emit('done');
	}

	const save = useMutation({
		mutationFn: () =>
			gql(updateProductMutation, {
				spaceId: props.spaceId,
				id: props.product.id,
				input: {
					name: name.value,
					category: category.value || null,
					baseUnit: baseUnit.value,
					manufacturer: manufacturer.value || null,
					shelfLifeDays: shelfLifeDays.value
						? Number(shelfLifeDays.value)
						: null,
					revision: revision.value,
				},
			}),
		onSuccess: finish,
		onError,
	});
	const remove = useMutation({
		mutationFn: () =>
			gql(deleteProductMutation, {
				spaceId: props.spaceId,
				id: props.product.id,
				revision: revision.value,
			}),
		onSuccess: finish,
		onError: (e: unknown) => {
			confirming.value = false;
			return onError(e);
		},
	});
	const addCode = useMutation({
		mutationFn: () =>
			gql(addProductCodeMutation, {
				spaceId: props.spaceId,
				id: props.product.id,
				code: newCode.value,
			}),
		onSuccess: async (d) => {
			take(d.addProductCode);
			newCode.value = '';
			await queryClient.invalidateQueries({ queryKey: ['catalog'] });
		},
		onError,
	});
	const removeCode = useMutation({
		mutationFn: (code: string) =>
			gql(removeProductCodeMutation, {
				spaceId: props.spaceId,
				id: props.product.id,
				code,
			}),
		onSuccess: async (d) => {
			take(d.removeProductCode);
			await queryClient.invalidateQueries({ queryKey: ['catalog'] });
		},
		onError,
	});
	const upload = useMutation({
		mutationFn: async (file: File) => {
			const problem = imageProblem(file);
			if (problem)
				throw Object.assign(new Error(problem), {
					code: 'VALIDATION',
					reason: problem,
				});
			const fileId = await uploadImage(props.spaceId, file);
			return gql(setProductImageMutation, {
				spaceId: props.spaceId,
				id: props.product.id,
				fileId,
			});
		},
		onSuccess: async (d) => {
			take(d.setProductImage);
			await queryClient.invalidateQueries({ queryKey: ['catalog'] });
		},
		onError,
	});

	function picked(event: Event) {
		const file = (event.target as HTMLInputElement).files?.[0];
		if (file) {
			error.value = '';
			upload.mutate(file);
		}
	}
</script>

<template>
	<form
		ref="root"
		class="flex flex-col gap-2 rounded border p-3"
		@submit.prevent="save.mutate()"
	>
		<Alert v-if="error" status="danger">{{ error }}</Alert>
		<Alert v-if="conflict" status="info">{{ conflict }}</Alert>
		<div class="flex items-center gap-3">
			<img
				v-if="imageUrl"
				:src="imageUrl"
				alt=""
				class="size-20 rounded object-cover"
				data-testid="product-image"
			/>
			<label v-if="canEdit" class="flex flex-col gap-1">
				<span>{{ t('catalog.image') }}</span>
				<input
					type="file"
					accept="image/jpeg,image/png,image/webp"
					data-testid="image-file"
					:disabled="upload.isPending.value"
					@change="picked"
				/>
				<span v-if="upload.isPending.value" role="status">{{
					t('catalog.uploading')
				}}</span>
			</label>
		</div>
		<Field :label="t('stock.name')"
			><Input v-model="name" required :disabled="!canEdit"
		/></Field>
		<Field :label="t('catalog.category')"
			><Input v-model="category" :disabled="!canEdit"
		/></Field>
		<Field :label="t('catalog.baseUnit')"
			><Input v-model="baseUnit" required :disabled="!canEdit"
		/></Field>
		<Field :label="t('catalog.manufacturer')"
			><Input v-model="manufacturer" :disabled="!canEdit"
		/></Field>
		<Field :label="t('catalog.shelfLifeDays')"
			><Input
				v-model="shelfLifeDays"
				inputmode="numeric"
				:disabled="!canEdit"
		/></Field>

		<h3 class="font-semibold">{{ t('catalog.codes') }}</h3>
		<ul class="flex flex-wrap gap-2">
			<li
				v-for="c in codes"
				:key="c"
				class="flex items-center gap-1 rounded border px-2"
			>
				{{ c }}
				<Button
					v-if="canEdit"
					type="button"
					size="sm"
					variant="secondary"
					:aria-label="t('catalog.removeCode', { code: c })"
					@click="removeCode.mutate(c)"
					>×</Button
				>
			</li>
		</ul>
		<div v-if="canEdit" class="flex items-end gap-2">
			<Field :label="t('catalog.newCode')"
				><Input v-model="newCode" data-testid="new-code"
			/></Field>
			<Button
				type="button"
				:disabled="!newCode || addCode.isPending.value"
				data-testid="add-code"
				@click="addCode.mutate()"
				>{{ t('catalog.addCode') }}</Button
			>
		</div>

		<div v-if="canEdit" class="flex gap-2">
			<Button type="submit" :disabled="save.isPending.value">{{
				t('common.save')
			}}</Button>
			<Button variant="secondary" type="button" @click="emit('done')">{{
				t('common.cancel')
			}}</Button>
			<Button
				v-if="!confirming"
				variant="danger"
				type="button"
				data-testid="delete"
				@click="confirming = true"
				>{{ t('catalog.delete') }}</Button
			>
			<template v-else>
				<Button
					variant="danger"
					type="button"
					data-testid="delete-confirm"
					:disabled="remove.isPending.value"
					@click="remove.mutate()"
					>{{ t('catalog.deleteConfirm', { name }) }}</Button
				>
				<Button
					variant="secondary"
					type="button"
					@click="confirming = false"
					>{{ t('common.cancel') }}</Button
				>
			</template>
		</div>
	</form>
</template>
