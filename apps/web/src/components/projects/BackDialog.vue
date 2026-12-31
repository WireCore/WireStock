<script setup lang="ts">
	import { computed, ref, shallowRef, useId, watch } from 'vue';
	import { useI18n } from 'vue-i18n';
	import { Undo2 } from '@lucide/vue';
	import {
		formatQuantity,
		newMovementId,
		parseQuantity,
	} from '@wirestock/client';
	import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
	import {
		Alert,
		Button,
		Dialog,
		DialogContent,
		Field,
		Input,
		NativeSelect,
		NumberInput,
		toast,
	} from '@wirecore/wirelayer-vue';
	import { errorText } from '../../lib/errorText';
	import { gql, type GqlError } from '../../lib/graphql';
	import { bestBefore, dayText, lotLabel } from '../../lib/lots';
	import {
		projectPartsQuery,
		projectText,
		type MaterialRow,
		type ProjectName,
	} from '../../lib/projects';
	import { effectiveRole, spaceQuery, spacesQuery } from '../../lib/spaces';
	import {
		bookMutation,
		canBook,
		locationLabel,
		locationsQuery,
	} from '../../lib/stock';

	/// Brings back what is left over, into a space the person books in.
	const props = defineProps<{
		spaceId: string;
		project: ProjectName;
		product: MaterialRow['product'];
	}>();
	const emit = defineEmits<{ done: []; cancel: [] }>();
	const { t, locale } = useI18n();
	const queryClient = useQueryClient();
	const formId = useId();
	// Created once per opened dialog and reused on retry.
	const movementId = newMovementId();

	const amount = (n: string | number) =>
		formatQuantity(Number(n), props.product.baseUnit, locale.value);

	const { data: partData, error: partError } = useQuery({
		// Under the bookings, so one refreshes it.
		queryKey: [
			'movements',
			props.spaceId,
			'project',
			props.project.id,
			'parts',
			props.product.id,
		],
		queryFn: () =>
			gql(projectPartsQuery, {
				spaceId: props.spaceId,
				id: props.project.id,
				productId: props.product.id,
			}),
	});
	/// Sent and not refused: it may be booked, and what is out then says so. The
	/// form stays on what it was filled in for, to send the same again.
	const unanswered = ref(false);
	const known = shallowRef(partData.value);
	watch([partData, unanswered], () => {
		if (!unanswered.value) known.value = partData.value;
	});
	const parts = computed(() => {
		const all = known.value?.projectParts ?? [];
		const several = new Set(all.map((p) => p.space.id)).size > 1;
		return all.map((p) => {
			const until = bestBefore(p);
			return {
				...p,
				value: [p.space.id, p.lot?.id, p.expiresOn, p.openedOn].join(),
				label: [
					lotLabel({ ...p, product: props.product }),
					until &&
						t('stock.bestBeforeDate', { date: dayText(until) }),
					p.openedOn &&
						t('stock.opened', { date: dayText(p.openedOn) }),
					several && t('projects.backFrom', { name: p.space.name }),
					amount(p.quantity),
				]
					.filter(Boolean)
					.join(', '),
			};
		});
	});
	const chosen = ref('');
	/// Undefined when it is gone meanwhile: never another one instead.
	const part = computed(() =>
		parts.value.find((p) => p.value === chosen.value)
	);
	watch(
		parts,
		(all) => {
			if (!chosen.value && all.length === 1) chosen.value = all[0]!.value;
		},
		{ immediate: true }
	);
	const gone = computed(() => !!known.value && !!chosen.value && !part.value);
	const device = computed(() => part.value?.lot?.kind === 'serial');
	const quantity = ref<number | null>(null);

	const { data: spaceData } = useQuery({
		queryKey: ['space', props.spaceId],
		queryFn: () => gql(spaceQuery, { id: props.spaceId }),
	});
	const owner = computed(() => spaceData.value?.space?.owner);
	const organizationId = computed(() =>
		owner.value?.kind === 'organization' ? owner.value.id : undefined
	);
	const { data: spaceList, error: spacesError } = useQuery({
		queryKey: computed(() => ['spaces', organizationId.value ?? null]),
		queryFn: () =>
			gql(spacesQuery, { organizationId: organizationId.value }),
		enabled: () => !!owner.value,
	});
	/// Those of the catalog the person books in.
	const spaces = computed(() =>
		(spaceList.value?.spaces ?? []).filter(
			(s) => s.owner.id === owner.value?.id && canBook(effectiveRole(s))
		)
	);
	const intoSpace = ref('');
	// Where it came from, else the current one, as long as nobody chose another.
	const spaceChosen = ref(false);
	watch(
		[spaces, part],
		() => {
			if (spaceChosen.value) return;
			const can = (id?: string) => spaces.value.some((s) => s.id === id);
			intoSpace.value =
				[part.value?.space.id, props.spaceId].find(can) ??
				spaces.value[0]?.id ??
				'';
		},
		{ immediate: true }
	);
	const { data: locationData, error: locationError } = useQuery({
		queryKey: computed(() => ['locations', intoSpace.value]),
		queryFn: () => gql(locationsQuery, { spaceId: intoSpace.value }),
		enabled: () => !!intoSpace.value,
	});
	const location = ref('');
	watch(intoSpace, () => (location.value = ''));
	const note = ref('');

	const error = ref('');
	const loadError = computed(
		() => partError.value ?? spacesError.value ?? locationError.value
	);
	const invalid = ref<'' | 'part' | 'quantity' | 'most' | 'location'>('');
	watch([chosen, quantity, location], () => (invalid.value = ''));
	const none = computed(() => !!known.value && !parts.value.length);

	const book = useMutation({
		mutationFn: (q: string) =>
			gql(bookMutation, {
				input: {
					movementId,
					spaceId: intoSpace.value,
					type: 'receive',
					productId: props.product.id,
					locationId: location.value,
					quantity: q,
					projectId: props.project.id,
					takenFromSpaceId: part.value!.space.id,
					...(part.value!.lot && { lotId: part.value!.lot.id }),
					...(part.value!.expiresOn && {
						expiresOn: part.value!.expiresOn,
					}),
					...(part.value!.openedOn && {
						openedOn: part.value!.openedOn,
					}),
					...(note.value.trim() && { note: note.value }),
				},
			}),
		onSuccess: async (_, q) => {
			toast({
				type: 'success',
				title: t('projects.backBooked'),
				description: `${props.product.name}: ${amount(q)}`,
			});
			for (const key of ['stock', 'movements', 'shopping', 'lots'])
				await queryClient.invalidateQueries({ queryKey: [key] });
			emit('done');
		},
		onMutate: () => {
			unanswered.value = true;
		},
		onError: (e: GqlError) => {
			error.value =
				e.reason === 'SERIAL_IN_STOCK'
					? t('projects.backInStock')
					: errorText(e);
			unanswered.value = !e.code || e.code === 'INTERNAL';
			// What is out changed meanwhile, or the place went.
			for (const key of ['movements', 'locations'])
				void queryClient.invalidateQueries({ queryKey: [key] });
		},
	});
	function submit() {
		if (book.isPending.value) return;
		const q = device.value
			? '1'
			: quantity.value == null
				? null
				: parseQuantity(String(quantity.value));
		if (!part.value) invalid.value = 'part';
		else if (!q || Number(q) === 0) invalid.value = 'quantity';
		else if (Number(q) > Number(part.value.quantity))
			invalid.value = 'most';
		else if (!location.value) invalid.value = 'location';
		else book.mutate(q);
	}
	const quantityError = computed(() =>
		invalid.value === 'quantity'
			? t('stock.quantityInvalid')
			: invalid.value === 'most'
				? t('projects.backTooMuch', {
						quantity: amount(part.value?.quantity ?? 0),
					})
				: undefined
	);
