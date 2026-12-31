<script setup lang="ts">
	import { computed, nextTick, ref, useId, watch } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
	import { Layers, Package, Search } from '@lucide/vue';
	import { formatQuantity } from '@wirestock/client';
	import {
		Alert,
		Button,
		Dialog,
		DialogContent,
		Input,
		RadioCard,
		RadioGroup,
		Spinner,
		toast,
	} from '@wirecore/wirelayer-vue';
	import PickList from './PickList.vue';
	import {
		catalogQuery,
		mergePreviewQuery,
		mergeProductsMutation,
	} from '../../lib/catalog';
	import { customFieldsQuery, valueText } from '../../lib/customFields';
	import { useDebounced } from '../../lib/debounced';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';

	const props = defineProps<{
		spaceId: string;
		product: { id: string; name: string };
		/// Chosen already, e.g. the product that has a wanted code.
		otherId?: string;
	}>();
	const emit = defineEmits<{ done: []; cancel: [] }>();
	const { t, locale } = useI18n();
	const queryClient = useQueryClient();
	const formId = useId();

	const otherId = ref(props.otherId);
	const keepId = ref(props.product.id);

	const search = ref('');
	const term = useDebounced(search);
	const { data: found, error: searchError } = useQuery({
		queryKey: computed(() => ['catalog', props.spaceId, term.value]),
		queryFn: () =>
			gql(catalogQuery, {
				spaceId: props.spaceId,
				search: term.value || null,
			}),
		enabled: () => !otherId.value,
	});
	const items = computed(() =>
		(found.value?.products ?? [])
			.filter((p) => p.id !== props.product.id)
			.map((p) => ({
				key: p.id,
				name: p.name,
				detail: [p.category, p.baseUnit].filter(Boolean).join(', '),
				imageUrl: p.imageUrl,
			}))
	);

	// Which one stays only changes the name of the result.
	const { data: preview, error: previewError } = useQuery({
		queryKey: computed(() => [
			'mergePreview',
			props.spaceId,
			props.product.id,
			otherId.value,
		]),
		queryFn: () =>
			gql(mergePreviewQuery, {
				spaceId: props.spaceId,
				keepId: props.product.id,
				dropId: otherId.value!,
			}),
		enabled: () => !!otherId.value,
		retry: false,
		gcTime: 0,
	});
	// What custom fields take over depends on the one that stays.
	const swapped = computed(() => keepId.value !== props.product.id);
	const { data: other, error: otherError } = useQuery({
		queryKey: computed(() => [
			'mergePreview',
			props.spaceId,
			otherId.value,
			props.product.id,
		]),
		queryFn: () =>
			gql(mergePreviewQuery, {
				spaceId: props.spaceId,
				keepId: otherId.value!,
				dropId: props.product.id,
			}),
		enabled: () => !!otherId.value && swapped.value,
		retry: false,
		gcTime: 0,
	});
	const chosen = computed(() =>
		swapped.value ? other.value : preview.value
	);
	const { data: defined, error: definedError } = useQuery({
		queryKey: ['customFields', props.spaceId],
		queryFn: () => gql(customFieldsQuery, { spaceId: props.spaceId }),
	});
	const mergeText = (hidden: boolean, same: boolean) =>
		!hidden ? 'Kept' : same ? 'SameHidden' : 'KeptHidden';
	const customFields = computed(() => {
		const { customFieldsFilled = [], customFieldsKept = [] } =
			chosen.value?.mergePreview ?? {};
		const all = defined.value?.customFields ?? [];
		const text = (
			fieldId: string,
			say: (field: (typeof all)[number]) => string
		) => {
			const field = all.find((f) => f.id === fieldId);
			return field ? [{ id: fieldId, text: say(field) }] : [];
		};
		return [
			...customFieldsFilled.flatMap(({ fieldId, value, hidden }) =>
				text(fieldId, (f) =>
					t(
						`customFields.merge${hidden ? 'FilledHidden' : 'Filled'}`,
						{
							name: f.name,
							value: valueText(f, value),
						}
					)
				)
			),
			...customFieldsKept.flatMap(({ fieldId, keep, drop, hidden }) =>
				text(fieldId, (f) =>
					t(`customFields.merge${mergeText(hidden, keep === drop)}`, {
						name: f.name,
						kept: valueText(f, keep),
						lost: valueText(f, drop),
					})
				)
			),
		];
	});
	const both = computed(() =>
		preview.value
			? [preview.value.mergePreview.keep, preview.value.mergePreview.drop]
			: []
	);
	const kept = computed(() =>
		both.value.find((u) => u.product.id === keepId.value)
	);
	/// Which supplier stays on a batch both have depends on the product kept.
	const batches = computed(() => {
		const { keep, batchSuppliers = [] } = preview.value?.mergePreview ?? {};
		const stays = keep?.product.id === keepId.value;
		return batchSuppliers.map((b) => ({
			code: b.code,
			kept: stays ? b.keep : b.drop,
			lost: stays ? b.drop : b.keep,
		}));
	});
	const amounts = (u: {
		product: { baseUnit: string };
		stock: string;
		codes: number;
		movements: number;
	}) => ({
		stock: formatQuantity(
			Number(u.stock),
			u.product.baseUnit,
			locale.value
		),
		codes: t('merge.codes', u.codes),
		movements: t('merge.movements', u.movements),
	});

	// The pressed button goes with its step: the focus follows to the next one,
	// the form until the choice is loaded.
	const form = ref<HTMLElement>();
	async function focusIn(selector?: string) {
		await nextTick();
		const el = selector ? form.value?.querySelector(selector) : form.value;
		(el as HTMLElement | null | undefined)?.focus();
	}
	function pick(id: string) {
		otherId.value = id;
		void focusIn();
	}
	watch(preview, (now, before) => {
		if (now && !before) void focusIn('input:checked');
	});
	function back() {
		otherId.value = undefined;
		keepId.value = props.product.id;
		merge.reset();
		void focusIn('input');
	}

	const merge = useMutation({
		mutationFn: () =>
			gql(mergeProductsMutation, {
				spaceId: props.spaceId,
				keepId: keepId.value,
				dropId:
					keepId.value === props.product.id
						? otherId.value!
						: props.product.id,
			}),
		onSuccess: async () => {
			toast({
				type: 'success',
				title: t('merge.done', { name: kept.value?.product.name }),
			});
			emit('done');
			// Stock, history, lists and settings all name products.
			await queryClient.invalidateQueries();
		},
	});
	const error = computed(
		() =>
			merge.error.value ??
			previewError.value ??
			(swapped.value ? otherError.value : null) ??
			definedError.value ??
			searchError.value
	);
