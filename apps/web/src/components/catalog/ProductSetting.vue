<script setup lang="ts">
	import { computed, onMounted, ref, watch } from 'vue';
	import { useI18n } from 'vue-i18n';
	import {
		formatQuantity,
		parseQuantity,
		toBaseQuantity,
		type Unit,
	} from '@wirestock/client';
	import {
		Alert,
		Field,
		NativeSelect,
		NumberInput,
	} from '@wirecore/wirelayer-vue';
	import {
		productSettingQuery,
		setProductSettingMutation,
	} from '../../lib/catalog';
	import { errorText } from '../../lib/errorText';
	import { gql } from '../../lib/graphql';
	import { locationLabel, type LocationRow } from '../../lib/stock';

	// The values of one space. The product's form saves them (`save`).
	const props = defineProps<{
		spaceId: string;
		spaceName: string;
		productId: string;
		baseUnit: string;
		units: Unit[];
		/// The space has the module `units`: the reorder unit can be chosen.
		chooseUnit: boolean;
		locations: LocationRow[];
		canEdit: boolean;
	}>();
	const { t, locale } = useI18n();

	type Setting = {
		minQuantity?: string | null;
		reorderQuantity?: string | null;
		reorderUnitId?: string | null;
		defaultLocationId?: string | null;
		revision: number;
	};
	/// As saved; undefined until loaded.
	const saved = ref<Setting>();
	const minQuantity = ref<number | null>(null);
	const reorderQuantity = ref<number | null>(null);
	const reorderUnitId = ref('');
	const locationId = ref('');
	const loadError = ref('');

	type Amount = string | number | null | undefined;
	const same = (a: Amount, b: Amount) =>
		a == null || b == null ? a == b : Number(a) === Number(b);

	/// Shows `s`. With `keep`, fields with an unsaved edit stay as they are.
	function apply(s: Setting, keep = false) {
		const was = keep ? saved.value : undefined;
		saved.value = s;
		if (!was || same(minQuantity.value, was.minQuantity))
			minQuantity.value = s.minQuantity == null ? null : +s.minQuantity;
		if (
			!was ||
			(same(reorderQuantity.value, was.reorderQuantity) &&
				reorderUnitId.value === (was.reorderUnitId ?? ''))
		) {
			reorderQuantity.value =
				s.reorderQuantity == null ? null : +s.reorderQuantity;
			reorderUnitId.value = s.reorderUnitId ?? '';
		}
		if (!was || locationId.value === (was.defaultLocationId ?? ''))
			locationId.value = s.defaultLocationId ?? '';
	}
	async function load(keep = false) {
		try {
			const { productSetting } = await gql(productSettingQuery, {
				spaceId: props.spaceId,
				productId: props.productId,
			});
			apply(productSetting, keep);
			loadError.value = '';
		} catch (e) {
			loadError.value = errorText(e);
		}
	}
	onMounted(() => load());
	// The server turns a reorder amount in a removed unit into base units; so
	// does an unsaved one here.
	watch(
		() => props.units,
		(units, before) => {
			const gone = before.filter(
				(u) => !units.some((n) => n.id === u.id)
			);
			const s = saved.value;
			const ofSaved = gone.find((u) => u.id === s?.reorderUnitId);
			const ofForm = gone.find((u) => u.id === reorderUnitId.value);
			if (ofForm) {
				if (reorderQuantity.value)
					reorderQuantity.value = toBaseQuantity(
						reorderQuantity.value,
						ofForm.factor
					);
				reorderUnitId.value = '';
			}
			if (!s || !ofSaved) return;
			saved.value = {
				...s,
				reorderQuantity: String(
					toBaseQuantity(s.reorderQuantity ?? 0, ofSaved.factor)
				),
				reorderUnitId: null,
			};
			// For the new revision.
			void load(true);
		}
	);

	const unit = computed(() =>
		props.units.find((u) => u.id === reorderUnitId.value)
	);
	const selectable = computed(
		() => props.chooseUnit && props.units.length > 0
	);
	const sum = computed(() =>
		unit.value && reorderQuantity.value
			? t('catalog.unitSum', {
					base: formatQuantity(
						toBaseQuantity(
							reorderQuantity.value,
							unit.value.factor
						),
						props.baseUnit,
						locale.value
					),
				})
			: undefined
	);

	// 0 and an empty field both mean "none".
	const amount = (n: number | null) => {
		if (!n) return null;
		const q = parseQuantity(String(n));
		if (q === null)
			throw Object.assign(new Error('amount'), {
				code: 'VALIDATION',
				reason: 'DECIMALS',
			});
		return q;
	};

	const dirty = () => {
		const s = saved.value;
		const reorder = reorderQuantity.value || null;
		return (
			!!s &&
			!(
				same(minQuantity.value || null, s.minQuantity) &&
				same(reorder, s.reorderQuantity) &&
				(reorder ? reorderUnitId.value : '') ===
					(s.reorderUnitId ?? '') &&
				locationId.value === (s.defaultLocationId ?? '')
			)
		);
	};
	function reset() {
		if (saved.value) apply(saved.value);
	}
	/// Saves what changed. A CONFLICT shows the current values and is thrown.
	async function save() {
		const s = saved.value;
		if (!s || !dirty()) return;
		const reorder = amount(reorderQuantity.value);
		const next = {
			minQuantity: amount(minQuantity.value),
			reorderQuantity: reorder,
			reorderUnitId: (reorder && reorderUnitId.value) || null,
			defaultLocationId: locationId.value || null,
		};
		try {
			const { setProductSetting } = await gql(setProductSettingMutation, {
				spaceId: props.spaceId,
				productId: props.productId,
				input: { ...next, revision: s.revision },
			});
			apply(setProductSetting);
		} catch (e) {
			const { code, current } = e as {
				code?: string;
				current?: Setting;
			};
			if (code === 'CONFLICT' && current) apply(current);
			throw e;
		}
	}
	defineExpose({ save, dirty, reset });

	const locationItems = computed(() => [
		{ value: '', label: '–' },
		...props.locations.map((l) => ({
			value: l.id,
			label: locationLabel(l),
		})),
	]);
