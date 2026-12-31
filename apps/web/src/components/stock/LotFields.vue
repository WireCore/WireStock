<script setup lang="ts">
	import { useI18n } from 'vue-i18n';
	import {
		Alert,
		Autocomplete,
		Checkbox,
		Field,
		NativeSelect,
	} from '@wirecore/wirelayer-vue';
	import { MAX_SERIALS } from '../../lib/devices';
	import type { LotEntry } from '../../lib/lotEntry';
	import SerialNumbers from './SerialNumbers.vue';

	/// Asks for the batch or the serial numbers of what comes in.
	defineProps<{
		/// The person may leave them out, e.g. with the shopping still in hand.
		leaveOut?: boolean;
	}>();
	const entry = defineModel<LotEntry>('entry', { required: true });
	const { t } = useI18n();
</script>

<template>
	<Checkbox
		v-if="leaveOut && entry.tracking !== 'none' && entry.newOnes"
		v-model:checked="entry.without"
		data-testid="leave-out"
		>{{ t(`lots.bookWithout.${entry.tracking}`) }}</Checkbox
	>
	<template v-if="entry.tracking === 'batch' && !entry.without">
		<Field
			v-if="entry.newOnes"
			:label="t('lots.code')"
			:helper-text="t('lots.codeHint')"
			:error="entry.lotError || undefined"
		>
			<Autocomplete
				v-model="entry.lotCode"
				:items="entry.lots.map((l) => l.code)"
				required
				maxlength="64"
				data-testid="lot-code"
			/>
		</Field>
		<Alert v-else status="info" data-testid="batches-off">{{
			t(entry.lots.length ? 'lots.moduleOff' : 'lots.moduleOffNone')
		}}</Alert>
		<Field
			v-if="!entry.newOnes && entry.lots.length"
			:label="t('lots.code')"
		>
			<NativeSelect
				:model-value="entry.knownLot?.code ?? ''"
				data-testid="known-lot"
				:items="[
					{ value: '', label: t('lots.without.batch') },
					...entry.lots.map((l) => ({
						value: l.code,
						label: l.code,
					})),
				]"
				@update:model-value="(code) => (entry.lotCode = code)"
			/>
		</Field>
		<Field
			v-if="entry.supplier.ask"
			:label="t('suppliers.one')"
			:helper-text="
				entry.supplier.known ? t('suppliers.ofBatch') : undefined
			"
			optional
			><NativeSelect
				:model-value="entry.supplier.value"
				:items="entry.supplier.items"
				:disabled="entry.supplier.known"
				data-testid="lot-supplier"
				@update:model-value="(id) => (entry.supplierId = id)"
		/></Field>
	</template>
	<div
		v-else-if="entry.tracking === 'serial' && !entry.without"
		role="group"
		:aria-label="t('devices.tab')"
		class="flex flex-col gap-3"
	>
		<Alert v-if="!entry.newOnes" status="info" data-testid="serials-off">{{
			t('devices.moduleOff')
		}}</Alert>
		<Alert
			v-if="entry.pieces > MAX_SERIALS"
			status="warn"
			data-testid="serials-limit"
			>{{ t('devices.tooMany', { max: MAX_SERIALS }) }}</Alert
		>
		<SerialNumbers
			v-else-if="entry.pieces || entry.serials.some((c) => c.trim())"
			v-model="entry.serials"
			:count="entry.pieces"
			:taken="entry.taken"
			:optional="!entry.newOnes"
			@fit="entry.fit"
		/>
		<p v-else class="text-sm text-muted">
			{{ t('devices.quantityFirst') }}
		</p>
		<p
			v-if="entry.lotError"
			role="alert"
			class="text-sm text-danger"
			data-testid="serials-error"
		>
			{{ entry.lotError }}
		</p>
	</div>
</template>
