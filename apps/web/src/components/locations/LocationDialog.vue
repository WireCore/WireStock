<script setup lang="ts">
	import { computed, nextTick, ref, useId, watch } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
	import { MapPin, MapPinPlus, Trash2 } from '@lucide/vue';
	import { newMovementId } from '@wirestock/client';
	import {
		Alert,
		Button,
		Dialog,
		DialogContent,
		Field,
		FileUpload,
		Input,
		NativeSelect,
		Switch,
		confirm,
	} from '@wirecore/wirelayer-vue';
	import { imageProblem, uploadImage } from '../../lib/catalog';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import {
		createLocationMutation,
		deleteLocationMutation,
		locationLabel,
		moveLocationMutation,
		setLocationImageMutation,
		stockQuery,
		updateLocationMutation,
		type LocationRow,
	} from '../../lib/stock';

	const TYPES = [
		'room',
		'fridge',
		'freezer',
		'shelf',
		'bin',
		'vehicle',
		'warehouse',
		'container',
		'other',
	] as const;
	const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

	const props = defineProps<{
		spaceId: string;
		spaceName: string;
		locations: LocationRow[];
		/// The location to edit; null creates a new one.
		location: LocationRow | null;
		/// The parent of a new location.
		parentId: string | null;
	}>();
	const emit = defineEmits<{ done: [] }>();
	const { t } = useI18n();
	const queryClient = useQueryClient();
	const formId = useId();
	const photoId = useId();
	const photoGroup = ref<HTMLElement>();

	const editing = props.location;
	const name = ref(editing?.name ?? '');
	const type = ref(editing?.type ?? 'room');
	const movable = ref(editing?.movable ?? false);
	const savedParent = ref(
		editing ? (editing.parent?.id ?? '') : (props.parentId ?? '')
	);
	const parent = ref(savedParent.value);
	const imageUrl = ref(editing?.imageUrl ?? null);
	// The revision this form saves against; a CONFLICT replaces it.
	const revision = ref(editing?.revision ?? 0);
	const error = ref('');
	const conflict = ref('');
	// The save went through but the move after it failed.
	const savedNotMoved = ref(false);
	const hasStock = ref(false);
	// Reused on retry; a new one after a move went through.
	let movementId = newMovementId();

	// Not into itself or below itself.
	const parents = computed(() => [
		{ value: '', label: t('locations.topLevel') },
		...props.locations
			.filter(
				(l) =>
					!editing ||
					(l.id !== editing.id &&
						!l.path?.some((p) => p.id === editing.id))
			)
			.map((l) => ({ value: l.id, label: locationLabel(l) })),
	]);
	// Only a container moves (the server refuses the rest); switching
	// "movable" on unlocks the parent, switching it off puts it back.
	const parentFixed = computed(() => !!editing && !movable.value);
	watch(parentFixed, (fixed) => {
		if (fixed) parent.value = savedParent.value;
	});

	// The stock below it (with sub-locations) blocks deleting.
	const { data: stock, isError: stockFailed } = useQuery({
		queryKey: ['stock', props.spaceId, editing?.id, 'delete'],
		queryFn: () =>
			gql(stockQuery, {
				spaceId: props.spaceId,
				locationId: editing!.id,
			}),
		enabled: !!editing,
	});

	// Take a revision this dialog raised itself; a bigger jump means someone
	// else saved in between, and the next save should conflict.
	function stepped(next: number) {
		if (next === revision.value + 1) revision.value = next;
	}

	const save = useMutation({
		mutationFn: async (): Promise<unknown> => {
			savedNotMoved.value = false;
			const fields = {
				name: name.value,
				type: type.value as (typeof TYPES)[number],
				movable: movable.value,
			};
			if (!editing)
				return gql(createLocationMutation, {
					input: {
						spaceId: props.spaceId,
						parentId: parent.value || null,
						...fields,
					},
				});
			// Save first: a location made movable here can only move after that.
			const { updateLocation } = await gql(updateLocationMutation, {
				id: editing.id,
				input: { ...fields, revision: revision.value },
			});
			stepped(updateLocation.revision);
			if (parent.value === savedParent.value) return;
			savedNotMoved.value = true;
			await gql(moveLocationMutation, {
				input: {
					id: editing.id,
					movementId,
					toParentId: parent.value || null,
				},
			});
			savedNotMoved.value = false;
			savedParent.value = parent.value;
			movementId = newMovementId();
		},
		onSuccess: finish,
		onError,
	});

	// Null removes the photo.
	const upload = useMutation({
		mutationFn: async (file: File | null) => {
			if (!file)
				return gql(setLocationImageMutation, {
					id: editing!.id,
					fileId: null,
				});
			const problem = imageProblem(file);
			if (problem)
				throw Object.assign(new Error(problem), {
					code: 'VALIDATION',
					reason: problem,
				});
			const fileId = await uploadImage(props.spaceId, file);
			return gql(setLocationImageMutation, { id: editing!.id, fileId });
		},
		onSuccess: async ({ setLocationImage }) => {
			imageUrl.value = setLocationImage.imageUrl ?? null;
			conflict.value = '';
			stepped(setLocationImage.revision);
			await queryClient.invalidateQueries({ queryKey: ['locations'] });
		},
		onError,
	});
	function picked(files: File[]) {
		if (!files[0]) return;
		error.value = '';
		savedNotMoved.value = false;
		upload.mutate(files[0]);
	}
	function removePhoto() {
		error.value = '';
		savedNotMoved.value = false;
		focusUpload = true;
		upload.mutate(null);
	}
	// The "remove" button goes with the photo: the focus moves to the upload
	// one, once that is enabled again.
	let focusUpload = false;
	watch(
		() => upload.isPending.value,
		async (pending) => {
			if (pending || !focusUpload) return;
			focusUpload = false;
			await nextTick();
			photoGroup.value?.querySelector('button')?.focus();
		}
	);

	const remove = useMutation({
		mutationFn: () =>
			gql(deleteLocationMutation, {
				id: editing!.id,
				revision: revision.value,
			}),
		onSuccess: finish,
		onError: async (e) => {
			if ((e as { reason?: string }).reason === 'HAS_STOCK')
				hasStock.value = true;
			else await onError(e);
		},
	});
	async function askDelete() {
		savedNotMoved.value = false;
		if (stock.value?.stock.length) {
			hasStock.value = true;
			return;
		}
		const ok = await confirm({
			title: t('locations.deleteConfirm', { name: editing!.name }),
			status: 'danger',
			confirmLabel: t('locations.delete'),
			cancelLabel: t('common.cancel'),
		});
		if (ok) remove.mutate();
	}

	async function onError(e: unknown) {
		const current = (e as { code?: string; current?: Partial<LocationRow> })
			.current;
		if ((e as { code?: string }).code !== 'CONFLICT' || !current) {
			error.value = errorText(e);
			return;
		}
		// Show what is saved now; the next save goes against its revision.
		error.value = '';
		name.value = current.name ?? name.value;
		type.value = current.type ?? type.value;
		movable.value = current.movable ?? movable.value;
		revision.value = current.revision ?? revision.value;
		conflict.value = t('locations.conflict', { name: name.value });
		await queryClient.invalidateQueries({ queryKey: ['locations'] });
	}

	async function finish() {
		await queryClient.invalidateQueries({ queryKey: ['locations'] });
		emit('done');
	}