</script>

<template>
	<section
		class="flex min-w-0 flex-col gap-3.5"
		:aria-label="t('catalog.inSpace', { space: spaceName })"
		data-testid="product-setting"
	>
		<h3 class="text-base font-semibold">
			{{ t('catalog.inSpace', { space: spaceName }) }}
		</h3>
		<p class="text-[13px] text-muted">{{ t('catalog.inSpaceHint') }}</p>
		<Alert v-if="loadError" status="danger">{{ loadError }}</Alert>
		<div v-if="saved" class="grid grid-cols-1 gap-4 sm:grid-cols-2">
			<Field :label="t('catalog.minQuantity')"
				><NumberInput
					v-model="minQuantity"
					:min="0"
					:allow-negative="false"
					:suffix="baseUnit"
					:locale="locale"
					:disabled="!canEdit"
					class="ws-num"
					:classes="{ button: 'max-sm:w-11' }"
					data-testid="min-quantity"
			/></Field>
			<div class="flex min-w-0 items-start gap-2">
				<Field
					:label="t('catalog.reorderQuantity')"
					:helper-text="sum"
					class="min-w-0 flex-1"
					><NumberInput
						v-model="reorderQuantity"
						:min="0"
						:allow-negative="false"
						:suffix="
							selectable ? undefined : (unit?.name ?? baseUnit)
						"
						:locale="locale"
						:disabled="!canEdit"
						class="ws-num"
						:classes="{ button: 'max-sm:w-11' }"
						data-testid="reorder-quantity"
				/></Field>
				<Field
					v-if="selectable"
					:label="t('stock.unit')"
					class="w-32 shrink-0"
					><NativeSelect
						v-model="reorderUnitId"
						:aria-label="t('catalog.reorderUnit')"
						:disabled="!canEdit"
						data-testid="reorder-unit"
						:items="[
							{ value: '', label: baseUnit },
							...units.map((u) => ({
								value: u.id,
								label: u.name,
							})),
						]"
				/></Field>
			</div>
			<Field :label="t('catalog.defaultLocation')"
				><NativeSelect
					v-model="locationId"
					:disabled="!canEdit"
					data-testid="default-location"
					:items="locationItems"
			/></Field>
		</div>
	</section>
</template>