</script>

<template>
	<Dialog :open="true" @update:open="(open) => !open && emit('cancel')">
		<DialogContent
			:title="t('merge.title')"
			:description="
				otherId
					? t('merge.text')
					: t('merge.choose', { name: product.name })
			"
			:icon="Layers"
			size="lg"
			class="ws-touch"
			scroll-behavior="inside"
		>
			<form
				:id="formId"
				ref="form"
				tabindex="-1"
				class="outline-none flex flex-col gap-4"
				@submit.prevent="merge.mutate()"
			>
				<Alert v-if="error" status="danger">{{
					errorText(error)
				}}</Alert>
				<template v-if="!otherId">
					<Input
						v-model="search"
						type="search"
						:leading-icon="Search"
						:placeholder="t('catalog.search')"
						:aria-label="t('catalog.search')"
						data-testid="merge-search"
						data-autofocus
						@keydown.enter.prevent
					/>
					<p v-if="found && !items.length" class="text-muted">
						{{ t('stock.noMatch') }}
					</p>
					<PickList
						:items="items"
						:label="t('stock.results')"
						@pick="pick"
					/>
				</template>
				<template v-else>
					<Spinner
						v-if="!preview && !error"
						:label="t('stock.searching')"
					/>
					<RadioGroup
						v-if="preview"
						v-model="keepId"
						required
						:aria-label="t('merge.keep')"
					>
						<RadioCard
							v-for="u in both"
							:key="u.product.id"
							:value="u.product.id"
							:title="u.product.name"
							:description="t('merge.has', amounts(u))"
							:icon="Package"
							class="w-full"
							:data-testid="`merge-keep-${u.product.id}`"
						/>
					</RadioGroup>
					<Alert
						v-if="preview && kept"
						status="info"
						:title="t('merge.result', { name: kept.product.name })"
						data-testid="merge-result"
						>{{
							t(
								'merge.resultText',
								amounts(preview.mergePreview.result)
							)
						}}</Alert
					>
					<Alert
						v-if="
							kept && preview?.mergePreview.sharedSuppliers.length
						"
						status="info"
						data-testid="merge-suppliers"
						>{{
							t('merge.suppliers', {
								suppliers:
									preview.mergePreview.sharedSuppliers.join(
										', '
									),
								name: kept.product.name,
							})
						}}</Alert
					>
					<Alert
						v-if="
							kept &&
							(preview?.mergePreview.sharedDrafts ||
								preview?.mergePreview.sharedOrders)
						"
						status="info"
						data-testid="merge-orders"
						><p v-if="preview.mergePreview.sharedDrafts">
							{{
								t(
									'merge.drafts',
									preview.mergePreview.sharedDrafts
								)
							}}
						</p>
						<p v-if="preview.mergePreview.sharedOrders">
							{{
								t(
									'merge.orders',
									preview.mergePreview.sharedOrders
								)
							}}
						</p></Alert
					>
					<Alert
						v-if="batches.length"
						status="warn"
						:title="t('merge.batchSuppliers')"
						data-testid="merge-batches"
						><ul>
							<li v-for="b in batches" :key="b.code">
								{{ t('merge.batchSupplier', b) }}
							</li>
						</ul></Alert
					>
					<Alert
						v-if="customFields.length"
						status="info"
						:title="t('customFields.title')"
						data-testid="merge-fields"
						><ul class="wrap-anywhere">
							<li v-for="f in customFields" :key="f.id">
								{{ f.text }}
							</li>
						</ul></Alert
					>
					<Button
						type="button"
						variant="text"
						size="sm"
						class="self-start"
						data-testid="merge-back"
						:disabled="merge.isPending.value"
						@click="back"
						>{{ t('merge.other') }}</Button
					>
				</template>
			</form>
			<template #footer>
				<Button
					variant="outline"
					data-testid="merge-cancel"
					@click="emit('cancel')"
					>{{ t('common.cancel') }}</Button
				>
				<Button
					type="submit"
					:form="formId"
					:disabled="
						!otherId || !preview || !chosen || merge.isPending.value
					"
					data-testid="merge-confirm"
					>{{ t('merge.action') }}</Button
				>
			</template>
		</DialogContent>
	</Dialog>
</template>
