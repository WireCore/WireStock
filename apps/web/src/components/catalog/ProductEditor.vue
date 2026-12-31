<script setup lang="ts">
	import { computed, onMounted, ref } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useMutation, useQueryClient } from '@tanstack/vue-query';
	import {
		ImageUp,
		Layers,
		Link,
		QrCode,
		ScanBarcode,
		Trash2,
	} from '@lucide/vue';
	import {
		Alert,
		Button,
		Chip,
		choose,
		confirm,
		Field,
		Input,
		NativeSelect,
		NumberInput,
		toast,
	} from '@wirecore/wirelayer-vue';
	import BarcodeScanner from '../scan/BarcodeScanner.vue';
	import LinkDialog from './LinkDialog.vue';
	import MergeDialog from './MergeDialog.vue';
	import ProductFields from './ProductFields.vue';
	import ProductPrices from './ProductPrices.vue';
	import ProductPurchase from './ProductPurchase.vue';
	import ProductSetting from './ProductSetting.vue';
	import ProductUnits from './ProductUnits.vue';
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
	import type { CustomValue } from '../../lib/customFields';
	import { errorText } from '../../lib/errorText';
	import { gql, type GqlError } from '../../lib/graphql';
	import { useLeaveGuard } from '../../lib/leaveGuard';
	import type { Tracking } from '../../lib/lots';
	import type { LocationRow } from '../../lib/stock';

	const props = defineProps<{
		spaceId: string;
		product: ProductRow;
		/// Managers edit; everyone else only reads.
		canEdit: boolean;
		/// The space the catalog was opened from: its modules and values.
		spaceName?: string;
		modules?: string[];
		locations?: LocationRow[];
		/// The ways of tracking to choose from.
		trackings?: Tracking[];
		/// The person sees and sets prices.
		prices?: boolean;
		/// The person sees what it cost in this space (module `valuation`).
		valuation?: boolean;
	}>();
	const emit = defineEmits<{ done: []; label: [] }>();
	const { t, locale } = useI18n();
	const queryClient = useQueryClient();

	const name = ref(props.product.name);
	const category = ref(props.product.category ?? '');
	const baseUnit = ref(props.product.baseUnit);
	const manufacturer = ref(props.product.manufacturer ?? '');
	const shelfLifeDays = ref(props.product.shelfLifeDays ?? null);
	const openedLifeDays = ref(props.product.openedLifeDays ?? null);
	const tracking = ref<Tracking>(props.product.tracking ?? 'none');
	const expiryOn = computed(() => !!props.modules?.includes('expiry'));
	const codes = ref([...props.product.codes]);
	const units = ref([...(props.product.units ?? [])]);
	/// What a new code stands for: a unit, or empty for the base unit.
	const codeUnitId = ref('');
	const unitsOn = computed(() => !!props.modules?.includes('units'));
	type Section = { dirty: () => boolean; reset: () => void };
	const setting = ref<Section & { save: () => Promise<void> }>();
	const unitForm = ref<Section & { submit: () => Promise<boolean> }>();
	const purchase = ref<{ dirty: () => boolean }>();
	const custom = ref<{
		dirty: () => boolean;
		input: () => { fieldId: string; value: string | null }[];
		reset: (saved: CustomValue[]) => void;
		complete: () => boolean;
		refuse: (e: GqlError) => Promise<boolean>;
	}>();
	const imageUrl = ref(props.product.imageUrl ?? null);
	// The revision this form saves against; a CONFLICT or a code/image change
	// replaces it.
	const revision = ref(props.product.revision);
	/// The product as saved, to tell what was typed since.
	const saved = ref<ProductRow>(props.product);
	/// Also the present one, where its module is off by now.
	const trackings = computed(() =>
		(['none', 'batch', 'serial'] as const).filter(
			(way) =>
				way === 'none' ||
				way === saved.value.tracking ||
				props.trackings?.includes(way)
		)
	);
	// The delete question names what is really deleted.
	const savedName = computed(() => saved.value.name);
	const newCode = ref('');
	const error = ref('');
	const codeError = ref('');
	const conflict = ref('');
	const scanning = ref(false);
	const root = ref<HTMLFormElement>();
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
		saved.value = { ...saved.value, ...p };
		codes.value = p.codes ?? codes.value;
		units.value = p.units ?? units.value;
		if (!units.value.some((u) => u.id === codeUnitId.value))
			codeUnitId.value = '';
		imageUrl.value = p.imageUrl ?? imageUrl.value;
		revision.value = p.revision ?? revision.value;
		conflict.value = '';
	}

	/// Puts the saved values into the fields.
	function show() {
		const p = saved.value;
		name.value = p.name;
		category.value = p.category ?? '';
		baseUnit.value = p.baseUnit;
		manufacturer.value = p.manufacturer ?? '';
		shelfLifeDays.value = p.shelfLifeDays ?? null;
		openedLifeDays.value = p.openedLifeDays ?? null;
		tracking.value = p.tracking ?? 'none';
		custom.value?.reset(p.customFields ?? []);
	}
	const dirty = () => {
		const p = saved.value;
		return (
			name.value !== p.name ||
			category.value !== (p.category ?? '') ||
			baseUnit.value !== p.baseUnit ||
			manufacturer.value !== (p.manufacturer ?? '') ||
			shelfLifeDays.value !== (p.shelfLifeDays ?? null) ||
			openedLifeDays.value !== (p.openedLifeDays ?? null) ||
			tracking.value !== (p.tracking ?? 'none') ||
			!!newCode.value ||
			!!custom.value?.dirty() ||
			!!unitForm.value?.dirty() ||
			!!setting.value?.dirty()
		);
	};

	// The browser's back button leaves without the buttons of the form.
	const leave = useLeaveGuard(
		() => props.canEdit && (dirty() || !!purchase.value?.dirty()),
		() => ({
			title: t('catalog.unsavedTitle'),
			description: t('catalog.leaveText'),
			status: 'warn',
			confirmLabel: t('catalog.discard'),
			cancelLabel: t('suppliers.stay'),
		})
	);
	defineExpose({ leave });

	async function onError(e: unknown) {
		const current = (e as { code?: string; current?: Partial<ProductRow> })
			.current;
		// A conflict of the space's values, which that section already shows.
		if (current && 'productId' in current) {
			error.value = '';
			conflict.value = t('catalog.conflict');
			return;
		}
		if ((e as { code?: string }).code !== 'CONFLICT' || !current) {
			conflict.value = '';
			if (await custom.value?.refuse(e as GqlError)) error.value = '';
			else
				error.value =
					(e as GqlError).reason === 'FIELD_GONE'
						? t('customFields.gone')
						: errorText(e);
			return;
		}
		// Show what is saved now; the next save goes against its revision.
		error.value = '';
		take(current);
		show();
		conflict.value = t('catalog.conflict');
		await queryClient.invalidateQueries({ queryKey: ['catalog'] });
	}

	async function finish() {
		conflict.value = '';
		await queryClient.invalidateQueries({ queryKey: ['catalog'] });
		emit('done');
	}

	/// Called with whether the form is done after it.
	const save = useMutation<void, Error, boolean>({
		mutationFn: async () => {
			const customFields = custom.value?.input() ?? [];
			const { updateProduct } = await gql(updateProductMutation, {
				spaceId: props.spaceId,
				id: props.product.id,
				input: {
					name: name.value,
					category: category.value || null,
					baseUnit: baseUnit.value,
					manufacturer: manufacturer.value || null,
					shelfLifeDays: shelfLifeDays.value,
					...(expiryOn.value && {
						openedLifeDays: openedLifeDays.value,
					}),
					...(tracking.value !== (saved.value.tracking ?? 'none') && {
						tracking: tracking.value,
					}),
					...(customFields.length && { customFields }),
					revision: revision.value,
				},
			});
			// If the space's values fail, the form stays open and the next
			// save goes against the product as it is now.
			take(updateProduct);
			show();
			await setting.value?.save();
		},
		onSuccess: (_, close) => {
			if (close) emit('done');
		},
		onError,
		// Also when only the product was saved.
		onSettled: () =>
			queryClient.invalidateQueries({ queryKey: ['catalog'] }),
	});
	function submit() {
		if (custom.value?.complete() ?? true) save.mutate(true);
	}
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
				...(codeUnitId.value && { unitId: codeUnitId.value }),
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

	async function unitsChanged(p: Partial<ProductRow>) {
		take(p);
		await queryClient.invalidateQueries({ queryKey: ['catalog'] });
	}

	const linking = ref(false);
	/// Open with or without the other product chosen.
	const merging = ref<{ otherId?: string }>();
	/// Merging closes the form and linking changes it. Whether nothing typed is
	/// left: saved or discarded, as the person chose.
	async function settled() {
		if (!dirty()) return true;
		const choice = await choose({
			title: t('catalog.unsavedTitle'),
			description: t('catalog.unsavedText'),
			confirmLabel: t('common.save'),
			cancelLabel: t('catalog.discard'),
		});
		if (choice === 'dismiss') return false;
		if (choice === 'cancel') {
			show();
			newCode.value = '';
			unitForm.value?.reset();
			setting.value?.reset();
			return true;
		}
		if (!root.value?.reportValidity()) return false;
		if (custom.value && !custom.value.complete()) return false;
		try {
			await save.mutateAsync(false);
			if (newCode.value) await addCode.mutateAsync(newCode.value);
		} catch {
			// The form shows why.
			return false;
		}
		return !unitForm.value?.dirty() || unitForm.value.submit();
	}
	async function startLink() {
		if (await settled()) linking.value = true;
	}
	async function startMerge() {
		if (await settled()) merging.value = {};
	}
	async function printLabel() {
		if (await settled()) emit('label');
	}
	function linked(p: ProductRow) {
		linking.value = false;
		take(p);
		show();
		toast({ type: 'success', title: t('link.done') });
	}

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
		class="ws-touch flex min-w-0 flex-col gap-6"
		:aria-label="t('catalog.edit', { name: savedName })"
		@submit.prevent="submit"
	>
		<div class="flex flex-wrap items-center justify-between gap-3">
			<h2 class="text-base font-semibold wrap-anywhere">
				{{ savedName }}
			</h2>
			<div class="flex flex-wrap gap-2">
				<Button
					v-if="canEdit"
					type="button"
					variant="outline"
					size="sm"
					:leading-icon="Link"
					data-testid="link"
					@click="startLink"
					>{{ t('link.action') }}</Button
				>
				<Button
					v-if="canEdit"
					type="button"
					variant="outline"
					size="sm"
					:leading-icon="Layers"
					data-testid="merge"
					@click="startMerge"
					>{{ t('merge.action') }}</Button
				>
				<Button
					type="button"
					variant="outline"
					size="sm"
					:leading-icon="QrCode"
					data-testid="label-product"
					@click="printLabel"
					>{{ t('labels.one') }}</Button
				>
			</div>
		</div>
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
				class="max-sm:col-span-2"
				><NumberInput
					v-model="shelfLifeDays"
					:min="0"
					:allow-negative="false"
					:allow-decimal="false"
					:suffix="t('catalog.days')"
					:locale="locale"
					:disabled="!canEdit"
					class="ws-num"
					:classes="{ button: 'max-sm:w-11' }"
			/></Field>
			<Field
				v-if="expiryOn"
				:label="t('stock.openedLifeDays')"
				:helper-text="t('catalog.openedLifeHint')"
				class="max-sm:col-span-2"
				><NumberInput
					v-model="openedLifeDays"
					:min="0"
					:max="36500"
					:allow-negative="false"
					:allow-decimal="false"
					:suffix="t('catalog.days')"
					:locale="locale"
					:disabled="!canEdit"
					class="ws-num"
					:classes="{ button: 'max-sm:w-11' }"
					data-testid="opened-life-days"
			/></Field>
			<Field
				v-if="trackings.length > 1"
				:label="t('catalog.tracking')"
				:helper-text="
					tracking === 'none' || tracking === saved.tracking
						? t('catalog.trackingHint')
						: t(`catalog.trackingStock.${tracking}`)
				"
				class="max-sm:col-span-2"
				><NativeSelect
					v-model="tracking"
					:disabled="!canEdit"
					data-testid="tracking"
					:items="
						trackings.map((way) => ({
							value: way,
							label: t(`catalog.trackings.${way}`),
						}))
					"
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
					:classes="{
						base: canEdit && 'max-sm:h-11',
						label: 'font-mono',
						remove: 'max-sm:size-11',
					}"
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
				<Field
					v-if="unitsOn && units.length"
					:label="t('catalog.codeFor')"
					class="w-36"
					><NativeSelect
						v-model="codeUnitId"
						data-testid="code-unit"
						:items="[
							{ value: '', label: baseUnit },
							...units.map((u) => ({
								value: u.id,
								label: u.name,
							})),
						]"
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

		<ProductFields
			ref="custom"
			:space-id="spaceId"
			:category="category"
			:saved="saved.customFields ?? []"
			:can-edit="canEdit"
		/>
		<ProductUnits
			v-if="unitsOn"
			ref="unitForm"
			:space-id="spaceId"
			:product-id="product.id"
			:base-unit="baseUnit"
			:units="units"
			:codes="codes"
			:can-edit="canEdit"
			@changed="unitsChanged"
		/>
		<ProductSetting
			v-if="modules?.includes('minStock')"
			ref="setting"
			:space-id="spaceId"
			:space-name="spaceName ?? ''"
			:product-id="product.id"
			:base-unit="baseUnit"
			:units="units"
			:choose-unit="unitsOn"
			:locations="locations ?? []"
			:can-edit="canEdit"
		/>
		<ProductPurchase
			v-if="modules?.includes('orders')"
			ref="purchase"
			:space-id="spaceId"
			:product="{
				id: product.id,
				name: savedName,
				baseUnit: saved.baseUnit,
			}"
			:can-edit="canEdit"
			:prices="prices"
		/>

		<ProductPrices
			v-if="valuation"
			:space-id="spaceId"
			:product="{
				id: product.id,
				name: savedName,
				baseUnit: saved.baseUnit,
			}"
			:can-edit="canEdit"
		/>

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
	<LinkDialog
		v-if="linking"
		:space-id="spaceId"
		:product="{ id: product.id, name: savedName }"
		:free-name="!codes.length && !saved.wcpdProductId"
		@linked="linked"
		@merge="
			(otherId) => {
				linking = false;
				merging = { otherId };
			}
		"
		@cancel="linking = false"
	/>
	<MergeDialog
		v-if="merging"
		:space-id="spaceId"
		:product="{ id: product.id, name: savedName }"
		:other-id="merging.otherId"
		@done="emit('done')"
		@cancel="merging = undefined"
	/>
</template>
