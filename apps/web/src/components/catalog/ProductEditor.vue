<script setup lang="ts">
	import { onMounted, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useMutation, useQueryClient } from '@tanstack/vue-query';
	import { ImageUp, ScanBarcode, Trash2 } from '@lucide/vue';
	import {
		Alert,
		Button,
		Chip,
		confirm,
		Field,
		Input,
		NumberInput,
	} from '@wirecore/wirelayer-vue';
	import BarcodeScanner from '../scan/BarcodeScanner.vue';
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
	const { t, locale } = useI18n();
	const queryClient = useQueryClient();

	const name = ref(props.product.name);
	const category = ref(props.product.category ?? '');
	const baseUnit = ref(props.product.baseUnit);
	const manufacturer = ref(props.product.manufacturer ?? '');
	const shelfLifeDays = ref(props.product.shelfLifeDays ?? null);
	const codes = ref([...props.product.codes]);
	const imageUrl = ref(props.product.imageUrl ?? null);
	// The revision this form saves against; a CONFLICT or a code/image change
	// replaces it.
	const revision = ref(props.product.revision);
	// The name as saved: the delete question names what is really deleted.
	const savedName = ref(props.product.name);
	const newCode = ref('');
	const error = ref('');
	const codeError = ref('');
	const conflict = ref('');
	const scanning = ref(false);
	const root = ref<HTMLElement>();
	const file = ref<HTMLInputElement>();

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
		conflict.value = '';
	}

	async function onError(e: unknown) {
		const current = (e as { code?: string; current?: Partial<ProductRow> })
			.current;
		if ((e as { code?: string }).code !== 'CONFLICT' || !current) {
			error.value = errorText(e);
			conflict.value = '';
			return;
		}
		// Show what is saved now; the next save goes against its revision.
		error.value = '';
		savedName.value = current.name ?? savedName.value;
		name.value = current.name ?? name.value;
		category.value = current.category ?? '';
		baseUnit.value = current.baseUnit ?? baseUnit.value;
		manufacturer.value = current.manufacturer ?? '';
		shelfLifeDays.value = current.shelfLifeDays ?? null;
		take(current);
		conflict.value = t('catalog.conflict');
		await queryClient.invalidateQueries({ queryKey: ['catalog'] });
	}

	async function finish() {
		conflict.value = '';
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
					shelfLifeDays: shelfLifeDays.value,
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
		onError,
	});
	async function confirmDelete() {
		const ok = await confirm({
			title: t('catalog.deleteTitle', { name: savedName.value }),
			description: t('catalog.deleteText'),
			status: 'danger',
			confirmLabel: t('catalog.delete'),
			cancelLabel: t('common.cancel'),
		});
		if (ok) remove.mutate();
	}
	const addCode = useMutation({
		mutationFn: (code: string) =>
			gql(addProductCodeMutation, {
				spaceId: props.spaceId,
				id: props.product.id,
				code,
			}),
		onMutate: () => (codeError.value = ''),
		onSuccess: async (d) => {
			take(d.addProductCode);
			newCode.value = '';
			await queryClient.invalidateQueries({ queryKey: ['catalog'] });
		},
		// A taken or invalid code shows at the code field, the scanned one in it.
		onError: (e, code) => {
			if ((e as { code?: string }).code === 'CONFLICT') return onError(e);
			codeError.value = errorText(e);
			conflict.value = '';
			newCode.value = code;
		},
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

	function scanned(code: string) {
		scanning.value = false;
		addCode.mutate(code);
	}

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
		class="flex flex-col gap-6"
		:aria-label="t('catalog.edit', { name: savedName })"
		@submit.prevent="save.mutate()"
	>
		<h2 class="text-base font-semibold">{{ savedName }}</h2>
		<Alert v-if="error" status="danger">{{ error }}</Alert>
		<Alert
			v-if="conflict"
			status="info"
			:title="t('catalog.conflictTitle')"
			>{{ conflict }}</Alert
		>
		<div class="flex items-center gap-4">
			<img
				v-if="imageUrl"
				:src="imageUrl"
				alt=""
				class="size-30 rounded-xl border border-line object-cover"
				data-testid="product-image"
			/>
			<div
				v-else
				class="grid size-30 place-items-center rounded-xl border border-line bg-bg-2 text-sm text-muted"
			>
				{{ t('catalog.imagePlaceholder') }}
			</div>
			<div v-if="canEdit" class="flex flex-col items-start gap-2">
				<input
					ref="file"
					type="file"
					accept="image/jpeg,image/png,image/webp"
					class="hidden"
					data-testid="image-file"
					@change="picked"
				/>
				<Button
					type="button"
					variant="outline"
					:leading-icon="ImageUp"
					:loading="upload.isPending.value"
					data-testid="image-upload"
					@click="file?.click()"
					>{{ t('catalog.imageUpload') }}</Button
				>
				<span v-if="upload.isPending.value" role="status">{{
					t('catalog.uploading')
				}}</span>
				<span v-else class="text-sm text-muted">{{
					t('catalog.imageHint')
				}}</span>
			</div>
		</div>
		<div class="ws-half">
			<Field :label="t('stock.name')"
				><Input v-model="name" required :disabled="!canEdit"
			/></Field>
			<Field :label="t('catalog.category')"
				><Input v-model="category" :disabled="!canEdit"
			/></Field>
			<Field :label="t('catalog.baseUnit')"
				><Input v-model="baseUnit" required :disabled="!canEdit"
			/></Field>
			<Field :label="t('catalog.manufacturer')" optional
				><Input v-model="manufacturer" :disabled="!canEdit"
			/></Field>
			<Field
				:label="t('catalog.shelfLifeDays')"
				:helper-text="t('catalog.shelfLifeHint')"
				><NumberInput
					v-model="shelfLifeDays"
					:min="0"
					:allow-negative="false"
					:allow-decimal="false"
					:suffix="t('catalog.days')"
					:locale="locale"
					:disabled="!canEdit"
					class="ws-num"
			/></Field>
		</div>

		<div class="flex flex-col gap-3">
			<h3 class="text-sm font-semibold">{{ t('catalog.codes') }}</h3>
			<div v-if="codes.length" class="flex flex-wrap gap-2">
				<Chip
					v-for="c in codes"
					:key="c"
					:label="c"
					:removable="canEdit"
					:remove-label="t('catalog.removeCode', { code: c })"
					:classes="{ label: 'font-mono' }"
					@remove="removeCode.mutate(c)"
				/>
			</div>
			<div v-if="canEdit" class="flex flex-wrap items-end gap-2">
				<Field
					:label="t('catalog.newCode')"
					:error="codeError || undefined"
					class="min-w-40 flex-1"
					data-testid="new-code-field"
					><Input
						v-model="newCode"
						mono
						data-testid="new-code"
						@keydown.enter.prevent="
							newCode && addCode.mutate(newCode)
						"
				/></Field>
				<Button
					type="button"
					variant="outline"
					:disabled="!newCode || addCode.isPending.value"
					data-testid="add-code"
					@click="addCode.mutate(newCode)"
					>{{ t('catalog.addCode') }}</Button
				>
				<Button
					type="button"
					variant="outline"
					:leading-icon="ScanBarcode"
					:aria-pressed="scanning"
					data-testid="scan-code"
					@click="scanning = !scanning"
					>{{ t('catalog.scan') }}</Button
				>
			</div>
			<BarcodeScanner v-if="canEdit && scanning" @detected="scanned" />
		</div>

		<div v-if="!canEdit">
			<Button
				variant="outline"
				type="button"
				data-testid="close"
				@click="emit('done')"
				>{{ t('common.close') }}</Button
			>
		</div>
		<div v-else class="flex flex-wrap items-center gap-2">
			<Button
				type="submit"
				:disabled="save.isPending.value"
				data-testid="save"
				>{{ t('common.save') }}</Button
			>
			<Button variant="outline" type="button" @click="emit('done')">{{
				t('common.cancel')
			}}</Button>
			<Button
				variant="text"
				color="danger"
				type="button"
				class="ms-auto"
				:leading-icon="Trash2"
				:disabled="remove.isPending.value"
				data-testid="delete"
				@click="confirmDelete"
				>{{ t('catalog.delete') }}</Button
			>
		</div>
	</form>
</template>