</script>

<template>
	<Dialog :open="true" @update:open="(open) => !open && emit('cancel')">
		<DialogContent
			:title="t('projects.back')"
			:description="`${product.name}, ${projectText(project)}`"
			:icon="Undo2"
			class="ws-touch"
			scroll-behavior="inside"
		>
			<form
				:id="formId"
				class="flex flex-col gap-4"
				novalidate
				data-testid="back-form"
				@submit.prevent="submit"
			>
				<Alert
					v-if="error"
					status="danger"
					:title="t('stock.bookFailed')"
					data-testid="back-error"
					>{{ error }}</Alert
				>
				<Alert v-if="loadError" status="danger">{{
					errorText(loadError)
				}}</Alert>
				<Alert v-if="none" status="info" data-testid="back-none">{{
					t('projects.backNone')
				}}</Alert>
				<template v-else>
					<Alert v-if="gone" status="warn" data-testid="back-gone">{{
						t('projects.backGone')
					}}</Alert>
					<Field
						v-if="parts.length > 1 || gone"
						:label="t('projects.backWhat')"
						:error="
							invalid === 'part'
								? t('projects.backChoose')
								: undefined
						"
						><NativeSelect
							:model-value="part?.value ?? ''"
							:items="[
								...(part ? [] : [{ value: '', label: '–' }]),
								...parts,
							]"
							data-testid="back-part"
							@update:model-value="(v) => (chosen = v)"
					/></Field>
					<p v-else-if="part && (part.lot || part.expiresOn)">
						{{ part.label }}
					</p>
					<Field
						v-if="!device"
						:label="t('stock.quantity')"
						:helper-text="
							part &&
							t('projects.onProject', {
								quantity: amount(part.quantity),
							})
						"
						:error="quantityError"
						><NumberInput
							v-model="quantity"
							:min="0"
							:allow-negative="false"
							:locale="locale"
							:suffix="product.baseUnit"
							required
							:classes="{ button: 'max-sm:w-11' }"
							data-autofocus
							data-testid="back-quantity"
					/></Field>
					<Field
						v-if="spaces.length > 1"
						:label="t('projects.backSpace')"
						><NativeSelect
							v-model="intoSpace"
							:items="
								spaces.map((s) => ({
									value: s.id,
									label: s.name,
								}))
							"
							data-testid="back-space"
							@update:model-value="spaceChosen = true"
					/></Field>
					<Field
						:label="t('assignments.backTo')"
						:error="
							invalid === 'location'
								? t('devices.chooseLocation')
								: undefined
						"
						><NativeSelect
							v-model="location"
							:items="[
								{ value: '', label: '–' },
								...(locationData?.locations ?? []).map((l) => ({
									value: l.id,
									label: locationLabel(l),
								})),
							]"
							data-testid="back-location"
					/></Field>
					<Field :label="t('stock.note')" optional
						><Input
							v-model="note"
							maxlength="1000"
							data-testid="back-note"
					/></Field>
				</template>
			</form>
			<template #footer>
				<Button variant="outline" @click="emit('cancel')">{{
					t(none ? 'common.close' : 'common.cancel')
				}}</Button>
				<Button
					v-if="!none"
					type="submit"
					:form="formId"
					:disabled="book.isPending.value"
					data-testid="back-submit"
					>{{ t('stock.book') }}</Button
				>
			</template>
		</DialogContent>
	</Dialog>
</template>