</script>

<template>
	<Dialog :open="true" @update:open="(open) => !open && emit('done')">
		<DialogContent
			:title="
				editing
					? t('locations.editThis')
					: t('locations.newIn', { space: spaceName })
			"
			:icon="editing ? MapPin : MapPinPlus"
			size="lg"
		>
			<form
				:id="formId"
				class="flex flex-col gap-4"
				@submit.prevent="save.mutate()"
			>
				<Alert
					v-if="hasStock"
					status="danger"
					:title="t('locations.hasStockTitle')"
					data-testid="location-has-stock"
					>{{ t('locations.hasStock') }}</Alert
				>
				<Alert
					v-if="conflict"
					status="warn"
					:title="t('locations.conflictTitle')"
					>{{ conflict }}</Alert
				>
				<Alert
					v-if="error"
					status="danger"
					:title="
						savedNotMoved
							? t('locations.moveFailed')
							: t('locations.saveFailed')
					"
					>{{ error }}
					<template v-if="savedNotMoved">{{
						t('locations.savedNotMoved')
					}}</template></Alert
				>
				<Alert
					v-if="stockFailed"
					status="danger"
					variant="simple"
					data-testid="location-stock-failed"
					>{{ t('locations.stockCheckFailed') }}</Alert
				>
				<div
					v-if="editing"
					ref="photoGroup"
					role="group"
					:aria-labelledby="photoId"
					class="flex flex-col gap-1.5"
				>
					<span :id="photoId" class="text-sm font-medium">{{
						t('locations.photo')
					}}</span>
					<div class="flex items-center gap-3">
						<img
							v-if="imageUrl"
							:src="imageUrl"
							alt=""
							class="size-16 rounded object-cover"
							data-testid="location-image"
						/>
						<FileUpload
							variant="button"
							:accept="IMAGE_TYPES"
							:trigger-label="
								imageUrl
									? t('locations.photoReplace')
									: t('locations.photoUpload')
							"
							:show-file-list="false"
							:disabled="upload.isPending.value"
							@files-change="picked"
							@files-reject="(r) => picked(r.map((x) => x.file))"
						/>
						<Button
							v-if="imageUrl"
							type="button"
							variant="text"
							data-testid="location-image-remove"
							:disabled="upload.isPending.value"
							@click="removePhoto"
							>{{ t('locations.photoRemove') }}</Button
						>
					</div>
				</div>
				<Field :label="t('locations.name')"
					><Input
						v-model="name"
						required
						data-autofocus
						data-testid="location-name"
				/></Field>
				<Field :label="t('locations.type')">
					<NativeSelect
						v-model="type"
						data-testid="location-type"
						:items="
							TYPES.map((v) => ({
								value: v,
								label: t(`locations.types.${v}`),
							}))
						"
					/>
				</Field>
				<Field
					:label="t('locations.parent')"
					:helper-text="
						parentFixed ? t('locations.parentFixed') : undefined
					"
					:disabled="parentFixed"
				>
					<NativeSelect
						v-model="parent"
						data-testid="location-parent"
						:items="parents"
					/>
				</Field>
				<Switch
					v-model:checked="movable"
					:description="t('locations.movableHint')"
					>{{ t('locations.movable') }}</Switch
				>
			</form>
			<template #footer>
				<Button
					v-if="editing"
					variant="text"
					color="danger"
					class="me-auto"
					:leading-icon="Trash2"
					data-testid="location-delete"
					:disabled="!stock || remove.isPending.value"
					@click="askDelete"
					>{{ t('locations.delete') }}</Button
				>
				<Button variant="outline" @click="emit('done')">{{
					t('common.cancel')
				}}</Button>
				<Button
					type="submit"
					:form="formId"
					:disabled="save.isPending.value"
					data-testid="location-save"
					>{{
						editing ? t('common.save') : t('locations.create')
					}}</Button
				>
			</template>
		</DialogContent>
	</Dialog>
</template>
